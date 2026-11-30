"""I25: license of DWH in the API (package 041; plan docs/DWH_I25_LICENSING_PLAN_APPROVED_20261130.md).

  GET  /api/license/status    stage for banners (any signed-in user)
  GET  /api/admin/license     full state for "Administration -> License" (ADMIN / SUPERADMIN)
  POST /api/admin/license     install a license file: signature, this server, dates; then app.license_install

The stage is computed by dwh_api.license_core from the text stored in the database: the signature is checked on
every read, so a changed row in the database is not a valid license. The status is cached for 60 seconds.
restriction_for() is used by the middleware of main.py: at stages RESTRICTED and STOPPED settings are locked
(LICENSE_RESTRICTED); at STOPPED new runs are refused (LICENSE_LOADS_STOPPED). Any failure to read the license
never locks anything: the license must not stop the system by an error.
"""
from __future__ import annotations

import threading
import time
from contextlib import closing
from datetime import date, datetime
from typing import Any
from uuid import uuid4

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from dwh_api import license_core as lc
from dwh_api.auth import AuthState, require_admin, require_authenticated
from dwh_api.config import get_api_config
from dwh_api.db import connect_control
from dwh_api.integration_admin import _db_message, _session_token_hash, _set_request_context

config = get_api_config()
router = APIRouter(tags=["license"])

CACHE_SECONDS = 60.0
HEARTBEAT_SECONDS = 3600.0

# Settings that stay open at every stage: the license itself and run requests (R2' = A: manual run is allowed
# at stage RESTRICTED; at STOPPED it is refused separately).
OPEN_PATHS = ("/api/admin/license",)
RUN_PATHS = ("/api/admin/integrations/object-run-requests", "/api/admin/integrations/dm/run-requests")

# Changes of settings: administration and the settings of the AI assistant.
SETTINGS_PREFIXES = ("/api/admin/", "/api/ai/admin/")

_lock = threading.Lock()
_cache: dict[str, Any] = {"at": 0.0, "row": None, "status": None, "beat": 0.0}


def _read_row() -> dict | None:
    """Current license row (package 041) or None when the package is not applied."""
    with closing(connect_control(config)) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT to_regprocedure('app.license_current()') IS NOT NULL AS present")
            if not cur.fetchone()["present"]:
                conn.rollback()
                return None
            cur.execute("SELECT * FROM app.license_current()")
            row = cur.fetchone()
            if time.monotonic() - _cache["beat"] >= HEARTBEAT_SECONDS:
                cur.execute("SELECT app.license_heartbeat() AS ok")
                _cache["beat"] = time.monotonic()
        conn.commit()
        return row


def _fingerprint() -> str | None:
    try:
        return lc.server_fingerprint()
    except lc.LicenseError:
        return None


def current(force: bool = False) -> tuple[dict | None, lc.Status | None]:
    """(row, status); (None, None) without package 041 or when the database cannot be read."""
    with _lock:
        if not force and _cache["status"] is not None and time.monotonic() - _cache["at"] < CACHE_SECONDS:
            return _cache["row"], _cache["status"]
        try:
            row = _read_row()
        except psycopg.Error:
            return None, None
        status = None if row is None else lc.compute_status(row.get("document"), row.get("first_started_at"),
                                                            date.today(), _fingerprint())
        _cache.update(at=time.monotonic(), row=row, status=status)
        return row, status


def restriction_for(method: str, path: str) -> tuple[str, str] | None:
    """(code, message) when the request is refused by the license stage, otherwise None."""
    if method.upper() in ("GET", "HEAD", "OPTIONS") or not path.startswith(SETTINGS_PREFIXES):
        return None
    if any(path == p or path.startswith(p + "/") for p in OPEN_PATHS):
        return None
    _row, status = current()
    if status is None or not status.config_locked:
        return None
    if any(path == p or path.startswith(p + "/") for p in RUN_PATHS):
        if status.loads_stopped and not path.endswith("/cancel"):
            return ("LICENSE_LOADS_STOPPED", "The license has expired: loads are stopped until a new license "
                    "is installed (Administration -> License)")
        return None
    return ("LICENSE_RESTRICTED", "The license has expired: settings are locked until a new license is installed "
            "(Administration -> License); loads and reports keep working")


# ------------------------------------------------------------------ models


