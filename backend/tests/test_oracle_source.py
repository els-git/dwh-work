"""I10: Oracle gateway, connector and the Oracle part of the load engine (fake driver objects, no database)."""

import datetime
import decimal
import os
import sys
import unittest
from pathlib import Path

ETL_SRC = Path(__file__).resolve().parents[2] / "etl" / "src"
if str(ETL_SRC) not in sys.path:
    sys.path.insert(0, str(ETL_SRC))
os.environ.setdefault("DWH_DB_NAME", "unit-test-not-used")
os.environ.setdefault("DWH_ETL_PASSWORD", "unit-test-not-used")

import run_object as ro
from dwh_api import field_types, oracle_connector as oc, oracle_gateway as og
from dwh_api.connector_contract import SecretValue
from dwh_api.source_gateway import SOURCE_NOT_READ_ONLY, SOURCE_WRITE_BLOCKED, SourceGatewayError

SYNTHETIC = "synthetic-oracle-Ж-1"


class CheckStatementTest(unittest.TestCase):
    ALLOWED = [
        "SELECT 1 AS ok FROM dual",
        'SELECT "A", TO_CHAR(SYS_EXTRACT_UTC("B"), \'YYYY-MM-DD HH24:MI:SS.FF6"+00"\') FROM "IBS"."T" '
        'WHERE ("A" > :k0) ORDER BY "A" FETCH FIRST 100 ROWS ONLY',
        "SELECT o.owner FROM all_objects o WHERE UPPER(o.object_name) LIKE :p ESCAPE '\\' AND o.object_type IN "
        "('TABLE', 'VIEW')",
        "SELECT 'q' FROM dual",
        "WITH x AS (SELECT 1 a FROM dual) SELECT COUNT(*) FROM x",
        "SELECT CASE WHEN EXISTS (SELECT 1 FROM dual) THEN 1 ELSE 0 END FROM dual",
        oc.OBJECTS_SQL, oc.OBJECT_SQL, oc.COLUMNS_SQL,
    ]
    BLOCKED = [
        "DELETE FROM t", "UPDATE t SET a = 1", "INSERT INTO t VALUES (1)", "MERGE INTO t USING s ON (1 = 1)",
        "SELECT * FROM t FOR UPDATE", "SELECT * FROM t FOR UPDATE SKIP LOCKED", "SELECT * FROM t@remote_link",
        "BEGIN NULL; END;", "DECLARE x NUMBER; BEGIN NULL; END;", "CALL p()", "SELECT 1 FROM dual; DROP TABLE t",
        "SELECT f(1) FROM dual", "SELECT ibs.pkg.f(1) FROM dual", "SELECT sys.dbms_random.value() FROM dual",
        'SELECT "F"(1) FROM dual', "SELECT * FROM TABLE(pkg_rows())", "SELECT q'[it's]' FROM dual",
        "WITH FUNCTION f RETURN NUMBER IS BEGIN RETURN 1; END; SELECT f FROM dual", "LOCK TABLE t IN SHARE MODE",
        "ALTER SESSION SET nls_sort = BINARY", "SELECT 1 INTO x FROM dual", "COMMIT", "", "SET TRANSACTION READ WRITE",
        "SELECT /* c */ 1 FROM dual -- x\n; DELETE FROM t",
    ]

    def test_allowed(self):
        for statement in self.ALLOWED:
            with self.subTest(statement=statement[:60]):
                og.check_statement(statement)

    def test_blocked(self):
        for statement in self.BLOCKED:
            with self.subTest(statement=statement[:60]):
                with self.assertRaises(SourceGatewayError) as ctx:
                    og.check_statement(statement)
                self.assertEqual(ctx.exception.code, SOURCE_WRITE_BLOCKED)


class RawCursor:
    def __init__(self, conn):
        self.conn = conn
        self.arraysize = 100
        self.prefetchrows = 2
        self.outputtypehandler = None
        self.description = [("OK",)]

    def execute(self, statement, params=None):
        if statement == "SET TRANSACTION READ ONLY" and self.conn.refuse_read_only:
            raise RuntimeError("ORA-01453: SET TRANSACTION must be first statement of transaction")
        self.conn.sent.append(statement)

    def fetchall(self):
        return []

    def close(self):
        pass


