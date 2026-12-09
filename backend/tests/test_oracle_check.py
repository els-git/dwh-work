"""Oracle login check tool (tools/server/dwh_oracle_check.py): explanations and rights (no driver needed)."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tools" / "server"))
import dwh_oracle_check as ora  # noqa: E402


class ExplainTest(unittest.TestCase):
    def test_wrapped_cause_is_preferred(self):
        error = RuntimeError("DPY-6005: cannot connect to database (CONNECTION_ID=x).\n"
                             'DPY-6001: Service "NOPE" is not registered with the listener (Similar to ORA-12514)')
        text = ora.explain(error)
        self.assertTrue(text.startswith("DPY-6001"))
        self.assertIn("check --service", text)

    def test_wrong_password(self):
        self.assertIn("wrong login or password", ora.explain(RuntimeError("ORA-01017: invalid credential")))

    def test_unknown_error_kept(self):
        self.assertEqual(ora.explain(RuntimeError("ORA-99999: something")), "ORA-99999: something")

    def test_code_is_matched_as_a_whole(self):
        self.assertNotIn("->", ora.explain(RuntimeError("ORA-012345: other")))


class RightsTest(unittest.TestCase):
    def test_read_only_account(self):
        self.assertEqual(ora.write_privileges(["CREATE SESSION", "SELECT ANY DICTIONARY"]), [])
        self.assertEqual(ora.write_roles(["CONNECT", "SELECT_CATALOG_ROLE"]), [])

    def test_write_privileges_found(self):
        found = ora.write_privileges(["CREATE SESSION", "CREATE TABLE", "UPDATE ANY TABLE", "DROP ANY VIEW"])
        self.assertEqual(found, ["CREATE TABLE", "DROP ANY VIEW", "UPDATE ANY TABLE"])
        self.assertEqual(ora.write_roles(["DBA", "CONNECT", "RESOURCE"]), ["DBA", "RESOURCE"])


class CommandLineTest(unittest.TestCase):
    def test_service_or_sid_required(self):
        with self.assertRaises(SystemExit):
            ora.main(["--host", "127.0.0.1"])
        with self.assertRaises(SystemExit):
            ora.main(["--host", "127.0.0.1", "--service", "A", "--sid", "B"])


if __name__ == "__main__":
    unittest.main()
