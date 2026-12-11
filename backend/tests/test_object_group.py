"""I15: groups of objects — API models, error mapping and the calls to the database functions."""

import json
import os
import unittest
from unittest import mock

os.environ.setdefault("DWH_DB_NAME", "unit-test-not-used")
os.environ.setdefault("DWH_APP_PASSWORD", "unit-test-not-used")

import psycopg
from fastapi import HTTPException
from pydantic import ValidationError

from dwh_api import object_group_admin as api


class FakeDbError(psycopg.Error):
    pass


def group(**kw):
    data = {"group_code": "NIGHT", "group_name": "Night", "members": [{"source_object_id": 5, "step_no": 1}]}
    data.update(kw)
    return api.ObjectGroupSave(**data)


class ModelTest(unittest.TestCase):
    def test_valid_and_defaults(self):
        g = group()
        self.assertTrue(g.is_active)
        self.assertEqual(api.ObjectGroupRunStart().run_kind, "RUN")

    def test_rejected_values(self):
        for bad in ({"members": []}, {"members": [{"source_object_id": 5, "step_no": 0}]},
                    {"members": [{"source_object_id": 5, "step_no": 100}]},
                    {"members": [{"source_object_id": 0, "step_no": 1}]}, {"group_name": ""}):
            with self.assertRaises(ValidationError, msg=str(bad)):
                group(**bad)
        with self.assertRaises(ValidationError):
            api.ObjectGroupRunStart(run_kind="CONTINUE_ODS")
        with self.assertRaises(ValidationError):
            api.ObjectGroupScheduleSave(enabled=True, frequency="DAILY", at_time="24:00")


class CallTest(unittest.TestCase):
    def call(self, fn, *args, result=None, **kw):
        with mock.patch.object(api.object_run_admin, "_call", return_value=result) as call:
            value = fn(*args, request=mock.Mock(), **kw)
        self.assertIs(call.call_args.kwargs["raise_error"], api._raise_group_error)
        return value, call.call_args.args[1], call.call_args.args[2]

    def test_create_passes_members_as_json(self):
        payload = group(members=[{"source_object_id": 7, "step_no": 2}, {"source_object_id": 5, "step_no": 1}])
        value, sql, params = self.call(api.create_object_group, payload, result={"group_id": 1})
        self.assertEqual(value, {"group_id": 1})
        self.assertIn("app.object_group_save", sql)
        self.assertEqual(params[:5], (None, "NIGHT", "Night", None, True))
        self.assertEqual(json.loads(params[5]), [{"source_object_id": 7, "step_no": 2},
                                                 {"source_object_id": 5, "step_no": 1}])

    def test_create_needs_code(self):
        with self.assertRaises(HTTPException) as ctx:
            api.create_object_group(group(group_code=" "), request=mock.Mock())
        self.assertEqual(ctx.exception.status_code, 422)

    def test_update_schedule_start_resume_stop(self):
        _, sql, params = self.call(api.update_object_group, group(group_code=None), result={}, group_id=3)
        self.assertEqual(params[0], 3)
        sched = api.ObjectGroupScheduleSave(enabled=True, frequency="WEEKLY", at_time="02:30", week_days=[1, 3])
        _, sql, params = self.call(api.save_object_group_schedule, sched, result={}, group_id=3)
        self.assertIn("app.object_group_schedule_save", sql)
        self.assertEqual(params, (3, True, "WEEKLY", None, "02:30", [1, 3], "RUN"))
        value, sql, params = self.call(api.start_object_group_run, api.ObjectGroupRunStart(run_kind="FULL_RERUN"),
                                       result=11, group_id=3)
        self.assertEqual((value, params), ({"group_run_id": 11}, (3, "FULL_RERUN")))
        _, sql, params = self.call(api.resume_object_group_run, result={}, group_run_id=11)
        self.assertIn("app.object_group_run_resume", sql)
        self.assertEqual(params, (11,))
        _, sql, params = self.call(api.stop_object_group_run, result={}, group_run_id=11)
        self.assertIn("app.object_group_run_stop", sql)

    def test_list(self):
        value, sql, _ = self.call(api.list_object_groups, result={"groups": []})
        self.assertEqual(value, {"groups": []})
        self.assertIn("app.object_group_list", sql)

    def test_error_mapping(self):
        cases = {"Group already has a running run": 409,
                 "Invalid group: an object is listed twice": 422,
                 "Objects of the group are not ready (no published READY configuration or not active): X": 422,
                 "Only a failed or stopped group run can be continued": 422,
                 "Only a running group run can be stopped": 422,
                 "Group run not found": 422}
        for message, status in cases.items():
            with mock.patch.object(api, "_db_message", return_value=message):
                with self.assertRaises(HTTPException) as ctx:
                    api._raise_group_error(FakeDbError(message))
            self.assertEqual(ctx.exception.status_code, status, message)

    def test_other_errors_go_to_common_handler(self):
        with mock.patch.object(api, "_db_message", return_value="Integration run access denied"), \
                mock.patch.object(api, "_raise_database_error", side_effect=HTTPException(status_code=403)) as common:
            with self.assertRaises(HTTPException) as ctx:
                api._raise_group_error(FakeDbError("x"))
        self.assertEqual(ctx.exception.status_code, 403)
        common.assert_called_once()


class RouteTest(unittest.TestCase):
    def test_routes_registered(self):
        from fastapi.testclient import TestClient
        from dwh_api.main import app
        client = TestClient(app)
        # without a session the middleware refuses; the route exists (not 404)
        for method, path in (("get", "/api/admin/integrations/object-groups"),
                             ("post", "/api/admin/integrations/object-groups"),
                             ("put", "/api/admin/integrations/object-groups/1"),
                             ("put", "/api/admin/integrations/object-groups/1/schedule"),
                             ("post", "/api/admin/integrations/object-groups/1/runs"),
                             ("post", "/api/admin/integrations/object-group-runs/1/resume"),
                             ("post", "/api/admin/integrations/object-group-runs/1/stop")):
            kwargs = {} if method == "get" else {"json": {}}
            self.assertNotEqual(getattr(client, method)(path, **kwargs).status_code, 404, path)


if __name__ == "__main__":
    unittest.main()
