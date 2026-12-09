"""I06 object run engine: plan, error mapping, run flow with fake connections (no database)."""

import os
import sys
import unittest
from pathlib import Path

ETL_SRC = Path(__file__).resolve().parents[2] / "etl" / "src"
if str(ETL_SRC) not in sys.path:
    sys.path.insert(0, str(ETL_SRC))
os.environ.setdefault("DWH_DB_NAME", "unit-test-not-used")
os.environ.setdefault("DWH_ETL_PASSWORD", "unit-test-not-used")

import psycopg

import run_object as ro

SECRET = "synthetic-source-Ж-1"


def field(column, type_="BIGINT", policy="AUTHORITATIVE", null=False, source=None):
    return {"target_column": column, "source_column": source if source is not None else column,
            "source_type": type_, "target_type": type_, "conversion": "NONE", "write_policy": policy,
            "allow_explicit_null": null}


def definition(fields=None, key=None):
    return {"target_schema": "stg", "target_table": "t",
            "fields": fields or [field("id"), field("amount"), field("note", "TEXT", "INSERT_ONLY"),
                                 field("skip", "TEXT", "NO_WRITE")],
            "key": key or ["id"]}


class Diag:
    def __init__(self, sqlstate, message="value 'SECRET-VALUE' is bad", context=None, column=None):
        self.sqlstate = sqlstate
        self.message_primary = message
        self.context = context
        self.column_name = column


class DbError(psycopg.Error):
    pass


def db_error(sqlstate, **kw):
    exc = DbError("x")
    exc.diag_override = Diag(sqlstate, **kw)
    return exc


DbError.diag = property(lambda self: self.diag_override)


class PlanTest(unittest.TestCase):
    def test_columns_and_policies(self):
        plan = ro.Plan(**{k: v for k, v in definition().items()})
        self.assertEqual(plan.columns, ["id", "amount", "note"])
        self.assertEqual([f["target_column"] for f in plan.authoritative], ["amount"])

    def test_invalid(self):
        for d in (definition(fields=[field("id")], key=["x"]),
                  definition(fields=[field("id", policy="NO_WRITE"), field("a")], key=["id"])):
            with self.assertRaises(ro.RunError) as ctx:
                ro.Plan(**d)
            self.assertEqual(ctx.exception.code, "CONFIG_INVALID")
        with self.assertRaises(ro.RunError):
            ro.Plan("stg", "t", [], ["id"])

    def test_structure(self):
        plan = ro.Plan(**definition())
        ro.check_structure(plan, {"id": "BIGINT", "amount": "BIGINT", "note": "TEXT", "extra": "TEXT"})
        for columns, column in (({"id": "BIGINT", "note": "TEXT"}, "amount"),
                                ({"id": "BIGINT", "amount": "TEXT", "note": "TEXT"}, "amount")):
            with self.assertRaises(ro.RunError) as ctx:
                ro.check_structure(plan, columns)
            self.assertEqual((ctx.exception.code, ctx.exception.column), ("SCHEMA_DRIFT", column))
        with self.assertRaises(ro.RunError) as ctx:
            ro.check_structure(plan, {})
        self.assertEqual(ctx.exception.code, "SOURCE_OBJECT_MISSING")


class ErrorMappingTest(unittest.TestCase):
    def test_codes_and_no_values(self):
        cases = {"22001": "VALUE_TOO_LONG", "22P02": "TYPE_CONVERSION", "23514": "TARGET_CHECK",
                 "57014": "TIMEOUT", "XX000": "DATABASE_ERROR"}
        for state, code in cases.items():
            err = ro.database_error(db_error(state, context="COPY dwh_object_run_stage, line 3, column pin: \"SECRET-VALUE\""),
                                    "stage")
            self.assertEqual(err.code, code)
            self.assertNotIn("SECRET-VALUE", err.message)
            self.assertEqual(err.column, "pin")
        self.assertEqual(ro.database_error(db_error("XX000"), "source").code, "SOURCE_ERROR")
        self.assertEqual(ro.database_error(db_error("23502", column="surname"), "apply").column, "surname")


# ------------------------------------------------------------------ fake flow


class Cursor:
    def __init__(self, conn):
        self.conn = conn
        self.rowcount = 0
        self._row = None

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, query, params=None):
        text = query if isinstance(query, str) else repr(query)
        self.conn.calls.append((text, params))
        handler = next((h for k, h in self.conn.handlers.items() if k in text), None)
        self._row = handler(params) if handler else None

    def fetchone(self):
        return self._row

    def fetchall(self):
        return self._row or []


class Conn:
    def __init__(self, handlers):
        self.handlers = handlers
        self.calls = []
        self.commits = 0
        self.rollbacks = 0
        self.closed = False

    def cursor(self, **kw):
        return Cursor(self)

    def commit(self):
        self.commits += 1

    def rollback(self):
        self.rollbacks += 1

    def close(self):
        self.closed = True

    def finished(self):
        return [p for t, p in self.calls if "object_run_finish" in t]