class LicenseStatus(BaseModel):
    stage: str | None
    licensed: bool = False
    config_locked: bool = False
    loads_stopped: bool = False
    valid_until: str | None = None
    days_left: int | None = None
    next_stage: str | None = None
    next_stage_date: str | None = None


class LicenseState(LicenseStatus):
    problem: str | None = None
    license_no: str | None = None
    customer: str | None = None
    max_users: int | None = None
    counted_users: int | None = None
    installed_at: datetime | None = None
    first_started_at: datetime | None = None
    server_fingerprint: str | None = None
    public_key_present: bool = False
    package_present: bool = False


class LicenseUpload(BaseModel):
    document: str = Field(min_length=1, max_length=lc.MAX_DOCUMENT)


# ------------------------------------------------------------------ routes


@router.get("/api/license/status", response_model=LicenseStatus)
def get_license_status(_state: AuthState = Depends(require_authenticated)) -> LicenseStatus:
    _row, status = current()
    if status is None:
        return LicenseStatus(stage=None)
    d = lc.status_dict(status)
    return LicenseStatus(**{k: d[k] for k in LicenseStatus.model_fields if k in d})


def _state(force: bool = False) -> LicenseState:
    row, status = current(force)
    out = LicenseState(stage=None, server_fingerprint=_fingerprint(), public_key_present=lc.public_key_path().is_file(),
                       package_present=row is not None)
    if status is None:
        return out
    d = lc.status_dict(status)
    for k in ("stage", "licensed", "config_locked", "loads_stopped", "valid_until", "days_left", "next_stage",
              "next_stage_date", "problem", "license_no", "customer", "max_users"):
        setattr(out, k, d[k])
    out.counted_users = row.get("counted_users")
    out.installed_at = row.get("installed_at") if status.licensed else None
    out.first_started_at = row.get("first_started_at")
    return out


@router.get("/api/admin/license", response_model=LicenseState)
def get_license(_state_auth: AuthState = Depends(require_admin)) -> LicenseState:
    return _state(force=True)


def _password_change_pending(state: AuthState) -> bool:
    return bool(state.user is not None and state.user.must_change_password)


@router.post("/api/admin/license", response_model=LicenseState)
def post_license(request: Request, payload: LicenseUpload, state: AuthState = Depends(require_admin)) -> LicenseState:
    if _password_change_pending(state):
        raise HTTPException(status_code=403, detail="Password change required")
    token_hash = _session_token_hash(request)
    request_id = str(uuid4())
    fingerprint = _fingerprint()
    try:
        if fingerprint is None:
            raise lc.LicenseError("LICENSE_NO_MACHINE_ID", "the server fingerprint cannot be read")
        lic = lc.check_for_install(payload.document, date.today(), fingerprint)
    except lc.LicenseError as exc:
        _log_rejection(token_hash, request_id, exc.code)
        raise HTTPException(status_code=422, detail=f"{exc.code}: {exc.message}") from None
    try:
        with closing(connect_control(config)) as conn:
            with conn.cursor() as cur:
                _set_request_context(cur, request_id)
                cur.execute("SELECT app.license_install(%s, %s, %s, %s, %s, %s, %s, %s) AS id",
                            (token_hash, payload.document, lic.license_no, lic.customer, lic.valid_from,
                             lic.valid_until, lic.max_users, lic.server_fingerprint))
            conn.commit()
    except psycopg.Error as exc:
        message = _db_message(exc)
        lowered = message.lower()
        if "authentication required" in lowered or "invalid authentication session" in lowered:
            raise HTTPException(status_code=401, detail="Authentication required") from None
        if "access denied" in lowered:
            raise HTTPException(status_code=403, detail=message) from None
        if "app.license_install" in message or "does not exist" in lowered:
            raise HTTPException(status_code=409, detail="LICENSE_PACKAGE_MISSING: package 041 is not applied") from None
        raise HTTPException(status_code=500, detail="LICENSE_INSTALL_FAILED: the license was not stored") from None
    return _state(force=True)


def _log_rejection(token_hash: str, request_id: str, code: str) -> None:
    try:
        with closing(connect_control(config)) as conn:
            with conn.cursor() as cur:
                _set_request_context(cur, request_id)
                cur.execute("SELECT app.license_reject_log(%s, %s)", (token_hash, code))
            conn.commit()
    except psycopg.Error:
        pass  # the event is best effort: the answer to the administrator is the refusal itself
