"""I23: text checks, type mapping and generated SQL of marts from a ready query (dwh_api.sql_mart)."""
import unittest

from dwh_api import sql_mart
from dwh_api.sql_mart import CheckResult, Column, SqlMartError


class NormalizeTest(unittest.TestCase):
    def test_trailing_semicolons_and_spaces_dropped(self):
        self.assertEqual(sql_mart.normalize("  SELECT a FROM ods.t ;; \n"), "SELECT a FROM ods.t")

    def test_select_with_compound_and_comments_accepted(self):
        for text in ("with x as (select 1) select * from x", "(SELECT a FROM ods.t) UNION ALL (SELECT a FROM ods.u)",
                     "-- comment\n/* block */ SELECT a FROM ods.t"):
            self.assertTrue(sql_mart.normalize(text))

    def test_not_a_query_refused(self):
        for text in ("DELETE FROM ods.t", "update ods.t set a = 1", "CALL x()", "-- only a comment"):
            with self.assertRaises(SqlMartError) as ctx:
                sql_mart.normalize(text)
            self.assertEqual(ctx.exception.code, "DM_SQL_NOT_SELECT")

    def test_empty_and_long_refused(self):
        with self.assertRaises(SqlMartError) as ctx:
            sql_mart.normalize(" ; ")
        self.assertEqual(ctx.exception.code, "DM_SQL_EMPTY")
        with self.assertRaises(SqlMartError) as ctx:
            sql_mart.normalize("SELECT " + "a" * sql_mart.MAX_SQL_CHARS)
        self.assertEqual(ctx.exception.code, "DM_SQL_TOO_LONG")

    def test_wrapped_keeps_a_trailing_line_comment_inside(self):
        self.assertEqual(sql_mart.wrapped("SELECT a FROM ods.t -- c"), "SELECT * FROM (\nSELECT a FROM ods.t -- c\n) AS q")


class TypesTest(unittest.TestCase):
    def test_mapping(self):
        cases = {"bigint": "bigint", "integer": "integer", "smallint": "smallint", "numeric": "numeric",
                 "numeric(18,2)": "numeric(18,2)", "numeric(120,2)": "numeric", "double precision": "numeric",
                 "date": "date", "timestamp without time zone": "timestamp", "timestamp with time zone": "timestamptz",
                 "boolean": "boolean", "character varying(20)": "varchar(20)", "character(3)": "varchar(3)",
                 "character varying(20000)": "text", "character varying": "text", "text": "text", "uuid": "text",
                 "jsonb": "text", "interval": "text"}
        for source, expected in cases.items():
            self.assertEqual(sql_mart.map_type(source), expected, source)

    def test_varchar_read_as_text(self):
        self.assertEqual(sql_mart.cast_type("varchar(20)"), "text")
        self.assertEqual(sql_mart.cast_type("numeric(18,2)"), "numeric(18,2)")


class PlanTest(unittest.TestCase):
    def test_relations_of_nested_plan(self):
        plan = [{"Plan": {"Node Type": "Append", "Plans": [
            {"Node Type": "Seq Scan", "Schema": "ods", "Relation Name": "a"},
            {"Node Type": "Hash Join", "Plans": [{"Relation Name": "b", "Schema": "app"}]}]}}]
        self.assertEqual(sql_mart.plan_tables(plan), {("ods", "a"), ("app", "b")})


class FieldsTest(unittest.TestCase):
    def result(self, *columns):
        return CheckResult("SELECT 1", ["t"], list(columns))

    def test_fields_from_the_check_with_key_and_titles(self):
        r = self.result(Column("id", "bigint", "bigint"), Column("name", "text", "text"))
        self.assertEqual(sql_mart.fields_document(r, "id", {"name": " Имя ", "x": "ignored"}),
                         [{"name": "id", "title": None, "type": "bigint", "is_key": True},
                          {"name": "name", "title": "Имя", "type": "text", "is_key": False}])

    def test_column_problems_and_key_refused(self):
        r = self.result(Column("id", "bigint", "bigint"), Column("?column?", "integer", "integer", "bad name"))
        with self.assertRaises(SqlMartError) as ctx:
            sql_mart.fields_document(r, "id")
        self.assertEqual(ctx.exception.code, "DM_SQL_COLUMNS_INVALID")
        r = self.result(Column("id", "bigint", "bigint"), Column("name", "text", "text"))
        with self.assertRaises(SqlMartError) as ctx:
            sql_mart.fields_document(r, "other")
        self.assertEqual(ctx.exception.code, "DM_SQL_KEY_INVALID")
        with self.assertRaises(SqlMartError):
            sql_mart.fields_document(self.result(Column("id", "bigint", "bigint")), "id")