BEGIN = {"run_id": 7, "batch_run_id": 70, "job_run_id": 700, "version_id": 3, "version_no": 1,
         "definition_hash": "0" * 64, "definition": definition(),
         "source": {"source_system_id": 5, "code": "SRC", "source_type": "POSTGRESQL", "source_schema": "public",
                    "source_object": "t", "connection_config": {"host": "db"}}}


def dwh_conn(begin=BEGIN, refuse=False):
    def begin_handler(params):
        if refuse:
            raise db_error("P0001", message="Object configuration is DRIFT, resolve it before a run")
        return (begin,)
    return Conn({"object_run_begin": begin_handler, "object_run_finish": lambda p: ("SUCCESS" if p[1] else "FAILED",),
                 "pg_attribute": lambda p: [("id", "bigint"), ("amount", "bigint"), ("note", "text")]})


class FlowTest(unittest.TestCase):
    def test_refused_run(self):
        conn = dwh_conn(refuse=True)
        with self.assertRaises(ro.RunError) as ctx:
            ro.run_object(16, dwh_connect=lambda: conn, read_credential=lambda c: SECRET)
        self.assertEqual(ctx.exception.code, "RUN_REFUSED")
        self.assertIn("DRIFT", ctx.exception.message)
        self.assertTrue(conn.closed)

    def test_credential_failure_closes_run_failed(self):
        conn = dwh_conn()

        def no_credential(code):
            raise RuntimeError("decrypt " + SECRET)
        result = ro.run_object(16, dwh_connect=lambda: conn, read_credential=no_credential)
        self.assertEqual((result.status, result.error_code), ("FAILED", "CREDENTIAL_UNAVAILABLE"))
        (params,) = conn.finished()
        self.assertEqual(params[0], 7)
        self.assertFalse(params[1])
        self.assertEqual(params[6], "CREDENTIAL_UNAVAILABLE")
        self.assertNotIn(SECRET, repr(conn.calls))

    def test_source_connection_gets_settings_and_password(self):
        conn = dwh_conn()
        seen = {}

        def connect(config, password):
            seen.update(config=config, password=password)
            raise ro.RunError("SOURCE_CONNECT_FAILED", "Source connection failed (SQLSTATE 08001)")
        result = ro.run_object(16, dwh_connect=lambda: conn, read_credential=lambda c: SECRET, source_connect_fn=connect)
        self.assertEqual(result.error_code, "SOURCE_CONNECT_FAILED")
        self.assertEqual((seen["config"], seen["password"]), ({"host": "db"}, SECRET))
        self.assertNotIn(SECRET, repr(conn.calls))
        self.assertTrue(conn.closed)

    def test_target_drift_stops_before_credential(self):
        conn = dwh_conn()
        conn.handlers["pg_attribute"] = lambda p: [("id", "bigint"), ("amount", "text"), ("note", "text")]
        asked = []
        result = ro.run_object(16, dwh_connect=lambda: conn, read_credential=lambda c: asked.append(c) or SECRET)
        self.assertEqual((result.error_code, asked), ("TARGET_DRIFT", []))

    def test_database_error_during_apply_is_coded(self):
        conn = dwh_conn()

        class Source:
            def close(self):
                pass
        original = (ro.source_columns, ro.stage_rows, ro.validate_key, ro.apply_rows, ro.estimated_rows, ro.source_chunks)
        try:
            ro.source_columns = lambda c, s, t: {"id": "BIGINT", "amount": "BIGINT", "note": "TEXT"}
            ro.stage_rows = lambda d, p, rows, log=None: 3
            ro.estimated_rows = lambda c, s, t: 3
            ro.validate_key = lambda d, p: None
            ro.source_chunks = lambda *a, **k: iter([[("1", "2", "x")] * 3])

            def apply(d, p, run):
                raise db_error("23514", message="row (1, 'SECRET-VALUE') violates check")
            ro.apply_rows = apply
            result = ro.run_object(16, dwh_connect=lambda: conn, read_credential=lambda c: SECRET,
                                   source_connect_fn=lambda c, p: Source())
        finally:
            (ro.source_columns, ro.stage_rows, ro.validate_key, ro.apply_rows, ro.estimated_rows,
             ro.source_chunks) = original
        self.assertEqual((result.status, result.error_code), ("FAILED", "TARGET_CHECK"))
        self.assertGreaterEqual(conn.rollbacks, 1)
        self.assertNotIn("SECRET-VALUE", repr(conn.finished()))

    def run_chunks(self, conn, chunks, apply):
        class Source:
            def close(self):
                pass
        original = (ro.source_columns, ro.stage_rows, ro.validate_key, ro.apply_rows, ro.estimated_rows, ro.source_chunks)
        try:
            ro.source_columns = lambda c, s, t: {"id": "BIGINT", "amount": "BIGINT", "note": "TEXT"}
            ro.stage_rows = lambda d, p, rows, log=None: len(rows)
            ro.estimated_rows = lambda c, s, t: 10
            ro.validate_key = lambda d, p: None
            ro.apply_rows = apply
            ro.source_chunks = lambda *a, **k: iter(chunks)
            return ro.run_object(16, dwh_connect=lambda: conn, read_credential=lambda c: SECRET,
                                 source_connect_fn=lambda c, p: Source())
        finally:
            (ro.source_columns, ro.stage_rows, ro.validate_key, ro.apply_rows, ro.estimated_rows,
             ro.source_chunks) = original

    def test_chunk_failure_keeps_committed_chunks(self):
        # I21 (B5): chunk 1 is committed; chunk 2 fails: the run is FAILED with the counts of chunk 1.
        conn = dwh_conn()
        calls = []

        def apply(d, p, run):
            calls.append(run)
            if len(calls) == 2:
                raise db_error("23514", message="row (1, 'SECRET-VALUE') violates check")
            return (4, 0, 0, 0)
        result = self.run_chunks(conn, [[("1", "2", "x")] * 4, [("5", "6", "y")] * 3], apply)
        self.assertEqual((result.status, result.error_code, result.rows_read, result.rows_inserted),
                         ("FAILED", "TARGET_CHECK", 4, 4))
        self.assertIn("[chunk 2; 4 rows of the earlier chunks are written", result.message)
        (params,) = conn.finished()
        self.assertEqual(params[1:4], (False, 4, 4))
        self.assertEqual(conn.commits, 3)  # begin, chunk 1, the failed run

    def test_success_counts_and_single_commit_with_data(self):
        conn = dwh_conn()
        result = self.run_chunks(conn, [[("1", "2", "x")] * 10], lambda d, p, run: (4, 2, 1, 0))
        self.assertEqual((result.status, result.rows_read, result.rows_inserted, result.rows_updated,
                          result.rows_unchanged, result.rows_stale), ("SUCCESS", 10, 4, 2, 3, 1))
        (params,) = conn.finished()
        self.assertEqual(params[:6], (7, True, 10, 4, 2, 3))
        (inc,) = [p for t, p in conn.calls if "object_run_record_increment" in t]
        self.assertEqual(inc, (7, None, None, 1, 0))
        self.assertEqual(conn.commits, 3)  # begin, the chunk, then the finish (I21: one commit per chunk)


