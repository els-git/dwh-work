"""I13-16 (package 039): module of a source system in the API -- routes, payloads, list merge, error mapping."""
from __future__ import annotations

import os
import unittest
from unittest import mock

os.environ.setdefault("DWH_APP_PASSWORD", "unused")

from fastapi import HTTPException  # noqa: E402

from dwh_api import integration_admin as ia  # noqa: E402
from dwh_api import module_catalog as mc  # noqa: E402


class _Diag:
    def __init__(self, message):
        self.message_primary = message


class _DbError(Exception):
    def __init__(self, message):
        super().__init__(message)
        self.diag = _Diag(message)


def status_of(raiser, message: str) -> int:
    try:
        raiser(_DbError(message))
    except HTTPException as exc:
        return exc.status_code
    raise AssertionError("no HTTP error raised")


class _Cursor:
    """Answers the statements of the source list / create / update in order and records them."""

    def __init__(self, answers):
        self.answers = list(answers)
        self.statements = []
        self.current = None

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, statement, params=None):
        self.statements.append((" ".join(statement.split()), params))
        self.current = self.answers.pop(0) if self.answers else None

    def fetchone(self):
        return self.current

    def fetchall(self):
        return self.current


class _Conn:
    def __init__(self, cursor):
        self.cur = cursor
        self.committed = False

    def cursor(self):
        return self.cur

    def commit(self):
        self.committed = True

    def rollback(self):
        pass

    def close(self):
        pass


class _Request:
    cookies = {"dwh_session": "x" * 40}
    headers = {}


class SourceModuleApiTest(unittest.TestCase):
    def test_routes(self):
        routes = {(sorted(r.methods)[0], r.path) for r in ia.router.routes if hasattr(r, "methods")}
        self.assertIn(("GET", "/api/admin/integrations/module-options"), routes)

    def test_module_is_required_in_create_and_update(self):
        with self.assertRaises(Exception):
            ia.SourceSystemCreateRequest(code="A", name="a", source_type="API")
        with self.assertRaises(Exception):
            ia.SourceSystemUpdateRequest(name="a", source_type="API", module_code="")
        ok = ia.SourceSystemCreateRequest(code="A", name="a", source_type="API", module_code="cdp")
        self.assertEqual(ok.module_code, "cdp")

    def test_list_merges_modules(self):
        cur = _Cursor([
            [{"source_system_id": 1, "code": "A"}, {"source_system_id": 2, "code": "B"}],
            [{"source_system_id": 1, "module_code": "CDP", "module_name": "Хранилище данных"}],
        ])
        with mock.patch.object(ia, "connect_control", return_value=_Conn(cur)), \
                mock.patch.object(ia, "_session_token_hash", return_value="h"):
            rows = ia.list_source_systems(_Request())
        self.assertEqual(rows[0]["module_code"], "CDP")
        self.assertIsNone(rows[1]["module_code"])
        self.assertIn("integration_source_system_modules", cur.statements[1][0])

    def test_create_sets_module_in_the_same_transaction(self):
        cur = _Cursor([None, {"source_system_id": 7}, {"changed": True}])
        conn = _Conn(cur)
        payload = ia.SourceSystemCreateRequest(code="hr_src", name="HR", source_type="API", module_code=" hr ")
        with mock.patch.object(ia, "connect_control", return_value=conn), \
                mock.patch.object(ia, "_session_token_hash", return_value="h"):
            answer = ia.create_source_system(payload, _Request())
        self.assertEqual(answer.id, 7)
        self.assertTrue(conn.committed)
        last = cur.statements[-1]
        self.assertIn("integration_source_system_set_module", last[0])
        self.assertEqual(last[1], ("h", 7, "HR"))

    def test_update_reports_a_module_change(self):
        cur = _Cursor([None, {"changed": False}, {"changed": True}])
        payload = ia.SourceSystemUpdateRequest(name="HR", source_type="API", module_code="CDP")
        with mock.patch.object(ia, "connect_control", return_value=_Conn(cur)), \
                mock.patch.object(ia, "_session_token_hash", return_value="h"):
            answer = ia.update_source_system(payload, _Request(), 7)
        self.assertTrue(answer.changed)

    def test_error_mapping(self):
        self.assertEqual(status_of(ia._raise_database_error, "Invalid module (unknown or disabled): HR"), 422)
        self.assertEqual(status_of(ia._raise_database_error, "Module is required"), 422)
        self.assertEqual(status_of(mc._raise_database_error, "Module is used by source systems: PV_API, PV_FILES"), 409)


if __name__ == "__main__":
    unittest.main()
