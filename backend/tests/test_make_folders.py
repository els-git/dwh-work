"""I12-08: tools/server/dwh_make_folders.py -- folders of file sources created on request (run as root on the server).

The tests run as the current user: owner_uid is the current uid and the group is the current group, so the rules
(names, links, existing entries, removal of every request) are checked without root.
"""
from __future__ import annotations

import grp
import os
import stat
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tools" / "server"))

import dwh_make_folders as mf  # noqa: E402


class MakeFoldersTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        base = Path(self.tmp.name)
        self.requests = base / "folder-requests"
        self.requests.mkdir(mode=0o700)
        self.root = base / "files"
        self.root.mkdir()
        self.uid = os.getuid()
        self.group = grp.getgrgid(os.getgid()).gr_name
        self.outside = base / "outside"
        self.outside.mkdir()

    def tearDown(self):
        self.tmp.cleanup()

    def run_requests(self, *names):
        for name in names:
            (self.requests / name).touch()
        return dict(mf.process(self.requests, self.root, self.group, self.uid))

    def test_creates_folder_0750_and_removes_request(self):
        result = self.run_requests("PV_FILES")
        self.assertEqual(result, {"PV_FILES": "CREATED"})
        folder = self.root / "PV_FILES"
        self.assertTrue(folder.is_dir())
        self.assertEqual(stat.S_IMODE(folder.stat().st_mode), 0o750)
        self.assertEqual(list(self.requests.iterdir()), [])

    def test_existing_folder_is_left_alone(self):
        (self.root / "PV_FILES").mkdir(mode=0o700)
        self.assertEqual(self.run_requests("PV_FILES"), {"PV_FILES": "EXISTS"})
        self.assertEqual(stat.S_IMODE((self.root / "PV_FILES").stat().st_mode), 0o700)

    def test_invalid_names_are_refused_and_removed(self):
        result = self.run_requests("bad-name", "x y", ".hidden")
        self.assertTrue(all(v.startswith("REFUSED") for v in result.values()))
        self.assertEqual(list(self.root.iterdir()), [])
        self.assertEqual(list(self.requests.iterdir()), [])

    def test_existing_file_or_link_with_the_name_is_refused(self):
        (self.root / "A_FILE").write_text("x")
        (self.root / "A_LINK").symlink_to(self.outside)
        result = self.run_requests("A_FILE", "A_LINK")
        self.assertEqual(result["A_FILE"], "REFUSED: exists and is not a folder")
        self.assertEqual(result["A_LINK"], "REFUSED: exists and is not a folder")
        self.assertEqual(list(self.outside.iterdir()), [])

    def test_request_that_is_a_link_or_folder_is_refused(self):
        (self.requests / "LINKED").symlink_to(self.outside / "target")
        (self.requests / "DIRREQ").mkdir()
        result = dict(mf.process(self.requests, self.root, self.group, self.uid))
        self.assertEqual(result["LINKED"], "REFUSED: the request is not a plain file")
        self.assertEqual(result["DIRREQ"], "REFUSED: the request is not a plain file")
        self.assertFalse((self.root / "LINKED").exists())
        self.assertFalse((self.requests / "LINKED").is_symlink())

    def test_request_folder_replaced_by_a_link_is_not_followed(self):
        victim = self.outside / "victim"
        victim.touch()
        self.requests.rmdir()
        self.requests.symlink_to(self.outside)
        result = mf.process(self.requests, self.root, self.group, self.uid)
        self.assertEqual(len(result), 1)
        self.assertTrue(result[0][1].startswith("REFUSED"))
        self.assertTrue(victim.exists())

    def test_root_not_owned_by_the_owner_refuses_everything(self):
        result = dict(mf.process(self.requests, self.root, self.group, owner_uid=self.uid + 12345)
                      if not (self.requests / "PV_FILES").touch() else {})
        self.assertTrue(result["PV_FILES"].startswith("REFUSED"))
        self.assertEqual(list(self.root.iterdir()), [])

    def test_missing_request_folder_is_nothing_to_do(self):
        self.requests.rmdir()
        self.assertEqual(mf.process(self.requests, self.root, self.group, self.uid), [])


class UnitsTest(unittest.TestCase):
    def test_units_are_installed_by_the_update_tool(self):
        import dwh_update as up
        self.assertIn("dwh-folders.service", up.UNITS)
        self.assertIn("dwh-folders.path", up.UNITS)
        deploy = Path(__file__).resolve().parents[2] / "deploy" / "systemd"
        service = (deploy / "dwh-folders.service").read_text()
        path = (deploy / "dwh-folders.path").read_text()
        self.assertIn("ReadWritePaths=/var/lib/dwh/folder-requests -/srv/dwh/files", service)
        self.assertIn("PrivateNetwork=yes", service)
        self.assertIn("DirectoryNotEmpty=/var/lib/dwh/folder-requests", path)
        api = (deploy / "dwh-api.service").read_text()
        self.assertNotIn("/srv", api.split("ReadWritePaths=")[1].splitlines()[0])


if __name__ == "__main__":
    unittest.main()
