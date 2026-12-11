"""Dispatcher of the DWH server (one pass per call): at license stage STOPPED nothing is started (I25, package 041);
due object schedules become requests (I09, package 032), group
schedules start group runs and running group runs queue their next object (I15, package 047), then
an object run request (I08, package 015), otherwise a DM mart run request (I19, package 018). The old CRM queue etl.run_request and its tasks (VALIDATE_STG, TRANSFORM_ODS,
REFRESH_MARTS, RUN_DQ) were removed in I18 (package 020): every source is loaded as objects.
"""
from __future__ import annotations

import socket

from dwh.config import get_dwh_config
from dwh.db import connect


def worker_name() -> str:
    host = socket.gethostname().strip() or "unknown-host"
    return f"integration-dispatcher@{host}"[:255]


_OBJECT_WORKER_WARNED = False


def process_object_request(
    conn,
    name: str,
) -> bool:
    """One object run request (I08, package 015); False when none is queued.

    The object engine needs backend/src on the path (source gateway, SecretStore). Without it the
    object queue is skipped with one warning.
    """
    global _OBJECT_WORKER_WARNED

    try:
        from object_request_worker import (
            process_one,
        )
    except ImportError as exc:
        if not _OBJECT_WORKER_WARNED:
            print(
                "WARNING: object run requests are not processed:",
                f"{type(exc).__name__}: {exc}",
            )
            _OBJECT_WORKER_WARNED = True
        return False

    return process_one(
        conn,
        name,
    )


_SCHEDULE_WARNED = False


def fire_schedules(
    conn,
    name: str,
) -> int:
    """I09 (package 032): due schedules and retries of failed scheduled runs become object run requests.

    Called on every cycle before the object queue. Without package 032 in the database nothing happens. A failure
    is reported once (until the next success) and never stops the dispatcher.
    """
    global _SCHEDULE_WARNED

    try:
        with conn.cursor() as cur:
            cur.execute("SELECT to_regprocedure('etl.object_schedule_fire(text)') IS NOT NULL")
            present = cur.fetchone()[0]
            created = 0
            if present:
                cur.execute("SELECT etl.object_schedule_fire(%s)", (name,))
                created = int(cur.fetchone()[0] or 0)
        conn.commit()
    except Exception as exc:  # noqa: BLE001 - schedules must not stop manual runs
        conn.rollback()
        if not _SCHEDULE_WARNED:
            print("WARNING: schedules were not processed:", f"{type(exc).__name__}: {exc}")
            _SCHEDULE_WARNED = True
        return 0
    _SCHEDULE_WARNED = False
    if created:
        print(f"SCHEDULED REQUESTS CREATED: {created}")
    return created


_GROUP_WARNED = False


def process_groups(
    conn,
    name: str,
) -> int:
    """I15 (package 047): due group schedules start group runs, then every running group run moves forward.

    A run takes the result of its object that was loading and queues the next object as an ordinary request of the
    object queue (trigger GROUP); the request is executed by the same cycle. Without package 047 in the database
    nothing happens. A failure is reported once (until the next success) and never stops the dispatcher.
    """
    global _GROUP_WARNED

    try:
        with conn.cursor() as cur:
            cur.execute("SELECT to_regprocedure('etl.object_group_advance(text)') IS NOT NULL")
            present = cur.fetchone()[0]
            started = queued = 0
            if present:
                cur.execute("SELECT etl.object_group_schedule_fire(%s)", (name,))
                started = int(cur.fetchone()[0] or 0)
                cur.execute("SELECT etl.object_group_advance(%s)", (name,))
                queued = int(cur.fetchone()[0] or 0)
        conn.commit()
    except Exception as exc:  # noqa: BLE001 - groups must not stop single object runs
        conn.rollback()
        if not _GROUP_WARNED:
            print("WARNING: object groups were not processed:", f"{type(exc).__name__}: {exc}")
            _GROUP_WARNED = True
        return 0
    _GROUP_WARNED = False
    if started:
        print(f"GROUP RUNS STARTED BY SCHEDULE: {started}")
    if queued:
        print(f"GROUP REQUESTS CREATED: {queued}")
    return queued


_LICENSE_NOTE: str | None = None


def loads_stopped_by_license(
    conn,
) -> bool:
    """I25 (package 041): True at stage STOPPED (28 days after the end of the license or of the trial).

    Only new runs are not started: a load that is running finishes, schedules stay. Without package 041 or without
    backend/src on the path (license_core) nothing is stopped. The stage is printed once when it changes.
    """
    global _LICENSE_NOTE

    try:
        from datetime import date

        from dwh_api.license_core import LicenseError, compute_status, server_fingerprint

        with conn.cursor() as cur:
            cur.execute("SELECT to_regprocedure('etl.license_current()') IS NOT NULL")
            if not cur.fetchone()[0]:
                conn.commit()
                return False
            cur.execute("SELECT document, first_started_at FROM etl.license_current()")
            row = cur.fetchone()
        conn.commit()
        try:
            fingerprint = server_fingerprint()
        except LicenseError:
            fingerprint = None
        status = compute_status(row[0] if row else None, row[1] if row else None, date.today(), fingerprint)
    except Exception as exc:  # noqa: BLE001 - a license check failure never stops loads
        conn.rollback()
        note = f"WARNING: license was not checked: {type(exc).__name__}: {exc}"
        if note != _LICENSE_NOTE:
            print(note)
            _LICENSE_NOTE = note
        return False
    note = f"LICENSE STAGE: {status.stage}"
    if note != _LICENSE_NOTE:
        print(note + (" - new loads are not started" if status.loads_stopped else ""))
        _LICENSE_NOTE = note
    return status.loads_stopped


_MART_WORKER_WARNED = False


def process_mart_request(
    conn,
    name: str,
) -> bool:
    """One DM mart run request (I19, package 018); False when none can be claimed.

    Taken when the object queue is empty. Without backend/src on the path the mart queue is
    skipped with one warning.
    """
    global _MART_WORKER_WARNED

    try:
        from dm_mart_worker import (
            process_one,
        )
    except ImportError as exc:
        if not _MART_WORKER_WARNED:
            print(
                "WARNING: DM mart run requests are not processed:",
                f"{type(exc).__name__}: {exc}",
            )
            _MART_WORKER_WARNED = True
        return False

    return process_one(
        conn,
        name,
    )


def main(
    *,
    quiet_empty: bool = False,
) -> None:
    config = get_dwh_config()
    name = worker_name()

    with connect(config) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    current_database(),
                    current_user
                """
            )

            database, user = cur.fetchone()

        if database != "dwh":
            raise RuntimeError(
                f"Unexpected database: {database}"
            )

        if user != "dwh_etl":
            raise RuntimeError(
                "Dispatcher must run as dwh_etl"
            )

        # I25: at stage STOPPED no schedule fires and no request is taken.
        if loads_stopped_by_license(
            conn,
        ):
            return

        # I09: due schedules become requests of the object queue first.
        fire_schedules(
            conn,
            name,
        )

        # I15: group runs queue their next object before the object queue is read.
        process_groups(
            conn,
            name,
        )

        if process_object_request(
            conn,
            name,
        ):
            return

        # I19: DM marts are reloaded when the object queue is empty.
        if process_mart_request(
            conn,
            name,
        ):
            return

        if not quiet_empty:
            print(
                "NO QUEUED REQUEST"
            )


if __name__ == "__main__":
    main()
