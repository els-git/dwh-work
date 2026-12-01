"""Charts of saved reports in "Reporting" (I27; package 043, decisions R1-R9 = A of 01.12.2026).

Settings (layout STACK/ROW and one or two panels) are kept by the database with the report (app.report_chart_*);
everyone who sees the report reads them, the owner (and an administrator for a shared folder) changes them.
A chart is computed here from the report query, with the rights of the viewer, exactly like "Open": the database
gives the SQL of the report only when the viewer may read its objects (app.saved_report_run_begin, logged as a run
of the report), the text and plan checks of the assistant are repeated, and the query runs as dwh_ai_ro read-only.
The report query is wrapped in an aggregate built here: field names are checked against the columns of the report
result and quoted as identifiers, functions come from a fixed list, filter values of a linked panel are literals.
Charts count all rows of the report (the table of "Open" shows at most MAX_ROWS rows).
"""
from __future__ import annotations

import os
from contextlib import closing
from decimal import Decimal
from typing import Any, Literal

import psycopg
from fastapi import APIRouter, HTTPException, Request
from psycopg import sql
from pydantic import BaseModel, Field, model_validator

from dwh_api.ai_core import DENIED_TEXT, run_checked
from dwh_api.ai_sql_guard import AllowedObject, SqlRejected, check_text
from dwh_api.config import get_api_config
from dwh_api.db import connect_ai_readonly as db_connect_ai_readonly
from dwh_api.integration_admin import _db_message
from dwh_api.saved_reports import _dm_relations, _finish, call_db

config = get_api_config()
router = APIRouter(prefix="/api/reports/saved", tags=["Report charts"])

CHART_TYPES = ("BAR", "HBAR", "LINE", "AREA", "PIE", "DONUT", "KPI")
SERIES_TYPES = ("BAR", "HBAR", "LINE", "AREA")
DATE_STEPS = {"DAY": "day", "WEEK": "week", "MONTH": "month", "QUARTER": "quarter", "YEAR": "year"}
AGGREGATES = ("COUNT", "SUM", "AVG", "MIN", "MAX")
MAX_GROUPS = 20000        # groups read from the database for one panel
MAX_CATEGORIES = 20       # categories shown; the rest are summed into "other" (not for dates and numbers)
MAX_SERIES = 8            # series shown; the rest are summed into "other"
OTHER = "__other__"

# PostgreSQL type oids of the result columns.
NUMBER_OIDS = {20, 21, 23, 26, 700, 701, 790, 1700}
DATE_OIDS = {1082}
TIMESTAMP_OIDS = {1114, 1184}
FIELD = r"^[^\x00-\x1f\x7f]{1,63}$"


class ChartPanel(BaseModel):
    """One panel. The same rules as app.report_chart_problems (package 043), checked again by the database."""
    model_config = {"extra": "forbid"}

    type: Literal["BAR", "HBAR", "LINE", "AREA", "PIE", "DONUT", "KPI"]
    title: str | None = Field(default=None, max_length=200)
    x: str | None = Field(default=None, pattern=FIELD)
    date_step: Literal["DAY", "WEEK", "MONTH", "QUARTER", "YEAR"] | None = None
    series: str | None = Field(default=None, pattern=FIELD)
    stacked: bool | None = None
    agg: Literal["COUNT", "SUM", "AVG", "MIN", "MAX"]
    measure: str | None = Field(default=None, pattern=FIELD)
    link: bool | None = None

    @model_validator(mode="after")
    def _shape(self) -> "ChartPanel":
        if self.type == "KPI":
            if self.x or self.series or self.date_step:
                raise ValueError("an indicator has no axis, breakdown or date step")
        elif not self.x:
            raise ValueError("the axis field is required")
        if self.series and self.type not in SERIES_TYPES:
            raise ValueError("this type has no breakdown")
        if self.series and self.series == self.x:
            raise ValueError("breakdown equals the axis")
        if self.agg != "COUNT" and not self.measure:
            raise ValueError("the measure field is required")
        return self