def incremental(change="changed_at", change_type="TIMESTAMPTZ", flag=None, overlap=10):
    d = definition(fields=[field("id"), field("amount"), field(change, change_type), field("is_deleted", "BOOLEAN")])
    d["strategy"] = {"load_strategy": "INCREMENTAL", "change_column": change, "overlap_minutes": overlap,
                     "delete_flag_column": flag}
    return d


class IncrementalTest(unittest.TestCase):
    def render(self, composable):
        return composable.as_string(None)

    def test_plan_strategy(self):
        plan = ro.Plan(**incremental(flag="is_deleted"))
        self.assertEqual((plan.load_strategy, plan.change_field["target_column"], plan.overlap_minutes,
                          plan.delete_flag), ("INCREMENTAL", "changed_at", 10, "is_deleted"))
        full = ro.Plan(**definition())
        self.assertEqual((full.load_strategy, full.change_field, full.delete_flag), ("FULL", None, None))
        for bad in ({"load_strategy": "INCREMENTAL"}, {"change_column": "nope"}, {"delete_flag_column": "nope"}):
            d = incremental()
            d["strategy"] = bad
            with self.assertRaises(ro.RunError) as ctx:
                ro.Plan(**d)
            self.assertEqual(ctx.exception.code, "CONFIG_INVALID")

    def test_filter(self):
        plan = ro.Plan(**incremental())
        self.assertIsNone(ro.increment_filter(plan, None))  # first run reads everything
        self.assertIsNone(ro.increment_filter(ro.Plan(**definition()), "2026-01-01"))
        text = self.render(ro.increment_filter(plan, "2026-11-05 10:00:00+04"))
        self.assertIn('"changed_at" >= CAST(\'2026-11-05 10:00:00+04\' AS timestamptz) - make_interval(mins => 10)', text)
        text = self.render(ro.increment_filter(ro.Plan(**incremental("seq", "BIGINT")), "42"))
        self.assertEqual(text, '"seq" >= CAST(\'42\' AS bigint)')

    def run_with(self, begin, estimate):
        conn = dwh_conn(begin=begin)
        conn.handlers["pg_attribute"] = lambda p: [("id", "bigint"), ("amount", "bigint"),
                                                   ("changed_at", "timestamp with time zone"), ("is_deleted", "boolean")]
        conn.handlers["max("] = lambda p: ("2026-11-05 12:00:00+04", "2026-11-05 12:00:00+04")

        class Source:
            def close(self):
                pass
        seen = {}
        original = (ro.source_columns, ro.stage_rows, ro.validate_key, ro.apply_rows, ro.estimated_rows,
                    ro.source_chunks)
        try:
            ro.source_columns = lambda c, s, t: {"id": "BIGINT", "amount": "BIGINT", "changed_at": "TIMESTAMPTZ",
                                                 "is_deleted": "BOOLEAN"}
            ro.stage_rows = lambda d, p, rows, log=None: 5
            ro.estimated_rows = lambda c, s, t: estimate
            ro.validate_key = lambda d, p: None
            ro.apply_rows = lambda d, p, run: (1, 1, 1, 1)
            ro.source_chunks = lambda c, s, t, p, where, log=None: seen.update(where=where) or iter([[()] * 5])
            result = ro.run_object(16, dwh_connect=lambda: conn, read_credential=lambda c: SECRET,
                                   source_connect_fn=lambda c, p: Source())
        finally:
            (ro.source_columns, ro.stage_rows, ro.validate_key, ro.apply_rows, ro.estimated_rows,
             ro.source_chunks) = original
        return result, conn, seen

    def test_incremental_run_records_watermark(self):
        begin = dict(BEGIN, definition=incremental(flag="is_deleted"), watermark="2026-11-05 10:00:00+04")
        result, conn, seen = self.run_with(begin, 2_000_000)  # limit applies only to full reads
        self.assertEqual(result.status, "SUCCESS")
        self.assertIsNotNone(seen["where"])
        (inc,) = [p for t, p in conn.calls if "object_run_record_increment" in t]
        self.assertEqual(inc, (7, "2026-11-05 10:00:00+04", "2026-11-05 12:00:00+04", 1, 1))
        self.assertEqual((result.rows_unchanged, result.rows_deleted), (2, 1))

    def test_first_incremental_run_is_full(self):
        begin = dict(BEGIN, definition=incremental(), watermark=None)
        result, conn, seen = self.run_with(begin, 2_000_000)  # I21: no row limit any more
        self.assertEqual(result.status, "SUCCESS")
        self.assertIsNone(seen["where"])
        (inc,) = [p for t, p in conn.calls if "object_run_record_increment" in t]
        self.assertEqual(inc[1:3], (None, "2026-11-05 12:00:00+04"))

    def start_value(self, watermark, force_full=False, object_type=None):
        d = incremental()
        d["strategy"]["initial_watermark"] = "2025-01-01 00:00+04"
        begin = dict(BEGIN, definition=d, watermark=watermark)
        if object_type:
            begin["source"] = dict(BEGIN["source"], object_type=object_type)
        conn = dwh_conn(begin=begin)
        conn.handlers["pg_attribute"] = lambda p: [("id", "bigint"), ("amount", "bigint"),
                                                   ("changed_at", "timestamp with time zone"), ("is_deleted", "boolean")]
        conn.handlers["max("] = lambda p: ("2026-11-05 12:00:00+04", "2026-11-05 12:00:00+04")
        seen = {}

        class Source:
            def close(self):
                pass
        original = (ro.source_columns, ro.stage_rows, ro.validate_key, ro.apply_rows, ro.estimated_rows,
                    ro.source_chunks)
        try:
            ro.source_columns = lambda c, s, t: {"id": "BIGINT", "amount": "BIGINT", "changed_at": "TIMESTAMPTZ",
                                                 "is_deleted": "BOOLEAN"}
            ro.stage_rows = lambda d, p, rows, log=None: 5
            ro.estimated_rows = lambda c, s, t: 10
            ro.validate_key = lambda d, p: None
            ro.apply_rows = lambda d, p, run: (1, 1, 0, 0)
            ro.source_chunks = lambda c, s, t, p, where, log=None: seen.update(where=where) or iter([[()] * 5])
            logs = []
            result = ro.run_object(16, dwh_connect=lambda: conn, read_credential=lambda c: SECRET,
                                   source_connect_fn=lambda c, p: Source(), force_full=force_full, log=logs.append)
        finally:
            (ro.source_columns, ro.stage_rows, ro.validate_key, ro.apply_rows, ro.estimated_rows,
             ro.source_chunks) = original
        (inc,) = [p for t, p in conn.calls if "object_run_record_increment" in t]
        return result, seen, inc, logs

    def test_first_run_starts_from_start_value(self):
        """I29 (045): no watermark yet -> the start value of the version, without the overlap."""
        result, seen, inc, logs = self.start_value(None)
        self.assertEqual(result.status, "SUCCESS")
        self.assertIn("CAST('2025-01-01 00:00+04' AS timestamptz) - make_interval(mins => 0)", self.render(seen["where"]))
        self.assertEqual(inc[1], "2025-01-01 00:00+04")
        self.assertTrue(any("first run from the start value 2025-01-01 00:00+04" in m for m in logs))

    def test_watermark_wins_over_start_value(self):
        result, seen, inc, logs = self.start_value("2026-11-05 10:00:00+04")
        self.assertIn("2026-11-05 10:00:00+04' AS timestamptz) - make_interval(mins => 10)", self.render(seen["where"]))
        self.assertEqual(inc[1], "2026-11-05 10:00:00+04")

    def test_rerun_in_full_reads_from_start_value(self):
        """I29 (R2 = A): "rerun in full" reads from the start value, not the whole table."""
        result, seen, inc, logs = self.start_value("2026-11-05 10:00:00+04", force_full=True)
        self.assertIn("CAST('2025-01-01 00:00+04' AS timestamptz) - make_interval(mins => 0)", self.render(seen["where"]))
        self.assertTrue(any("rerun in full from the start value" in m for m in logs))

    def test_start_value_ignored_by_full_strategy(self):
        d = definition()
        d["strategy"] = {"load_strategy": "FULL", "initial_watermark": "2025-01-01"}
        self.assertIsNone(ro.Plan(**d).initial_watermark)


