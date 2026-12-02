"""Charts of marts in "Reporting" -> "Marts" (I28; package 044, decisions R1-R6 = A of 02.12.2026).

Settings (layout STACK/ROW and one or two panels, the same JSON as charts of saved reports of I27) are kept by the
database with the mart (app.mart_chart_*, package 044): read by everyone who may open the mart in "Reporting",
changed by SUPERADMIN/ADMIN (the database decides).
A chart is computed inside an opened view of the mart: app.mart_view_continue (042) checks the access again and gives
the table and the filters of the view (read back from the log row of the opening, never from the client), so the
charts follow the filters of the screen and a computation writes no new log row (R2, R4). The query is built here:
identifiers are quoted, functions come from a fixed list, every value (filters of the view, date step, clicked point)
is a parameter; it runs as dwh_ai_ro read-only with a statement timeout, like the view itself.
"""
from __future__ import annotations

from contextlib import closing
from typing import Any

import psycopg
from fastapi import APIRouter, HTTPException, Request

from dwh_api.config import get_api_config
from dwh_api.db import connect_ai_readonly
from dwh_api.integration_admin import _db_message, _session_token_hash
from dwh_api.mart_view import (STATEMENT_TIMEOUT_MS, Column, MartViewError, ViewRequest, _ai_password, _call, _qi,
                               _refusal, _user_error, read_columns, where_clause)
from dwh_api.report_charts import (DATE_STEPS, MAX_GROUPS, ChartDataRequest, ChartError, ChartFilter, ChartPanel,
                                   ChartPreviewRequest, ChartSettings, check_panel, shape)

config = get_api_config()
router = APIRouter(prefix="/api/reports/marts", tags=["Mart charts"])


# ------------------------------------------------------------------ settings (database functions of 044)

def _settings(token_hash: str, mart_id: int) -> dict:
    row = _call(token_hash, "SELECT * FROM app.mart_chart_get(%s, %s)", (mart_id,))
    return {"mart_id": mart_id, "layout": row["layout"], "panels": row["panels"],
            "can_edit": bool(row["can_edit"]), "updated_at": row["updated_at"]}


@router.get("/{mart_id}/charts")
def charts_get(mart_id: int, request: Request) -> dict:
    return _settings(_session_token_hash(request), mart_id)


@router.post("/{mart_id}/charts")
def charts_save(mart_id: int, payload: ChartSettings, request: Request) -> dict:
    token_hash = _session_token_hash(request)
    _call(token_hash, "SELECT app.mart_chart_save(%s, %s, %s, %s::jsonb)",
          (mart_id, payload.layout, psycopg.types.json.Jsonb(payload.to_json())), fetch="none")
    return _settings(token_hash, mart_id)


@router.post("/{mart_id}/charts/delete")
def charts_delete(mart_id: int, request: Request) -> dict:
    _call(_session_token_hash(request), "SELECT app.mart_chart_delete(%s, %s)", (mart_id,), fetch="none")
    return {"deleted": True}


# ------------------------------------------------------------------ query building (pure)

def chart_kind(column: Column) -> str:
    """Field kinds of the chart rules (I27): number, date, timestamp, text."""
    if column.kind == "number":
        return "number"
    if column.kind == "date":
        return "timestamp" if column.type.startswith("timestamp") else "date"
    return "text"


def _x_label(panel: ChartPanel, params: list[Any]) -> str:
    column = _qi(panel.x or "")
    if panel.date_step:
        params.append(DATE_STEPS[panel.date_step])
        return f"to_char(date_trunc(%s, {column}), 'YYYY-MM-DD')"
    return f"{column}::text"


def _measure(panel: ChartPanel) -> str:
    if panel.agg == "COUNT":
        return f"count({_qi(panel.measure)})" if panel.measure else "count(*)"
    return f"{panel.agg.lower()}({_qi(panel.measure or '')})"


def _equals(expr: str, value: str | None, params: list[Any]) -> str:
    if value is None:
        return f"{expr} IS NULL"
    params.append(value)
    return f"{expr} = %s"


