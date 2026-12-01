"""I25: license core (signature, server, stages), restrictions of the API, the dispatcher gate and the PC tool."""
from __future__ import annotations

import base64
import importlib.util
import json
import os
import sys
import tempfile
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

os.environ.setdefault("DWH_APP_PASSWORD", "unused")

from cryptography.hazmat.primitives import serialization  # noqa: E402
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey  # noqa: E402

from dwh_api import license_core as lc  # noqa: E402

REPO = Path(__file__).resolve().parents[2]
FP = "ab" * 32
TODAY = date(2026, 12, 1)


def _load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class KeyCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        base = Path(self.tmp.name)
        self.key = Ed25519PrivateKey.generate()
        pub = base / "pub.pem"
        pub.write_bytes(self.key.public_key().public_bytes(serialization.Encoding.PEM,
                                                           serialization.PublicFormat.SubjectPublicKeyInfo))
        self.machine = base / "machine-id"
        self.machine.write_text("0123456789abcdef0123456789abcdef\n", encoding="ascii")
        self.env = mock.patch.dict(os.environ, {"DWH_LICENSE_PUBLIC_KEY_FILE": str(pub),
                                                "DWH_MACHINE_ID_FILE": str(self.machine)})
        self.env.start()

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()

    def doc(self, key=None, **overrides) -> str:
        payload = {"license_no": "DWH-1", "customer": "Bank", "issued_at": "2026-11-30", "valid_from": "2026-11-30",
                   "valid_until": "2027-11-30", "max_users": 50, "server_fingerprint": FP}
        payload.update(overrides)
        sig = base64.b64encode((key or self.key).sign(lc.canonical(payload))).decode()
        return json.dumps({"format": lc.FORMAT, "license": payload, "signature": sig})


class ParseTest(KeyCase):
    def test_valid_document(self):
        lic = lc.parse(self.doc())
        self.assertEqual((lic.license_no, lic.max_users, lic.valid_until), ("DWH-1", 50, date(2027, 11, 30)))

    def test_changed_field_breaks_signature(self):
        data = json.loads(self.doc())
        data["license"]["max_users"] = 500
        with self.assertRaises(lc.LicenseError) as ctx:
            lc.parse(json.dumps(data))
        self.assertEqual(ctx.exception.code, "LICENSE_SIGNATURE")

    def test_other_key_is_refused(self):
        with self.assertRaises(lc.LicenseError) as ctx:
            lc.parse(self.doc(key=Ed25519PrivateKey.generate()))
        self.assertEqual(ctx.exception.code, "LICENSE_SIGNATURE")

    def test_format_errors(self):
        for text in ("", "not json", json.dumps({"format": "X"}), json.dumps({"format": lc.FORMAT, "license": {}})):
            with self.subTest(text=text[:20]), self.assertRaises(lc.LicenseError) as ctx:
                lc.parse(text)
            self.assertEqual(ctx.exception.code, "LICENSE_FORMAT")

    def test_bad_users_or_fingerprint(self):
        for overrides in ({"max_users": 0}, {"max_users": True}, {"server_fingerprint": "xyz"}):
            with self.subTest(overrides=overrides), self.assertRaises(lc.LicenseError) as ctx:
                lc.parse(self.doc(**overrides))
            self.assertEqual(ctx.exception.code, "LICENSE_FORMAT")

    def test_missing_public_key(self):
        with mock.patch.dict(os.environ, {"DWH_LICENSE_PUBLIC_KEY_FILE": "/nonexistent/key.pem"}):
            with self.assertRaises(lc.LicenseError) as ctx:
                lc.parse(self.doc())
        self.assertEqual(ctx.exception.code, "LICENSE_NO_PUBLIC_KEY")

    def test_install_checks_server_and_dates(self):
        self.assertEqual(lc.check_for_install(self.doc(), TODAY, FP).license_no, "DWH-1")
        cases = (({}, "cd" * 32, "LICENSE_SERVER"), ({"valid_until": "2026-11-30"}, FP, "LICENSE_EXPIRED"),
                 ({"valid_from": "2026-12-05", "valid_until": "2027-12-05"}, FP, "LICENSE_NOT_YET"))
        for overrides, fp, code in cases:
            with self.subTest(code=code), self.assertRaises(lc.LicenseError) as ctx:
                lc.check_for_install(self.doc(**overrides), TODAY, fp)
            self.assertEqual(ctx.exception.code, code)

    def test_fingerprint_is_sha256_of_machine_id(self):
        import hashlib
        self.assertEqual(lc.server_fingerprint(),
                         hashlib.sha256(b"0123456789abcdef0123456789abcdef").hexdigest())
        self.machine.write_text("", encoding="ascii")
        with self.assertRaises(lc.LicenseError):
            lc.server_fingerprint()