class SlowSourceCursor:
    """Source cursor whose statements block until the watchdog cancels them (or answer at once)."""

    def __init__(self, conn):
        self.conn = conn
        self.rows = None

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, query):
        text = repr(query)
        if self.conn.lock and "DECLARE" in text:
            raise db_error("55P03")
        if self.conn.hang == "LOST" and "FETCH" in text:
            if not self.conn.aborted.wait(5):
                raise AssertionError("watchdog did not abort")
            raise psycopg.OperationalError("server closed the connection unexpectedly")
        if self.conn.hang in ("DECLARE", "FETCH") and self.conn.hang in text:
            if not self.conn.cancelled.wait(5):
                raise AssertionError("watchdog did not cancel")
            raise db_error("57014")
        self.rows = [("1", "a")] if "FETCH" in text and not self.conn.fetched else []
        if "FETCH" in text:
            self.conn.fetched = True

    def fetchall(self):
        return self.rows


class SlowSource:
    def __init__(self, hang=None, lock=False):
        import threading
        self.hang, self.lock, self.fetched = hang, lock, False
        self.cancelled = threading.Event()
        self.aborted = threading.Event()

    def cursor(self):
        return SlowSourceCursor(self)

    def cancel(self):
        self.cancelled.set()

    def abort(self):
        self.aborted.set()

    def rollback(self):
        if self.aborted.is_set():
            raise psycopg.OperationalError("connection is closed")