class ChartSettings(BaseModel):
    model_config = {"extra": "forbid"}

    layout: Literal["STACK", "ROW"]
    panels: list[ChartPanel] = Field(min_length=1, max_length=2)

    @model_validator(mode="after")
    def _link(self) -> "ChartSettings":
        if self.panels[0].link:
            raise ValueError("the first panel cannot be linked")
        if len(self.panels) == 2 and self.panels[1].link and self.panels[0].type == "KPI":
            raise ValueError("a panel cannot be linked to an indicator")
        return self

    def to_json(self) -> list[dict]:
        return [p.model_dump(exclude_none=True) for p in self.panels]


class ChartFilter(BaseModel):
    """The clicked point of the first panel: its category (x) and series; None means an empty value."""
    model_config = {"extra": "forbid"}

    x: str | None = Field(default=None, max_length=500)
    series: str | None = Field(default=None, max_length=500)
    has_series: bool = False


class ChartDataRequest(BaseModel):
    model_config = {"extra": "forbid"}

    filter: ChartFilter | None = None


class ChartPreviewRequest(BaseModel):
    model_config = {"extra": "forbid"}

    panel: ChartPanel


class ChartError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


# ------------------------------------------------------------------ settings (database functions of 043)

def _settings(request: Request, report_id: int) -> dict:
    row = call_db(request, "SELECT * FROM app.report_chart_get(%s, %s)", (report_id,))
    return {"report_id": report_id, "layout": row["layout"], "panels": row["panels"],
            "can_edit": bool(row["can_edit"]), "updated_at": row["updated_at"]}


@router.get("/reports/{report_id}/charts")
def charts_get(report_id: int, request: Request) -> dict:
    return _settings(request, report_id)


@router.post("/reports/{report_id}/charts")
def charts_save(report_id: int, payload: ChartSettings, request: Request) -> dict:
    call_db(request, "SELECT app.report_chart_save(%s, %s, %s, %s::jsonb)",
            (report_id, payload.layout, psycopg.types.json.Jsonb(payload.to_json())), fetch="none")
    return _settings(request, report_id)


@router.post("/reports/{report_id}/charts/delete")
def charts_delete(report_id: int, request: Request) -> dict:
    call_db(request, "SELECT app.report_chart_delete(%s, %s)", (report_id,), fetch="none")
    return {"deleted": True}


# ------------------------------------------------------------------ fields and query building

def column_kind(type_code: int | None) -> str:
    if type_code in NUMBER_OIDS:
        return "number"
    if type_code in DATE_OIDS:
        return "date"
    if type_code in TIMESTAMP_OIDS:
        return "timestamp"
    return "text"


def check_panel(panel: ChartPanel, kinds: dict[str, str]) -> None:
    """The fields of the panel exist in the report result and fit the measure and the date step."""
    for role, name in (("axis", panel.x), ("breakdown", panel.series), ("measure", panel.measure)):
        if name is not None and name not in kinds:
            raise ChartError("CHART_FIELD_MISSING", f"the report has no field {name!r} ({role})")
    if panel.date_step and kinds.get(panel.x or "") not in ("date", "timestamp"):
        raise ChartError("CHART_DATE_STEP", f"the date step needs a date field, {panel.x!r} is not")
    if panel.agg in ("SUM", "AVG", "MIN", "MAX") and kinds.get(panel.measure or "") != "number":
        raise ChartError("CHART_MEASURE_TYPE", f"{panel.agg} needs a number field, {panel.measure!r} is not")


def _x_label(panel: ChartPanel) -> sql.Composable:
    column = sql.SQL("r.{}").format(sql.Identifier(panel.x or ""))
    if panel.date_step:
        return sql.SQL("to_char(date_trunc({}, {}), 'YYYY-MM-DD')").format(
            sql.Literal(DATE_STEPS[panel.date_step]), column)
    return sql.SQL("{}::text").format(column)


def _measure(panel: ChartPanel) -> sql.Composable:
    if panel.agg == "COUNT":
        if panel.measure:
            return sql.SQL("count(r.{})").format(sql.Identifier(panel.measure))
        return sql.SQL("count(*)")
    return sql.SQL("{}(r.{})").format(sql.SQL(panel.agg.lower()), sql.Identifier(panel.measure or ""))


def _equals(expr: sql.Composable, value: str | None) -> sql.Composable:
    if value is None:
        return sql.SQL("{} IS NULL").format(expr)
    return sql.SQL("{} = {}").format(expr, sql.Literal(value))