class StageTest(KeyCase):
    def stage(self, today: date, doc: str | None = None, first=date(2026, 11, 30), fp=FP):
        return lc.compute_status(doc, first, today, fp)

    def test_license_stages(self):
        doc = self.doc(valid_until="2027-11-30")
        expected = [(date(2027, 10, 1), "OK"), (date(2027, 11, 1), "WARNING"), (date(2027, 11, 30), "WARNING"),
                    (date(2027, 12, 1), "GRACE"), (date(2027, 12, 14), "GRACE"), (date(2027, 12, 15), "RESTRICTED"),
                    (date(2027, 12, 28), "RESTRICTED"), (date(2027, 12, 29), "STOPPED")]
        for today, stage in expected:
            with self.subTest(today=today):
                status = self.stage(today, doc)
                self.assertEqual(status.stage, stage)
                self.assertTrue(status.licensed)
        self.assertFalse(self.stage(date(2027, 12, 14), doc).config_locked)
        restricted = self.stage(date(2027, 12, 15), doc)
        self.assertTrue(restricted.config_locked)
        self.assertFalse(restricted.loads_stopped)
        self.assertTrue(self.stage(date(2027, 12, 29), doc).loads_stopped)

    def test_next_stage_dates(self):
        doc = self.doc(valid_until="2027-11-30")
        self.assertEqual(self.stage(date(2027, 11, 1), doc).next_stage_date, date(2027, 12, 1))
        self.assertEqual(self.stage(date(2027, 12, 1), doc).next_stage_date, date(2027, 12, 15))
        self.assertEqual(self.stage(date(2027, 12, 15), doc).next_stage_date, date(2027, 12, 29))

    def test_trial_without_license(self):
        first = datetime(2026, 11, 30, 10, 0, tzinfo=timezone.utc)
        self.assertEqual(self.stage(date(2026, 12, 29), first=first).stage, "TRIAL")
        self.assertEqual(self.stage(date(2026, 12, 30), first=first).stage, "RESTRICTED")
        self.assertEqual(self.stage(date(2027, 1, 12), first=first).stage, "RESTRICTED")
        self.assertEqual(self.stage(date(2027, 1, 13), first=first).stage, "STOPPED")
        self.assertFalse(self.stage(date(2026, 12, 1), first=first).licensed)

    def test_invalid_license_counts_as_none(self):
        status = self.stage(TODAY, self.doc(), fp="cd" * 32)
        self.assertEqual((status.stage, status.problem), ("TRIAL", "LICENSE_SERVER"))
        status = self.stage(TODAY, self.doc(), fp=None)
        self.assertEqual(status.problem, "LICENSE_SERVER")
        data = json.loads(self.doc())
        data["license"]["valid_until"] = "2099-01-01"
        self.assertEqual(self.stage(TODAY, json.dumps(data)).problem, "LICENSE_SIGNATURE")


class RestrictionTest(unittest.TestCase):
    def setUp(self):
        from dwh_api import license_admin
        self.la = license_admin

    def refusal(self, stage: str, method: str, path: str):
        status = lc.Status(stage, True, None, None, None, None)
        with mock.patch.object(self.la, "current", return_value=({}, status)):
            return self.la.restriction_for(method, path)

    def test_open_stages(self):
        for stage in ("TRIAL", "OK", "WARNING", "GRACE"):
            self.assertIsNone(self.refusal(stage, "POST", "/api/admin/users"))

    def test_restricted_locks_settings_only(self):
        self.assertEqual(self.refusal("RESTRICTED", "POST", "/api/admin/users")[0], "LICENSE_RESTRICTED")
        self.assertEqual(self.refusal("RESTRICTED", "PUT", "/api/admin/integrations/source-objects/1/config")[0],
                         "LICENSE_RESTRICTED")
        self.assertEqual(self.refusal("RESTRICTED", "POST", "/api/ai/admin/glossary")[0], "LICENSE_RESTRICTED")
        self.assertIsNone(self.refusal("RESTRICTED", "GET", "/api/admin/users"))
        self.assertIsNone(self.refusal("RESTRICTED", "POST", "/api/admin/license"))
        self.assertIsNone(self.refusal("RESTRICTED", "POST", "/api/admin/integrations/object-run-requests"))
        self.assertIsNone(self.refusal("RESTRICTED", "POST", "/api/reports/saved/reports"))
        self.assertIsNone(self.refusal("RESTRICTED", "POST", "/api/ai/report"))

    def test_stopped_refuses_new_runs_but_not_cancel(self):
        self.assertEqual(self.refusal("STOPPED", "POST", "/api/admin/integrations/object-run-requests")[0],
                         "LICENSE_LOADS_STOPPED")
        self.assertEqual(self.refusal("STOPPED", "POST", "/api/admin/integrations/dm/run-requests")[0],
                         "LICENSE_LOADS_STOPPED")
        self.assertIsNone(self.refusal("STOPPED", "POST", "/api/admin/integrations/object-run-requests/5/cancel"))
        self.assertIsNone(self.refusal("STOPPED", "POST", "/api/admin/license"))

    def test_unknown_state_never_locks(self):
        with mock.patch.object(self.la, "current", return_value=(None, None)):
            self.assertIsNone(self.la.restriction_for("POST", "/api/admin/users"))