class SourceWaitTest(unittest.TestCase):
    class Plan:
        written = [{"source_column": "id"}, {"source_column": "name"}]

    def read(self, conn):
        return list(ro.read_source(conn, "public", "t", self.Plan, 10, reply_timeout=1))

    def test_answer_in_time(self):
        logs = []
        self.assertEqual(list(ro.read_source(SlowSource(), "public", "t", self.Plan, 10, log=logs.append,
                                             reply_timeout=1)), [("1", "a")])
        self.assertEqual(logs, ["STAGE: source answered, first batch 1 rows"])

    def test_lock_and_no_answer(self):
        with self.assertRaises(ro.RunError) as ctx:
            self.read(SlowSource(lock=True))
        self.assertEqual(ctx.exception.code, "LOCK_TIMEOUT")
        self.assertIn("locked by another session", ctx.exception.message)
        for where in ("DECLARE", "FETCH"):
            conn = SlowSource(hang=where)
            with self.assertRaises(ro.RunError) as ctx:
                self.read(conn)
            self.assertEqual(ctx.exception.code, "SOURCE_NO_RESPONSE")
            self.assertIn(f"no answer to {where}", ctx.exception.message)
            self.assertTrue(conn.cancelled.is_set())

    def test_lost_answer_breaks_the_connection(self):
        original = ro.ReplyWatchdog.__init__.__defaults__
        ro.ReplyWatchdog.__init__.__defaults__ = (1,) + original[1:]
        logs = []
        try:
            conn = SlowSource(hang="LOST")
            with self.assertRaises(ro.RunError) as ctx:
                list(ro.read_source(conn, "public", "t", self.Plan, 10, log=logs.append, reply_timeout=1))
        finally:
            ro.ReplyWatchdog.__init__.__defaults__ = original
        self.assertEqual(ctx.exception.code, "SOURCE_NO_RESPONSE")
        self.assertIn("connection closed", ctx.exception.message)
        self.assertTrue(conn.cancelled.is_set() and conn.aborted.is_set())
        self.assertEqual(len(logs), 2)

    def test_cancel_without_watchdog_stays_timeout(self):
        conn = SlowSource()
        watchdog = ro.ReplyWatchdog(conn, 1)
        self.assertIsNone(ro.source_wait_error(db_error("57014"), watchdog, "public", "t"))