class RawConn:
    def __init__(self, refuse_read_only=False):
        self.refuse_read_only = refuse_read_only
        self.sent = []
        self.closed = False
        self.rollbacks = 0
        self.autocommit = True
        self.version = "12.2.0.1.0"

    def cursor(self):
        return RawCursor(self)

    def rollback(self):
        self.rollbacks += 1
        self.sent.append("<rollback>")

    def close(self):
        self.closed = True


class GatewayConnectionTest(unittest.TestCase):
    def connect(self, raw, **kw):
        seen = {}

        def connect_fn(**kwargs):
            seen.update(kwargs)
            return raw
        conn = og.connect(host="db", port=1521, user="reader", password=SYNTHETIC, sid="ORCL", connect_fn=connect_fn,
                          call_timeout_ms=5000, **kw)
        return conn, seen

    def test_every_transaction_starts_read_only(self):
        raw = RawConn()
        conn, seen = self.connect(raw)
        self.assertFalse(raw.autocommit)
        self.assertEqual(raw.call_timeout, 5000)
        self.assertIn("SID=ORCL", seen["dsn"].upper())
        conn.cursor().execute("SELECT 1 FROM dual")
        conn.cursor().execute("SELECT 2 FROM dual")
        conn.commit()
        conn.cursor().execute("SELECT 3 FROM dual")
        self.assertEqual(raw.sent, ["SET TRANSACTION READ ONLY", "<rollback>", "SET TRANSACTION READ ONLY",
                                    "SELECT 1 FROM dual", "SELECT 2 FROM dual", "<rollback>",
                                    "SET TRANSACTION READ ONLY", "SELECT 3 FROM dual"])

    def test_refused_read_only_closes_and_sends_nothing(self):
        raw = RawConn(refuse_read_only=True)
        with self.assertRaises(SourceGatewayError) as ctx:
            self.connect(raw)
        self.assertEqual(ctx.exception.code, SOURCE_NOT_READ_ONLY)
        self.assertTrue(raw.closed)
        self.assertEqual(raw.sent, [])

    def test_blocked_statement_never_reaches_the_driver(self):
        raw = RawConn()
        conn, _ = self.connect(raw)
        sent = list(raw.sent)
        with self.assertRaises(SourceGatewayError):
            conn.cursor().execute("DELETE FROM t")
        self.assertEqual(raw.sent, sent)

    def test_exactly_one_of_sid_and_service(self):
        with self.assertRaises(ValueError):
            og.connect(host="db", port=1521, user="u", password="p", sid="A", service_name="B",
                       connect_fn=lambda **k: RawConn())
        with self.assertRaises(ValueError):
            og.connect(host="db", port=1521, user="u", password="p", connect_fn=lambda **k: RawConn())

    def test_no_raw_api(self):
        conn, _ = self.connect(RawConn())
        for name in ("autocommit", "executemany", "callproc", "_raw_cursor"):
            self.assertFalse(hasattr(conn, name), name)
        cur = conn.cursor()
        for name in ("executemany", "callproc", "callfunc", "setinputsizes"):
            self.assertFalse(hasattr(cur, name), name)