class GeneratedSqlTest(unittest.TestCase):
    def test_read_sql_casts_fields_and_adds_load_time(self):
        text = sql_mart.read_sql("SELECT a, b FROM ods.t", [("a", "bigint"), ("b", "varchar(10)")])
        self.assertEqual(text, 'SELECT CAST(q."a" AS bigint) AS "a", CAST(q."b" AS text) AS "b", now() AS "dm_loaded_at" '
                               'FROM (\nSELECT a, b FROM ods.t\n) AS q')

    def test_key_checks(self):
        self.assertIn('WHERE q."id" IS NULL', sql_mart.key_null_sql("SELECT id FROM ods.t", "id"))
        dup = sql_mart.key_duplicates_sql("SELECT id FROM ods.t", "id", 10)
        self.assertIn('GROUP BY q."id" HAVING count(*) > 1', dup)
        self.assertTrue(dup.endswith("LIMIT 10"))

    def test_password_required(self):
        import os
        saved = os.environ.pop(sql_mart.PASSWORD_ENV, None)
        try:
            with self.assertRaises(SqlMartError) as ctx:
                sql_mart.password()
            self.assertEqual(ctx.exception.code, "DM_SQL_NOT_CONFIGURED")
        finally:
            if saved is not None:
                os.environ[sql_mart.PASSWORD_ENV] = saved


if __name__ == "__main__":
    unittest.main()


class _Diag:
    def __init__(self, sqlstate, message, position):
        self.sqlstate = sqlstate
        self.message_primary = message
        self.statement_position = position


class _DbError(sql_mart.psycopg.Error):
    def __init__(self, sqlstate, message, position=None):
        self._diag = _Diag(sqlstate, message, position)
        super().__init__(message)

    @property
    def diag(self):
        return self._diag

    @property
    def sqlstate(self):
        return self._diag.sqlstate


class _Cursor:
    def __init__(self, conn):
        self.conn = conn

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, statement, params=None):
        self.conn.statements.append(statement)
        if self.conn.error is not None:
            raise self.conn.error

    def fetchone(self):
        return {"QUERY PLAN": self.conn.plan}


class _Conn:
    def __init__(self, plan=None, error=None):
        self.plan, self.error, self.statements, self.rollbacks = plan, error, [], 0

    def cursor(self):
        return _Cursor(self)

    def rollback(self):
        self.rollbacks += 1


class ParseTest(unittest.TestCase):
    """I26: check while typing -- EXPLAIN only, errors as the result with their position in the client text."""

    def statement_position(self, client_text, fragment):
        """Position PostgreSQL would report for fragment (1-based, in the EXPLAIN statement actually sent)."""
        text = sql_mart.normalize(client_text)
        statement = sql_mart.EXPLAIN_PREFIX + sql_mart.wrapped(text)
        return statement.index(fragment) + 1

    def test_ok_explains_only_and_rolls_back(self):
        conn = _Conn(plan=[{"Plan": {"Schema": "ods", "Relation Name": "app_retail_applicant"}}])
        result = sql_mart.parse(conn, "SELECT id FROM ods.app_retail_applicant")
        self.assertTrue(result.ok)
        self.assertEqual(result.tables, ["app_retail_applicant"])
        self.assertEqual(len(conn.statements), 1)
        self.assertTrue(conn.statements[0].startswith("EXPLAIN (FORMAT JSON, VERBOSE) SELECT * FROM ("))
        self.assertEqual(conn.rollbacks, 1)

    def test_error_position_maps_to_the_client_text(self):
        client = "\n\n  SELECT c.idd\n  FROM ods.t c"
        position = self.statement_position(client, "c.idd")
        conn = _Conn(error=_DbError("42703", 'column c.idd does not exist', str(position)))
        result = sql_mart.parse(conn, client)
        self.assertFalse(result.ok)
        self.assertEqual(result.code, "DM_SQL_INVALID")
        self.assertEqual(result.position, client.index("c.idd"))
        self.assertEqual(conn.rollbacks, 1)

    def test_position_outside_the_text_is_dropped(self):
        conn = _Conn(error=_DbError("42601", "syntax error at end of input", "3"))
        self.assertIsNone(sql_mart.parse(conn, "SELECT a FROM ods.t WHERE").position)

    def test_rights_and_schema_rules(self):
        conn = _Conn(error=_DbError("42501", "permission denied for schema app"))
        self.assertEqual(sql_mart.parse(conn, "SELECT * FROM app.user_account").code, "DM_SQL_NOT_ALLOWED")
        conn = _Conn(plan=[{"Plan": {"Schema": "meta", "Relation Name": "x"}}])
        self.assertEqual(sql_mart.parse(conn, "SELECT * FROM meta.x").code, "DM_SQL_NOT_ALLOWED")
        conn = _Conn(plan=[{"Plan": {"Node Type": "Result"}}])
        self.assertEqual(sql_mart.parse(conn, "SELECT 1").code, "DM_SQL_NO_TABLE")

    def test_text_rules_need_no_database(self):
        conn = _Conn()
        self.assertEqual(sql_mart.parse(conn, "DELETE FROM ods.t").code, "DM_SQL_NOT_SELECT")
        self.assertEqual(conn.statements, [])

    def test_broken_connection_is_raised(self):
        conn = _Conn(error=_DbError(None, "server closed the connection"))
        with self.assertRaises(sql_mart.psycopg.Error):
            sql_mart.parse(conn, "SELECT a FROM ods.t")