class EstimateTest(unittest.TestCase):
    """I21 (B3): no row limit; the free space of the DWH disk is checked against the source size."""

    class Src:
        def __init__(self, size):
            self.size = size

        def cursor(self):
            outer = self

            class Cur:
                def __enter__(self):
                    return self

                def __exit__(self, *a):
                    return False

                def execute(self, q, p=None):
                    pass

                def fetchone(self):
                    return (outer.size,)
            return Cur()

        def rollback(self):
            pass

    def test_free_space(self):
        import shutil
        original = shutil.disk_usage
        messages = []
        try:
            shutil.disk_usage = lambda p: shutil._ntuple_diskusage(100 * 2**30, 90 * 2**30, 10 * 2**30)
            ro.check_free_space(self.Src(1 * 2**30), "s", "t", messages.append)  # 3 GB needed, 10 GB free
            with self.assertRaises(ro.RunError) as ctx:
                ro.check_free_space(self.Src(4 * 2**30), "s", "t", messages.append)
            self.assertEqual(ctx.exception.code, "DISK_SPACE")
            ro.check_free_space(self.Src(0), "s", "t", messages.append)  # a view: no size, no check
        finally:
            shutil.disk_usage = original
        self.assertTrue(any("free on the DWH disk 10240 MB" in m for m in messages))

    class PartSrc:
        """Size of the table for the first query, the count of the part for the second (I29)."""

        def __init__(self, size, rows, hang=False):
            self.size, self.rows, self.hang, self.cancelled, self.statements = size, rows, hang, False, []

        def cursor(self):
            outer = self

            class Cur:
                def __enter__(self):
                    return self

                def __exit__(self, *a):
                    return False

                def execute(self, q, p=None):
                    outer.statements.append(q)
                    if not isinstance(q, str) and outer.hang:
                        import time
                        while not outer.cancelled:
                            time.sleep(0.01)
                        raise RuntimeError("canceling statement due to user request")

                def fetchone(self):
                    return (outer.size,) if len(outer.statements) == 1 else (outer.rows,)
            return Cur()

        def cancel(self):
            self.cancelled = True

        def rollback(self):
            pass

    def test_free_space_of_the_part(self):
        """I29 (R3 = A): the whole table does not fit; the counted part does (or the count does not finish)."""
        import shutil
        from psycopg import sql
        original = (shutil.disk_usage, ro.PART_COUNT_SECONDS)
        where = sql.SQL("{} >= CAST({} AS date)").format(sql.Identifier("d"), sql.Literal("2025-01-01"))
        messages = []
        try:
            shutil.disk_usage = lambda p: shutil._ntuple_diskusage(100 * 2**30, 90 * 2**30, 10 * 2**30)
            src = self.PartSrc(40 * 2**30, 50)
            ro.check_free_space(src, "s", "t", messages.append, where=where, total_rows=1000)  # 2 GB of 40 GB
            self.assertIn("count(*)", src.statements[1].as_string(None))
            self.assertTrue(any("part has 50 of about 1000 rows, about 2048 MB" in m for m in messages))
            with self.assertRaises(ro.RunError) as ctx:
                ro.check_free_space(self.PartSrc(40 * 2**30, 900), "s", "t", messages.append, where=where,
                                    total_rows=1000)
            self.assertEqual(ctx.exception.code, "DISK_SPACE")
            with self.assertRaises(ro.RunError) as ctx:  # no statistics: the whole size is checked
                ro.check_free_space(self.PartSrc(40 * 2**30, 1), "s", "t", messages.append, where=where,
                                    total_rows=None)
            self.assertEqual(ctx.exception.code, "DISK_SPACE")
            small = self.PartSrc(1 * 2**30, 1)
            ro.check_free_space(small, "s", "t", messages.append, where=where, total_rows=1000)
            self.assertEqual(len(small.statements), 1)  # the whole table fits: no count
            ro.PART_COUNT_SECONDS = 0.05
            with self.assertRaises(ro.RunError) as ctx:
                ro.check_free_space(self.PartSrc(40 * 2**30, 1, hang=True), "s", "t", messages.append,
                                    where=where, total_rows=1000)
            self.assertEqual(ctx.exception.code, "DISK_SPACE_UNKNOWN")
        finally:
            shutil.disk_usage, ro.PART_COUNT_SECONDS = original

    def test_oracle_free_space_of_the_part(self):
        import shutil

        class OraConn:
            def __init__(self):
                self.statements = []

            def cursor(self):
                outer = self

                class Cur:
                    def __enter__(self):
                        return self

                    def __exit__(self, *a):
                        return False

                    def execute(self, q, p=None):
                        outer.statements.append((q, p))

                    def fetchall(self):
                        return [(50,)]
                return Cur()

            def rollback(self):
                pass

            def cancel(self):
                pass
        plan = ro.Plan("stg", "t", [
            {"target_column": "id", "source_column": "ID", "source_type": "BIGINT", "target_type": "BIGINT",
             "write_policy": "AUTHORITATIVE"},
            {"target_column": "changed", "source_column": "CHANGED", "source_type": "TIMESTAMP",
             "target_type": "TIMESTAMP", "write_policy": "AUTHORITATIVE"}], ["id"],
            {"load_strategy": "INCREMENTAL", "change_column": "changed", "initial_watermark": "2025-01-01"})
        plan.overlap_minutes = 0
        original = shutil.disk_usage
        messages = []
        try:
            shutil.disk_usage = lambda p: shutil._ntuple_diskusage(100 * 2**30, 90 * 2**30, 10 * 2**30)
            conn = OraConn()
            ro.oracle_check_free_space(208 * 2**30, messages.append, conn=conn, schema="IBS", table="T", plan=plan,
                                       watermark="2025-01-01", total_rows=1000)  # 50 of 1000 rows: 10.4 GB
            self.fail("10.4 GB x 3 does not fit into 10 GB")
        except ro.RunError as exc:
            self.assertEqual(exc.code, "DISK_SPACE")
            (statement, params), = conn.statements
            self.assertEqual(statement, 'SELECT COUNT(*) FROM "IBS"."T" WHERE "CHANGED" >= :watermark')
            import datetime
            self.assertEqual(params, {"watermark": datetime.datetime(2025, 1, 1)})
            ro.oracle_check_free_space(208 * 2**30, messages.append, conn=OraConn(), schema="IBS", table="T",
                                       plan=plan, watermark="2025-01-01", total_rows=100_000)  # 0.1 GB part
        finally:
            shutil.disk_usage = original

    def test_chunk_size_setting(self):
        os.environ["DWH_LOAD_CHUNK_ROWS"] = "500"
        try:
            self.assertEqual(ro.chunk_rows(), 500)
        finally:
            del os.environ["DWH_LOAD_CHUNK_ROWS"]
        self.assertEqual(ro.chunk_rows(), 100_000)


