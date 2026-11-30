"""I12-08: API of the button "Create folder" (request to dwh-folders, events of package 040) and the guide route."""
from __future__ import annotations

import os
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

os.environ.setdefault("DWH_APP_PASSWORD", "unused")

from fastapi import HTTPException  # noqa: E402

from dwh_api import admin_guide  # noqa: E402
from dwh_api import file_source_admin as fsa  # noqa: E402


class FolderRouteTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        base = Path(self.tmp.name)
        self.root = base / "files"
        self.root.mkdir()
        self.requests = base / "lib" / "folder-requests"
        self.requests.parent.mkdir()
        self.events: list[tuple] = []
        env = {"DWH_FILE_ROOT": str(self.root), "DWH_FOLDER_REQUEST_DIR": str(self.requests),
               "DWH_FOLDER_WAIT_SECONDS": "2"}
        self.patches = [mock.patch.dict(os.environ, env),
                        mock.patch.object(fsa, "config_state", return_value={"source_code": "PV_NEW"}),
                        mock.patch.object(fsa, "_execute", side_effect=self.execute),
                        mock.patch.object(fsa, "_connect_and", side_effect=lambda request, op: op(None, "h", "r")),
                        mock.patch.object(fsa, "FOLDER_POLL_SECONDS", 0.05)]
        for p in self.patches:
            p.start()

    def tearDown(self):
        for p in reversed(self.patches):
            p.stop()
        self.tmp.cleanup()

    def execute(self, conn, request_id, sql, params):
        self.events.append(params[2:])
        return [{"id": len(self.events)}]

    def serve_once(self, create: bool):
        """Plays dwh-folders: waits for the request, creates the folder (or not) and removes the request."""
        def run():
            deadline = time.monotonic() + 2
            while time.monotonic() < deadline:
                request = self.requests / "PV_NEW"
                if request.exists():
                    if create:
                        (self.root / "PV_NEW").mkdir()
                    request.unlink()
                    return
                time.sleep(0.02)
        thread = threading.Thread(target=run)
        thread.start()
        return thread

    def test_creates_and_logs_requested_then_created(self):
        thread = self.serve_once(create=True)
        answer = fsa.post_file_folder(mock.Mock(), 5)
        thread.join()
        self.assertTrue(answer.folder_exists)
        self.assertEqual(answer.folder, str(self.root / "PV_NEW"))
        self.assertEqual(self.events, [("REQUESTED", None), ("CREATED", None)])
        self.assertEqual(oct(self.requests.stat().st_mode & 0o777), "0o700")

    def test_no_folder_in_time_logs_failed_and_refuses(self):
        thread = self.serve_once(create=False)
        with self.assertRaises(HTTPException) as ctx:
            fsa.post_file_folder(mock.Mock(), 5)
        thread.join()
        self.assertEqual(ctx.exception.status_code, 422)
        self.assertIn("FILE_FOLDER_NOT_CREATED", ctx.exception.detail)
        self.assertEqual(self.events[0], ("REQUESTED", None))
        self.assertEqual(self.events[1][0], "FAILED")
        self.assertIn("journalctl -u dwh-folders", self.events[1][1])

    def test_existing_folder_is_409_without_events(self):
        (self.root / "PV_NEW").mkdir()
        with self.assertRaises(HTTPException) as ctx:
            fsa.post_file_folder(mock.Mock(), 5)
        self.assertEqual(ctx.exception.status_code, 409)
        self.assertEqual(self.events, [])

    def test_event_failure_stops_before_the_request(self):
        def broken(*args):
            raise HTTPException(status_code=500, detail="function app.integration_file_folder_log does not exist")
        with mock.patch.object(fsa, "_execute", side_effect=broken):
            with self.assertRaises(HTTPException):
                fsa.post_file_folder(mock.Mock(), 5)
        self.assertFalse(self.requests.exists() and any(self.requests.iterdir()))

    def test_request_refuses_a_code_that_is_not_a_plain_name(self):
        with self.assertRaises(HTTPException):
            fsa.request_folder("../etc", self.requests)

    def test_route_registered(self):
        routes = {(sorted(r.methods)[0], r.path) for r in fsa.router.routes if hasattr(r, "methods")}
        self.assertIn(("POST", "/api/admin/integrations/source-objects/{source_object_id}/file-folder"), routes)


class GuideRouteTest(unittest.TestCase):
    def test_guide_is_in_the_repository_and_served_as_pdf(self):
        self.assertTrue(admin_guide.GUIDE.is_file())
        answer = admin_guide.admin_guide(mock.Mock())
        self.assertEqual(answer.media_type, "application/pdf")

    def test_missing_guide_is_404(self):
        with mock.patch.object(admin_guide, "GUIDE", Path("/nonexistent/guide.pdf")):
            with self.assertRaises(HTTPException) as ctx:
                admin_guide.admin_guide(mock.Mock())
        self.assertEqual(ctx.exception.status_code, 404)


if __name__ == "__main__":
    unittest.main()