def build_query(schema: str, table: str, columns: list[Column], view: ViewRequest, panel: ChartPanel,
                link_from: ChartPanel | None, flt: ChartFilter | None) -> tuple[str, list[Any]]:
    """SELECT x, s, v FROM dm.<table> WHERE <filters of the view> [AND <clicked point>] GROUP BY x, s LIMIT n.
    Parameters in the order of their placeholders."""
    params: list[Any] = []
    x = _x_label(panel, params) if panel.x else "NULL::text"
    s = f"{_qi(panel.series)}::text" if panel.series else "NULL::text"
    where, where_params = where_clause(columns, view.filters)
    params.extend(where_params)
    extra: list[str] = []
    if link_from is not None and flt is not None:
        if link_from.x:
            extra.append(_equals(_x_label(link_from, params), flt.x, params))
        if link_from.series and flt.has_series:
            extra.append(_equals(f"{_qi(link_from.series)}::text", flt.series, params))
    if extra:
        where = (where + " AND " if where else " WHERE ") + " AND ".join(extra)
    params.append(MAX_GROUPS + 1)
    return (f"SELECT {x} AS x, {s} AS s, {_measure(panel)} AS v FROM {_qi(schema)}.{_qi(table)}{where} "
            "GROUP BY 1, 2 LIMIT %s", params)


# ------------------------------------------------------------------ computing inside an opened view

def _with_view(request: Request, view_id: int, work) -> dict:
    """Access check and filters of the opened view (042), then work(cur, schema, table, columns, view, mart_id)."""
    token_hash = _session_token_hash(request)
    password = _ai_password()
    cont = _call(token_hash, "SELECT * FROM app.mart_view_continue(%s, %s)", (view_id,))
    if not cont["is_allowed"]:
        return {"status": "DENIED", "code": "AI_OBJECT_NOT_ALLOWED", "message": "the mart is not available to the role"}
    detail = cont["view_detail"] or {}
    view = ViewRequest(filters=detail.get("filters") or [], sort=None)
    mart_id = int(detail["mart_id"])
    try:
        with closing(connect_ai_readonly(config, password)) as conn:
            try:
                with conn.cursor() as cur:
                    cur.execute(f"SET statement_timeout = {STATEMENT_TIMEOUT_MS}")
                    columns = read_columns(cur, cont["schema_name"], cont["object_name"])
                    return {"status": "OK", **work(token_hash, cur, cont["schema_name"], cont["object_name"],
                                                   columns, view, mart_id)}
            finally:
                conn.rollback()
    except ChartError as exc:
        return {"status": "REFUSED", "code": exc.code, "message": str(exc)}
    except MartViewError as exc:
        raise _refusal(exc) from exc
    except psycopg.Error as exc:
        user = _user_error(exc)
        if user:
            raise _refusal(user) from exc
        return {"status": "ERROR", "code": "MART_CHART_ERROR", "message": _db_message(exc)}


def _compute(panel: ChartPanel, link_from: ChartPanel | None, flt: ChartFilter | None):
    def work(token_hash, cur, schema, table, columns, view, mart_id):
        kinds = {c.name: chart_kind(c) for c in columns}
        check_panel(panel, kinds)
        if link_from is not None:
            check_panel(link_from, kinds)
        query, params = build_query(schema, table, columns, view, panel, link_from, flt)
        cur.execute(query, params)
        rows = cur.fetchall()
        truncated = len(rows) > MAX_GROUPS
        return {"panel": panel.model_dump(exclude_none=True), "data": shape(panel, kinds, rows[:MAX_GROUPS], truncated)}
    return work


@router.get("/views/{view_id}/chart-fields")
def chart_fields(view_id: int, request: Request) -> dict:
    def work(token_hash, cur, schema, table, columns, view, mart_id):
        return {"fields": [{"name": c.name, "kind": chart_kind(c)} for c in columns]}
    return _with_view(request, view_id, work)


@router.post("/views/{view_id}/charts/{panel_no}/data")
def chart_data(view_id: int, panel_no: int, payload: ChartDataRequest, request: Request) -> dict:
    def work(token_hash, cur, schema, table, columns, view, mart_id):
        panels = _settings(token_hash, mart_id)["panels"] or []
        if panel_no not in (1, 2) or panel_no > len(panels):
            raise HTTPException(status_code=404, detail="Chart panel not found")
        panel = ChartPanel.model_validate(panels[panel_no - 1])
        link_from = None
        flt = None
        if panel_no == 2 and panel.link and payload.filter is not None:
            link_from = ChartPanel.model_validate(panels[0])
            flt = payload.filter
        return _compute(panel, link_from, flt)(token_hash, cur, schema, table, columns, view, mart_id)
    return _with_view(request, view_id, work)


@router.post("/views/{view_id}/chart-preview")
def chart_preview(view_id: int, payload: ChartPreviewRequest, request: Request) -> dict:
    """A panel that is not saved yet (settings dialog): only an administrator who may change the charts."""
    def work(token_hash, cur, schema, table, columns, view, mart_id):
        if not _settings(token_hash, mart_id)["can_edit"]:
            raise HTTPException(status_code=403, detail="Only an administrator may change the charts of a mart")
        return _compute(payload.panel, None, None)(token_hash, cur, schema, table, columns, view, mart_id)
    return _with_view(request, view_id, work)