class TypesTest(unittest.TestCase):
    def test_normalize_oracle(self):
        cases = {
            "NUMBER(9,0)": "INTEGER", "NUMBER(10,0)": "BIGINT", "NUMBER(18,0)": "BIGINT",
            "NUMBER(19,0)": "NUMERIC(19,0)", "NUMBER(12,2)": "NUMERIC(12,2)", "NUMBER": "NUMERIC",
            "NUMBER(*,0)": "NUMERIC(38,0)", "NUMBER(5,-2)": "NUMERIC", "FLOAT(126)": "FLOAT",
            "BINARY_DOUBLE": "FLOAT", "VARCHAR2(100 CHAR)": "TEXT(100)", "VARCHAR2(40 BYTE)": "TEXT(40)",
            "NVARCHAR2(20)": "TEXT(20)", "CHAR(3 BYTE)": "TEXT(3)", "CLOB": "TEXT", "NCLOB": "TEXT",
            "DATE": "TIMESTAMP", "TIMESTAMP(6)": "TIMESTAMP", "TIMESTAMP(6) WITH TIME ZONE": "TIMESTAMPTZ",
            "TIMESTAMP(3) WITH LOCAL TIME ZONE": "TIMESTAMPTZ", "RAW(16)": "BYTES", "BLOB": "BYTES",
            "XMLTYPE": "OTHER", "INTERVAL DAY(2) TO SECOND(6)": "OTHER", "ROWID": "OTHER",
        }
        for oracle, normalized in cases.items():
            with self.subTest(oracle=oracle):
                self.assertEqual(field_types.normalize_oracle(oracle), normalized)
                field_types.parse(normalized)

    def test_dispatch_by_source_type(self):
        self.assertEqual(field_types.normalize("ORACLE", "DATE"), "TIMESTAMP")
        self.assertEqual(field_types.normalize("POSTGRESQL", "date"), "DATE")
        self.assertEqual(field_types.normalize(None, "integer"), "INTEGER")
        self.assertEqual(field_types.normalize("API", "TEXT"), "TEXT")

    def test_formatted_type(self):
        rows = [
            ({"data_type": "NUMBER", "data_precision": 10, "data_scale": 0}, "NUMBER(10,0)"),
            ({"data_type": "NUMBER", "data_precision": None, "data_scale": None}, "NUMBER"),
            ({"data_type": "NUMBER", "data_precision": None, "data_scale": 0}, "NUMBER(*,0)"),
            ({"data_type": "VARCHAR2", "char_used": "C", "char_length": 100, "data_length": 400}, "VARCHAR2(100 CHAR)"),
            ({"data_type": "VARCHAR2", "char_used": "B", "char_length": 40, "data_length": 40}, "VARCHAR2(40 BYTE)"),
            ({"data_type": "NVARCHAR2", "char_length": 20, "data_length": 40}, "NVARCHAR2(20)"),
            ({"data_type": "RAW", "data_length": 16}, "RAW(16)"),
            ({"data_type": "TIMESTAMP(6) WITH TIME ZONE"}, "TIMESTAMP(6) WITH TIME ZONE"),
        ]
        for row, expected in rows:
            with self.subTest(expected=expected):
                self.assertEqual(oc.formatted_type(row), expected)


class ConnectorTest(unittest.TestCase):
    CONFIG = {"host": "db", "port": 1521, "sid": "CFT", "username": "reader"}

    def test_connection_kwargs(self):
        kwargs = oc.connection_kwargs(self.CONFIG, SecretValue(SYNTHETIC))
        self.assertEqual((kwargs["sid"], kwargs["service_name"], kwargs["port"]), ("CFT", None, 1521))
        for bad in ({**self.CONFIG, "service_name": "S"}, {**self.CONFIG, "sid": ""}, {**self.CONFIG, "port": "x"},
                    {**self.CONFIG, "username": ""}, {**self.CONFIG, "host": None}, {**self.CONFIG, "sid": 5}):
            with self.subTest(bad=bad):
                with self.assertRaises(oc.OracleConnectorError) as ctx:
                    oc.connection_kwargs(bad, SecretValue(SYNTHETIC))
                self.assertEqual(ctx.exception.code, "CONFIG_INVALID")
        with self.assertRaises(oc.OracleConnectorError) as ctx:
            oc.connection_kwargs(self.CONFIG, None)
        self.assertEqual(ctx.exception.code, "NO_CREDENTIAL")

    def test_classify_error(self):
        cases = {
            "ORA-01017: invalid credential or not authorized; logon denied": "AUTH_FAILED",
            "DPY-6005: cannot connect to database\nDPY-6001: Service \"X\" is not registered": "DATABASE_NOT_FOUND",
            "DPY-6005: cannot connect\nORA-12505: listener does not currently know of SID": "DATABASE_NOT_FOUND",
            "DPY-6005: cannot connect\n[Errno 111] Connection refused": "CONNECTION_REFUSED",
            "DPY-6005: cannot connect\n[Errno -2] Name or service not known": "HOST_NOT_FOUND",
            "DPY-6005: cannot connect\ntimed out": "CONNECT_TIMEOUT",
            "ORA-28000: The account is locked": "ACCESS_DENIED",
            "DPY-4024: call timeout of 30000 ms exceeded": "QUERY_TIMEOUT",
            "something else": "CONNECT_FAILED",
        }
        for text, code in cases.items():
            with self.subTest(code=code):
                self.assertEqual(oc.classify_error(RuntimeError(text)), code)

    def test_test_connection_never_returns_secret_or_server_text(self):
        def refuse(**kwargs):
            raise RuntimeError(f"ORA-01017: invalid credential {kwargs['password']} for {kwargs['user']}")
        result = oc.OracleAdapter(connect=refuse).test_connection(self.CONFIG, SecretValue(SYNTHETIC))
        self.assertEqual((result.ok, result.code), (False, "AUTH_FAILED"))
        self.assertNotIn(SYNTHETIC, result.message)
        self.assertNotIn("reader", result.message)

    def test_test_connection_ok(self):
        result = oc.OracleAdapter(connect=lambda **k: RawConn()).test_connection(self.CONFIG, SecretValue(SYNTHETIC))
        self.assertEqual((result.ok, result.server_version), (True, "Oracle 12.2.0.1.0"))

    def test_like_pattern(self):
        self.assertIsNone(oc.like_pattern("  "))
        self.assertEqual(oc.like_pattern("acc_100%"), "%ACC\\_100\\%%")