class MiddlewareTest(unittest.TestCase):
    def test_refusal_is_423_with_code(self):
        from fastapi.testclient import TestClient

        from dwh_api import main
        with mock.patch.object(main, "license_restriction_for",
                               return_value=("LICENSE_RESTRICTED", "settings are locked")):
            response = TestClient(main.app).post("/api/admin/admin-guide")
        self.assertEqual(response.status_code, 423)
        self.assertTrue(response.json()["message"].startswith("LICENSE_RESTRICTED"))

    def test_no_refusal_passes_through(self):
        from fastapi.testclient import TestClient

        from dwh_api import main
        with mock.patch.object(main, "license_restriction_for", return_value=None):
            response = TestClient(main.app).post("/api/admin/admin-guide")
        self.assertEqual(response.status_code, 405)


class DispatcherGateTest(KeyCase):
    def setUp(self):
        super().setUp()
        sys.path.insert(0, str(REPO / "etl" / "src"))
        self.disp = _load("run_request_dispatcher_i25", REPO / "etl" / "src" / "run_request_dispatcher.py")

    def tearDown(self):
        sys.path.remove(str(REPO / "etl" / "src"))
        super().tearDown()

    def conn(self, present: bool, row):
        cur = mock.MagicMock()
        cur.fetchone.side_effect = [(present,), row]
        conn = mock.MagicMock()
        conn.cursor.return_value.__enter__.return_value = cur
        return conn

    def test_stopped_trial_stops_loads(self):
        old = datetime(2020, 1, 1, tzinfo=timezone.utc)
        self.assertTrue(self.disp.loads_stopped_by_license(self.conn(True, (None, old))))

    def test_trial_and_license_run(self):
        self.assertFalse(self.disp.loads_stopped_by_license(self.conn(True, (None, datetime.now(timezone.utc)))))
        fp = lc.server_fingerprint()
        doc = self.doc(server_fingerprint=fp, valid_until=(date.today() + timedelta(days=100)).isoformat())
        self.assertFalse(self.disp.loads_stopped_by_license(self.conn(True, (doc, None))))

    def test_without_package_or_on_error_loads_run(self):
        self.assertFalse(self.disp.loads_stopped_by_license(self.conn(False, None)))
        conn = mock.MagicMock()
        conn.cursor.side_effect = RuntimeError("database is down")
        self.assertFalse(self.disp.loads_stopped_by_license(conn))


class ToolTest(unittest.TestCase):
    def test_keypair_issue_show(self):
        tool = _load("make_license_i25", REPO / "tools" / "license" / "make_license.py")
        with tempfile.TemporaryDirectory() as tmp:
            key_dir = Path(tmp) / "keys"
            private_path, public_path = tool.new_keypair(key_dir, b"long passphrase 123")
            self.assertIn(b"ENCRYPTED", private_path.read_bytes())
            with self.assertRaises(SystemExit):
                tool.new_keypair(key_dir, b"long passphrase 123")  # never overwritten
            args = mock.Mock(license_no="DWH-2026-001", customer="Bank", valid_from=None, until=date(2027, 12, 31),
                             users=50, fingerprint=FP.upper())
            text = tool.issue(key_dir, b"long passphrase 123", tool.build_payload(args, date(2026, 12, 1)))
            with mock.patch.dict(os.environ, {"DWH_LICENSE_PUBLIC_KEY_FILE": str(public_path)}):
                lic = lc.check_for_install(text, date(2026, 12, 1), FP)
            self.assertEqual((lic.max_users, lic.server_fingerprint), (50, FP))
            with self.assertRaises(Exception):
                tool.issue(key_dir, b"wrong passphrase", {"a": 1})


class RepositoryKeyTest(unittest.TestCase):
    def test_no_private_key_in_repository(self):
        for path in (REPO / "backend" / "src").rglob("*.pem"):
            self.assertNotIn(b"PRIVATE KEY", path.read_bytes(), path)


if __name__ == "__main__":
    unittest.main()
