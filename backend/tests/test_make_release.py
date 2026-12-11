"""Automatic release version of tools/release/make_release.py."""
from __future__ import annotations

import datetime
import importlib.util
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("make_release", ROOT / "tools" / "release" / "make_release.py")
make_release = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(make_release)

COMMIT = "77e64e38a1b2c3d4e5f60718293a4b5c6d7e8f90"


class AutoVersionTest(unittest.TestCase):
    def test_format(self):
        now = datetime.datetime(2026, 12, 11, 16, 6, 45)
        version = make_release.auto_version(COMMIT, now)
        self.assertEqual(version, "20261211-1606-77e64e3")
        self.assertTrue(make_release.VERSION_RE.match(version))

    def test_build_without_version_uses_auto_version(self):
        now = datetime.datetime(2026, 12, 11, 16, 6, 45).astimezone()
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            (out / "dwh_release_20261211-1606-77e64e3.zip").write_bytes(b"x")
            with mock.patch.object(make_release, "check_repository", return_value=COMMIT):
                with self.assertRaisesRegex(make_release.ReleaseError, "dwh_release_20261211-1606-77e64e3.zip"):
                    make_release.build(None, out, "3.13", True, now=now)

    def test_explicit_version_still_checked(self):
        with mock.patch.object(make_release, "check_repository", return_value=COMMIT):
            with self.assertRaises(make_release.ReleaseError):
                make_release.build("bad version", Path(tempfile.gettempdir()), "3.13", True)

    def test_version_argument_optional(self):
        with mock.patch.object(make_release, "build", side_effect=make_release.ReleaseError("stop")) as build:
            self.assertEqual(make_release.main(["--skip-build"]), 1)
        self.assertIsNone(build.call_args.args[0])


if __name__ == "__main__":
    unittest.main()