def build_query(statement: str, panel: ChartPanel, link_from: ChartPanel | None,
                flt: ChartFilter | None) -> sql.Composable:
    """SELECT x, s, v FROM (<report>) r [WHERE <clicked point of the first panel>] GROUP BY x, s."""
    x = _x_label(panel) if panel.x else sql.SQL("NULL::text")
    s = sql.SQL("r.{}::text").format(sql.Identifier(panel.series)) if panel.series else sql.SQL("NULL::text")
    where: list[sql.Composable] = []
    if link_from is not None and flt is not None:
        if link_from.x:
            where.append(_equals(_x_label(link_from), flt.x))
        if link_from.series and flt.has_series:
            where.append(_equals(sql.SQL("r.{}::text").format(sql.Identifier(link_from.series)), flt.series))
    query = sql.SQL("SELECT {} AS x, {} AS s, {} AS v FROM (\n{}\n) AS r").format(
        x, s, _measure(panel), sql.SQL(statement))   # type: ignore[arg-type]
    if where:
        query = sql.SQL("{} WHERE {}").format(query, sql.SQL(" AND ").join(where))
    return sql.SQL("{} GROUP BY 1, 2").format(query)


def _number(value: Any) -> float | None:
    if value is None:
        return None
    if isinstance(value, Decimal):
        return float(value)
    return float(value)


def shape(panel: ChartPanel, kinds: dict[str, str], rows: list[dict], truncated: bool) -> dict:
    """Categories in order (dates and numbers by value, text by the total, top MAX_CATEGORIES + other) and series
    (top MAX_SERIES + other) as aligned value lists."""
    if panel.type == "KPI":
        value = _number(rows[0]["v"]) if rows else None
        return {"type": "KPI", "value": value, "categories": [], "series": [], "truncated": False, "others": 0}
    totals: dict[Any, float] = {}
    series_totals: dict[Any, float] = {}
    cells: dict[tuple[Any, Any], float] = {}
    summing = panel.agg in ("COUNT", "SUM")
    for r in rows:
        v = _number(r["v"]) or 0.0
        totals[r["x"]] = totals.get(r["x"], 0.0) + abs(v)
        series_totals[r["s"]] = series_totals.get(r["s"], 0.0) + abs(v)
        cells[(r["x"], r["s"])] = v
    x_kind = "date" if panel.date_step else kinds.get(panel.x or "", "text")
    keys = list(totals)
    others = 0
    if x_kind in ("date", "timestamp"):
        keys.sort(key=lambda k: (k is None, k or ""))
    elif x_kind == "number":
        keys.sort(key=lambda k: (k is None, float(k) if k not in (None, "") else 0.0))
    else:
        keys.sort(key=lambda k: -totals[k])
        if len(keys) > MAX_CATEGORIES and summing:      # count and sum: the rest is summed into "other"
            others = len(keys) - (MAX_CATEGORIES - 1)
            keep = set(keys[:MAX_CATEGORIES - 1])
            for (x, s), v in list(cells.items()):
                if x not in keep:
                    cells[(OTHER, s)] = cells.get((OTHER, s), 0.0) + v
            keys = keys[:MAX_CATEGORIES - 1] + [OTHER]
        elif len(keys) > MAX_CATEGORIES:                 # average, min, max cannot be summed: the rest is left out
            others = len(keys) - MAX_CATEGORIES
            keys = keys[:MAX_CATEGORIES]
    series_keys = sorted(series_totals, key=lambda k: -series_totals[k])
    if len(series_keys) > MAX_SERIES and summing:
        keep_s = set(series_keys[:MAX_SERIES - 1])
        for (x, s), v in list(cells.items()):
            if s not in keep_s:
                cells[(x, OTHER)] = cells.get((x, OTHER), 0.0) + v
        series_keys = series_keys[:MAX_SERIES - 1] + [OTHER]
    elif len(series_keys) > MAX_SERIES:
        series_keys = series_keys[:MAX_SERIES]
    series = [{"name": s, "values": [cells.get((x, s)) for x in keys]} for s in series_keys]
    return {"type": panel.type, "x_kind": x_kind, "date_step": panel.date_step, "categories": keys,
            "series": series, "truncated": truncated, "others": others}


# ------------------------------------------------------------------ running the report

