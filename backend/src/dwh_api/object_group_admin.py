"""Groups of objects (I15, package 047).

GET  /api/admin/integrations/object-groups                        groups with members, schedule, last ten runs with
                                                                   their objects, and the objects that may be added
POST /api/admin/integrations/object-groups                        create a group (code, name, objects with steps)
PUT  /api/admin/integrations/object-groups/{group_id}             change a group (the code is fixed)
PUT  /api/admin/integrations/object-groups/{group_id}/schedule    create, change, enable or disable its schedule
POST /api/admin/integrations/object-groups/{group_id}/runs        start a run: RUN or FULL_RERUN for every object
POST /api/admin/integrations/object-group-runs/{id}/resume        continue a failed or stopped run from its object
POST /api/admin/integrations/object-group-runs/{id}/stop          stop a run: the loading object finishes

Everything goes through app.object_group_* : the database checks the session and the right to run objects (as for
manual runs), validates the input and writes the audit trail. Nothing runs here: the dispatcher queues the objects
of a run one after another (etl.object_group_advance) and starts the group schedules.
"""

from __future__ import annotations

import json
from typing import Any, Literal

import psycopg
from fastapi import APIRouter, HTTPException, Path as PathParam, Request
from pydantic import BaseModel, Field

from dwh_api import object_run_admin
from dwh_api.integration_admin import _db_message, _raise_database_error

router = APIRouter(prefix="/api/admin/integrations", tags=["Data loads"])

# Messages of app.object_group_* that describe the input or the state of the group, not a server failure.
_CONFLICT = ("already has a running run",)
_REJECTED = ("invalid group", "invalid schedule", "group not found", "group run not found", "group is not active",
             "group has no objects", "are not ready", "unsupported run kind", "can be continued", "can be stopped",
             "nothing to continue")


class GroupMember(BaseModel):
    source_object_id: int = Field(ge=1)
    step_no: int = Field(ge=1, le=99)


class ObjectGroupSave(BaseModel):
    group_code: str | None = Field(default=None, max_length=60)
    group_name: str = Field(min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=1000)
    is_active: bool = True
    members: list[GroupMember] = Field(min_length=1, max_length=200)


class ObjectGroupScheduleSave(BaseModel):
    enabled: bool
    frequency: Literal["EVERY_MINUTES", "EVERY_HOURS", "DAILY", "WEEKLY"]
    every_n: int | None = Field(default=None, ge=1, le=720)
    at_time: str | None = Field(default=None, pattern=r"^([01][0-9]|2[0-3]):[0-5][0-9]$")
    week_days: list[int] | None = Field(default=None, max_length=7)
    run_kind: Literal["RUN", "FULL_RERUN"] = "RUN"


class ObjectGroupRunStart(BaseModel):
    run_kind: Literal["RUN", "FULL_RERUN"] = "RUN"


def _raise_group_error(exc: psycopg.Error) -> None:
    message = _db_message(exc)
    lowered = message.lower()
    if any(text in lowered for text in _CONFLICT):
        raise HTTPException(status_code=409, detail=message) from exc
    if any(text in lowered for text in _REJECTED):
        raise HTTPException(status_code=422, detail=message) from exc
    _raise_database_error(exc)


def _members(payload: ObjectGroupSave) -> str:
    return json.dumps([m.model_dump() for m in payload.members])


def _call(request: Request, sql: str, params: tuple) -> Any:
    return object_run_admin._call(request, sql, params, raise_error=_raise_group_error)


_SAVE_SQL = "SELECT app.object_group_save(%s, %s, %s, %s, %s, %s, %s::jsonb)"


@router.get("/object-groups")
def list_object_groups(request: Request) -> dict[str, Any]:
    return _call(request, "SELECT app.object_group_list(%s)", ())


@router.post("/object-groups", status_code=201)
def create_object_group(payload: ObjectGroupSave, request: Request) -> dict[str, Any]:
    if not (payload.group_code or "").strip():
        raise HTTPException(status_code=422, detail="Invalid group: code is required")
    return _call(request, _SAVE_SQL, (None, payload.group_code, payload.group_name, payload.description,
                                      payload.is_active, _members(payload)))


@router.put("/object-groups/{group_id}")
def update_object_group(payload: ObjectGroupSave, request: Request, group_id: int = PathParam(ge=1)) -> dict[str, Any]:
    return _call(request, _SAVE_SQL, (group_id, payload.group_code, payload.group_name, payload.description,
                                      payload.is_active, _members(payload)))


@router.put("/object-groups/{group_id}/schedule")
def save_object_group_schedule(payload: ObjectGroupScheduleSave, request: Request,
                               group_id: int = PathParam(ge=1)) -> dict[str, Any]:
    return _call(request, "SELECT app.object_group_schedule_save(%s, %s, %s, %s, %s, %s, %s, %s)",
                 (group_id, payload.enabled, payload.frequency, payload.every_n, payload.at_time, payload.week_days,
                  payload.run_kind))


@router.post("/object-groups/{group_id}/runs", status_code=201)
def start_object_group_run(payload: ObjectGroupRunStart, request: Request,
                           group_id: int = PathParam(ge=1)) -> dict[str, int]:
    run_id = _call(request, "SELECT app.object_group_run_start(%s, %s, %s)", (group_id, payload.run_kind))
    return {"group_run_id": int(run_id)}


@router.post("/object-group-runs/{group_run_id}/resume")
def resume_object_group_run(request: Request, group_run_id: int = PathParam(ge=1)) -> dict[str, Any]:
    return _call(request, "SELECT app.object_group_run_resume(%s, %s)", (group_run_id,))


@router.post("/object-group-runs/{group_run_id}/stop")
def stop_object_group_run(request: Request, group_run_id: int = PathParam(ge=1)) -> dict[str, Any]:
    return _call(request, "SELECT app.object_group_run_stop(%s, %s)", (group_run_id,))