if __name__ == "__main__":
    unittest.main()


class ConversionReportTest(unittest.TestCase):
    """I13-08: report of invalid values (R1 = B: values shown) and the finish arguments of package 014."""

    def fields(self):
        return [{"column": "birth_date", "rule": "DATE_FROM_TEXT DD.MM.YYYY -> date", "invalid_rows": 47,
                 "values": [{"value": "99.99.9999", "count": 43}, {"value": "birthD", "count": 4}],
                 "more_values": False, "keys": [{"id": i} for i in range(1, 11)]},
                {"column": "amount", "rule": "TEXT -> bigint", "invalid_rows": 1,
                 "values": [{"value": "x" * 80, "count": 1}], "more_values": True, "keys": [{"id": 2, "sub": "a"}]}]

    def test_message_fields_values_keys(self):
        err = ro.conversion_error("ODS", 65, self.fields())
        self.assertEqual(err.code, "TYPE_CONVERSION")
        first, second = err.message.split(" | ")
        self.assertEqual(first, "birth_date (DATE_FROM_TEXT DD.MM.YYYY -> date): 47 of 65 rows invalid; "
                                "values: '99.99.9999' x43, 'birthD' x4; keys: id=1, id=2, id=3, id=4, id=5, id=6, "
                                "id=7, id=8, id=9, id=10 (10 of 47)")
        self.assertIn("'" + "x" * 50 + "…' x1, ...", second)
        self.assertIn("keys: (id=2, sub=a)", second)
        self.assertNotIn("(1 of 1)", second)

    def test_error_log_parts(self):
        err = ro.conversion_error("STG", 65, self.fields())
        self.assertEqual((err.column, err.record_key, err.bad_value), ("birth_date", {"id": 1}, "99.99.9999"))
        self.assertEqual(err.diagnostic["stage"], "STG")
        self.assertEqual(err.diagnostic["total_rows"], 65)
        self.assertEqual([f["column"] for f in err.diagnostic["fields"]], ["birth_date", "amount"])
        self.assertNotIn("more_values", err.diagnostic["fields"][0])
        args = ro._finish_args(False, err)
        self.assertEqual(args[0], "TYPE_CONVERSION")
        self.assertEqual(args[3:5], ("birth_date", "99.99.9999"))
        self.assertEqual(args[5].obj["fields"][0]["invalid_rows"], 47)

    def test_success_and_plain_errors_send_no_details(self):
        self.assertEqual(ro._finish_args(True, None), (None, None, None, None, None, None))
        args = ro._finish_args(False, ro.RunError("SOURCE_ERROR", "source: SOURCE_ERROR"))
        self.assertEqual(args[4:], (None, None))

    def test_field_without_values_or_keys(self):
        err = ro.conversion_error("ODS", 3, [{"column": "c", "rule": "CONSTANT -> date", "invalid_rows": 3,
                                              "values": [], "more_values": False, "keys": []}])
        self.assertEqual(err.message, "c (CONSTANT -> date): 3 of 3 rows invalid")
        self.assertIsNone(err.record_key)
        self.assertIsNone(err.bad_value)

    def test_finish_uses_twelve_parameter_variants(self):
        conn = dwh_conn()
        result = ro.run_object(16, dwh_connect=lambda: conn, read_credential=lambda c: (_ for _ in ()).throw(RuntimeError()))
        (params,) = conn.finished()
        self.assertEqual(len(params), 12)
        self.assertEqual(result.error_code, "CREDENTIAL_UNAVAILABLE")