def _password() -> str:
    password = os.environ.get("DWH_AI_DB_PASSWORD", "").strip()
    if not password:
        raise HTTPException(status_code=503, detail="reports are not configured (DWH_AI_DB_PASSWORD)")
    return password


def _with_report(request: Request, report_id: int, work) -> dict:
    """Run the report the way "Open" does (logged run, rights of the viewer, checks) and give its SQL to work()."""
    password = _password()
    begun = call_db(request, "SELECT * FROM app.saved_report_run_begin(%s, %s)", (report_id,))
    request_id = int(begun["request_id"])
    if not begun["is_allowed"]:
        return {"status": "DENIED", "code": "AI_OBJECT_NOT_ALLOWED", "message": DENIED_TEXT}
    objects = call_db(request, "SELECT * FROM app.saved_report_allowed_objects(%s)", fetch="all")
    allowed = [AllowedObject(int(r["object_id"]), r["schema_name"], r["object_name"]) for r in objects]
    try:
        statement, _ = check_text(begun["sql_text"], allowed, _dm_relations())
        with closing(db_connect_ai_readonly(config, password)) as conn:
            try:
                with conn.cursor() as cur:
                    columns, _, _ = run_checked(cur, statement, allowed, 0)
                    kinds = {d.name: column_kind(d.type_code) for d in cur.description or []}
                    answer, count = work(conn, cur, statement, allowed, kinds)
            finally:
                conn.rollback()
    except SqlRejected as exc:
        status = "DENIED" if exc.code == "AI_OBJECT_NOT_ALLOWED" else "REFUSED"
        _finish(request, request_id, status, exc.code, 0, str(exc))
        return {"status": status, "code": exc.code, "message": DENIED_TEXT if status == "DENIED" else str(exc)}
    except ChartError as exc:
        _finish(request, request_id, "REFUSED", exc.code, 0, str(exc))
        return {"status": "REFUSED", "code": exc.code, "message": str(exc)}
    except psycopg.Error as exc:
        message = _db_message(exc)
        _finish(request, request_id, "ERROR", "AI_SQL_ERROR", 0, message)
        return {"status": "ERROR", "code": "AI_SQL_ERROR", "message": message}
    _finish(request, request_id, "OK", None, count, None)
    return {"status": "OK", **answer}


def _compute(panel: ChartPanel, link_from: ChartPanel | None, flt: ChartFilter | None):
    def work(conn, cur, statement, allowed, kinds):
        check_panel(panel, kinds)
        if link_from is not None:
            check_panel(link_from, kinds)
        query = build_query(statement, panel, link_from, flt).as_string(conn)
        _, rows, truncated = run_checked(cur, query, allowed, MAX_GROUPS)
        return {"panel": panel.model_dump(exclude_none=True), "data": shape(panel, kinds, rows, truncated)}, len(rows)
    return work


@router.get("/reports/{report_id}/chart-fields")
def chart_fields(report_id: int, request: Request) -> dict:
    def work(conn, cur, statement, allowed, kinds):
        return {"fields": [{"name": n, "kind": k} for n, k in kinds.items()]}, 0
    return _with_report(request, report_id, work)


@router.post("/reports/{report_id}/charts/{panel_no}/data")
def chart_data(report_id: int, panel_no: int, payload: ChartDataRequest, request: Request) -> dict:
    settings = _settings(request, report_id)
    panels = settings["panels"] or []
    if panel_no not in (1, 2) or panel_no > len(panels):
        raise HTTPException(status_code=404, detail="Chart panel not found")
    panel = ChartPanel.model_validate(panels[panel_no - 1])
    link_from = None
    flt = None
    if panel_no == 2 and panel.link and payload.filter is not None:
        link_from = ChartPanel.model_validate(panels[0])
        flt = payload.filter
    return _with_report(request, report_id, _compute(panel, link_from, flt))


@router.post("/reports/{report_id}/chart-preview")
def chart_preview(report_id: int, payload: ChartPreviewRequest, request: Request) -> dict:
    """A panel that is not saved yet (settings dialog). Only the owner or an administrator may edit charts."""
    if not _settings(request, report_id)["can_edit"]:
        raise HTTPException(status_code=403, detail="Only the owner or an administrator may change the charts of this report")
    return _with_report(request, report_id, _compute(payload.panel, None, None))