class EngineTest(unittest.TestCase):
    def plan(self, strategy=None, change_type="TIMESTAMP"):
        fields = [{"target_column": "id", "source_column": "ID", "source_type": "BIGINT", "target_type": "BIGINT",
                   "write_policy": "AUTHORITATIVE"},
                  {"target_column": "changed", "source_column": "CHANGED", "source_type": change_type,
                   "target_type": change_type, "write_policy": "AUTHORITATIVE"}]
        return ro.Plan("stg", "t", fields, ["id"], strategy)

    def test_oracle_text(self):
        self.assertIsNone(ro.oracle_text(None))
        self.assertEqual(ro.oracle_text(decimal.Decimal("1E+3")), "1000")
        self.assertEqual(ro.oracle_text(decimal.Decimal("12.50")), "12.50")
        self.assertEqual(ro.oracle_text(datetime.datetime(2026, 1, 2, 3, 4, 5, 600)), "2026-01-02 03:04:05.000600")
        self.assertEqual(ro.oracle_text(b"\xde\xad"), "\\xdead")
        self.assertEqual(ro.oracle_text(0.5), "0.5")
        self.assertEqual(ro.oracle_text("Əsgərov"), "Əsgərov")

    def test_watermark_condition_uses_binds(self):
        self.assertIsNone(ro.oracle_watermark(self.plan(), "2026-01-01 00:00:00"))
        incremental = {"load_strategy": "INCREMENTAL", "change_column": "changed", "overlap_minutes": 10}
        self.assertIsNone(ro.oracle_watermark(self.plan(incremental), None))
        condition, value = ro.oracle_watermark(self.plan(incremental), "2026-01-01 10:00:00")
        self.assertEqual((condition, value), ('"CHANGED" >= :watermark', datetime.datetime(2026, 1, 1, 9, 50)))
        condition, value = ro.oracle_watermark(self.plan(incremental, "TIMESTAMPTZ"), "2026-01-01 10:00:00+04")
        self.assertEqual((condition, value),
                         ('SYS_EXTRACT_UTC("CHANGED") >= :watermark', datetime.datetime(2026, 1, 1, 5, 50)))
        condition, value = ro.oracle_watermark(self.plan(incremental, "BIGINT"), "42")
        self.assertEqual((condition, value), ('"CHANGED" >= :watermark', 42))
        og.check_statement('SELECT "ID" FROM "S"."T" WHERE ' + condition)
        with self.assertRaises(ro.RunError):
            ro.oracle_watermark(self.plan(incremental), "not a date")

    def test_errors_keep_only_codes(self):
        error = ro.oracle_error(RuntimeError("ORA-00942: table or view 'IBS.SECRET_VALUE' does not exist"), "IBS", "T")
        self.assertEqual(error.code, "SOURCE_OBJECT_MISSING")
        self.assertNotIn("SECRET_VALUE", error.message)
        self.assertEqual(ro.oracle_error(RuntimeError("DPY-4024: call timeout"), "IBS", "T").code, "SOURCE_NO_RESPONSE")
        error = ro.oracle_error(RuntimeError("ORA-01722: invalid number 'abc'"), "IBS", "T")
        self.assertEqual(error.code, "SOURCE_ERROR")
        self.assertIn("ORA-01722", error.message)
        self.assertNotIn("abc", error.message)

    def test_is_oracle(self):
        self.assertTrue(ro.is_oracle({"source_type": "oracle "}))
        self.assertFalse(ro.is_oracle({"source_type": "POSTGRESQL"}))
        self.assertFalse(ro.is_oracle({}))


if __name__ == "__main__":
    unittest.main()