class NullKeyReportTest(unittest.TestCase):
    """I18: KEY_NULL names the empty key column and the identifier columns of the first rows (no personal data)."""

    class Cursor:
        def __init__(self, counts, rows):
            self.results = [[counts], [({"id": r},) for r in rows]]
            self.sql = []

        def execute(self, query, params=None):
            self.sql.append(query)
            self.current = self.results.pop(0)

        def fetchone(self):
            return self.current[0]

        def fetchall(self):
            return self.current

    def plan(self, names, key):
        return ro.Plan("ods", "t", [field(n) for n in names], key)

    def test_message_names_rows_by_identifier_columns(self):
        cur = self.Cursor((3,), [11, 12, 13])
        err = ro.null_key_error(cur, self.plan(["contract_no", "id", "last_name"], ["contract_no"]), 3)
        self.assertEqual(err.code, "KEY_NULL")
        self.assertEqual(err.message, "3 source rows have an empty business key: contract_no empty in 3; "
                                      "rows: id=11, id=12, id=13")
        self.assertEqual((err.column, err.record_key), ("contract_no", {"id": "11"}))
        self.assertEqual(err.diagnostic["key_columns"], [{"column": "contract_no", "empty_rows": 3}])
        self.assertEqual(ro._identifier_columns(self.plan(["contract_no", "id", "last_name"], ["contract_no"])), ["id"])

    def test_more_rows_than_shown(self):
        cur = self.Cursor((25,), list(range(10)))
        err = ro.null_key_error(cur, self.plan(["k", "id"], ["k"]), 25)
        self.assertTrue(err.message.endswith("(10 of 25)"))

    def test_without_identifier_columns_no_values_are_shown(self):
        cur = self.Cursor((2,), [])
        err = ro.null_key_error(cur, self.plan(["k", "last_name", "phone"], ["k"]), 2)
        self.assertIn("no identifier column", err.message)
        self.assertEqual(len(cur.sql), 1)  # personal columns are never read
        self.assertIsNone(err.record_key)


class StageBatchTest(unittest.TestCase):
    """I18: wide tables (applicant ~100 columns) — rows x columns per INSERT stays within 65535 parameters."""

    def test_batch_rows(self):
        self.assertEqual(ro.stage_batch_rows(17), 1000)
        self.assertEqual(ro.stage_batch_rows(100), 655)
        self.assertEqual(ro.stage_batch_rows(1600), 40)
        self.assertEqual(ro.stage_batch_rows(70000), 1)
        for columns in (1, 65, 66, 100, 400, 1600):
            self.assertLessEqual(ro.stage_batch_rows(columns) * columns, ro.MAX_BIND_PARAMETERS)

    def test_driver_error_names_its_class(self):
        err = ro.database_error(psycopg.OperationalError("number of parameters must be between 0 and 65535"), "stage")
        self.assertEqual(err.message, "stage: DATABASE_ERROR (SQLSTATE unknown, OperationalError)")


class JsonbObjectTest(unittest.TestCase):
    """I18: jsonb_build_object accepts at most 100 arguments — wide tables are built in chunks of 50 pairs."""

    def test_chunks(self):
        from psycopg import sql
        pairs = [sql.SQL("'c{}', s.c{}".format(i, i)) for i in range(120)]
        text = ro._jsonb_object(pairs).as_string(None)
        self.assertEqual(text.count("jsonb_build_object("), 3)
        self.assertEqual(text.count(" || "), 2)
        self.assertEqual(ro._jsonb_object([]).as_string(None), "'{}'::jsonb")
