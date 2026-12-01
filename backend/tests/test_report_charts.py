"""I27: chart settings, query building and shaping of report charts (pure parts, no database)."""
from __future__ import annotations

import os
import unittest

os.environ.setdefault("DWH_DB_NAME", "unit-test-not-used")
os.environ.setdefault("DWH_APP_PASSWORD", "unit-test-not-used")

from pydantic import ValidationError

from dwh_api.report_charts import (
    MAX_CATEGORIES, MAX_SERIES, OTHER, ChartError, ChartFilter, ChartPanel, ChartSettings, build_query, check_panel,
    column_kind, shape,
)

KINDS = {"month": "date", "channel": "text", "branch": "text", "credit_amount": "number", "id": "number",
         "created_at": "timestamp"}


class SettingsTest(unittest.TestCase):
    def test_valid(self):
        s = ChartSettings.model_validate({"layout": "STACK", "panels": [
            {"type": "BAR", "x": "month", "date_step": "MONTH", "series": "channel", "stacked": True,
             "agg": "SUM", "measure": "credit_amount"},
            {"type": "PIE", "x": "branch", "agg": "SUM", "measure": "credit_amount", "link": True}]})
        self.assertEqual(s.to_json()[1], {"type": "PIE", "x": "branch", "agg": "SUM", "measure": "credit_amount",
                                          "link": True})

    def test_invalid(self):
        bad = [
            {"layout": "GRID", "panels": [{"type": "KPI", "agg": "COUNT"}]},
            {"layout": "ROW", "panels": []},
            {"layout": "ROW", "panels": [{"type": "KPI", "agg": "COUNT"}] * 3},
            {"layout": "ROW", "panels": [{"type": "BAR", "agg": "COUNT"}]},
            {"layout": "ROW", "panels": [{"type": "BAR", "x": "a", "agg": "SUM"}]},
            {"layout": "ROW", "panels": [{"type": "PIE", "x": "a", "series": "b", "agg": "COUNT"}]},
            {"layout": "ROW", "panels": [{"type": "BAR", "x": "a", "agg": "COUNT", "link": True}]},
            {"layout": "ROW", "panels": [{"type": "KPI", "agg": "COUNT"}, {"type": "PIE", "x": "a", "agg": "COUNT", "link": True}]},
            {"layout": "ROW", "panels": [{"type": "BAR", "x": "a\nb", "agg": "COUNT"}]},
            {"layout": "ROW", "panels": [{"type": "BAR", "x": "a", "agg": "COUNT", "sql": "x"}]},
            {"layout": "ROW", "panels": [{"type": "KPI", "x": "a", "agg": "COUNT"}]},
            {"layout": "ROW", "panels": [{"type": "BAR", "x": "a", "series": "a", "agg": "COUNT"}]},
        ]
        for item in bad:
            with self.subTest(item=item), self.assertRaises(ValidationError):
                ChartSettings.model_validate(item)


class FieldsTest(unittest.TestCase):
    def test_kinds(self):
        self.assertEqual([column_kind(c) for c in (20, 1700, 1082, 1184, 25, None)],
                         ["number", "number", "date", "timestamp", "text", "text"])

    def test_check_panel(self):
        check_panel(ChartPanel(type="BAR", x="month", date_step="MONTH", agg="SUM", measure="credit_amount"), KINDS)
        cases = [(ChartPanel(type="BAR", x="nope", agg="COUNT"), "CHART_FIELD_MISSING"),
                 (ChartPanel(type="BAR", x="channel", date_step="MONTH", agg="COUNT"), "CHART_DATE_STEP"),
                 (ChartPanel(type="BAR", x="month", agg="SUM", measure="channel"), "CHART_MEASURE_TYPE")]
        for panel, code in cases:
            with self.subTest(code=code), self.assertRaises(ChartError) as ctx:
                check_panel(panel, KINDS)
            self.assertEqual(ctx.exception.code, code)


class QueryTest(unittest.TestCase):
    def text(self, composed) -> str:
        import psycopg
        # as_string needs a connection for literals; a dummy encoding context is enough for this check.
        return composed.as_string(psycopg.adapt.Transformer())

    def test_bars_by_month_and_channel(self):
        panel = ChartPanel(type="BAR", x="month", date_step="MONTH", series="channel", agg="SUM", measure="credit_amount")
        q = self.text(build_query("SELECT * FROM dm.x", panel, None, None))
        self.assertIn("to_char(date_trunc('month', r.\"month\"), 'YYYY-MM-DD') AS x", q)
        self.assertIn('r."channel"::text AS s', q)
        self.assertIn('sum(r."credit_amount") AS v', q)
        self.assertIn("FROM (\nSELECT * FROM dm.x\n) AS r", q)
        self.assertTrue(q.endswith("GROUP BY 1, 2"))

    def test_linked_filter_is_literal(self):
        first = ChartPanel(type="BAR", x="month", date_step="MONTH", series="channel", agg="SUM", measure="credit_amount")
        second = ChartPanel(type="PIE", x="branch", agg="SUM", measure="credit_amount", link=True)
        q = self.text(build_query("SELECT 1", second, first,
                                  ChartFilter(x="2026-10-01", series="O'nline", has_series=True)))
        self.assertIn("WHERE to_char(date_trunc('month', r.\"month\"), 'YYYY-MM-DD') = '2026-10-01'", q)
        self.assertIn("r.\"channel\"::text = 'O''nline'", q)
        q2 = self.text(build_query("SELECT 1", second, first, ChartFilter(x=None)))
        self.assertIn("IS NULL", q2)
        self.assertNotIn("channel", q2)

    def test_identifiers_are_quoted(self):
        panel = ChartPanel(type="BAR", x='a"; DROP TABLE t; --', agg="COUNT", measure='m")')
        q = self.text(build_query("SELECT 1", panel, None, None))
        self.assertIn('r."a""; DROP TABLE t; --"::text', q)
        self.assertIn('count(r."m"")")', q)

    def test_indicator(self):
        q = self.text(build_query("SELECT 1", ChartPanel(type="KPI", agg="COUNT"), None, None))
        self.assertIn("NULL::text AS x", q)
        self.assertIn("count(*) AS v", q)


class ShapeTest(unittest.TestCase):
    def test_dates_in_order_with_series(self):
        rows = [{"x": "2026-02-01", "s": "Онлайн", "v": 5}, {"x": "2026-01-01", "s": "Онлайн", "v": 3},
                {"x": "2026-01-01", "s": "Отделение", "v": 7}]
        out = shape(ChartPanel(type="BAR", x="month", date_step="MONTH", series="channel", agg="SUM",
                               measure="credit_amount"), KINDS, rows, False)
        self.assertEqual(out["categories"], ["2026-01-01", "2026-02-01"])
        self.assertEqual(out["series"], [{"name": "Онлайн", "values": [3.0, 5.0]},
                                         {"name": "Отделение", "values": [7.0, None]}])

    def test_top_categories_and_other(self):
        rows = [{"x": f"b{i}", "s": None, "v": 100 - i} for i in range(30)]
        out = shape(ChartPanel(type="PIE", x="branch", agg="SUM", measure="credit_amount"), KINDS, rows, False)
        self.assertEqual(len(out["categories"]), MAX_CATEGORIES)
        self.assertEqual(out["categories"][-1], OTHER)
        self.assertEqual(out["others"], 30 - (MAX_CATEGORIES - 1))
        self.assertEqual(sum(out["series"][0]["values"]), float(sum(100 - i for i in range(30))))

    def test_average_is_not_summed(self):
        rows = [{"x": f"b{i}", "s": None, "v": i} for i in range(30)]
        out = shape(ChartPanel(type="BAR", x="branch", agg="AVG", measure="credit_amount"), KINDS, rows, False)
        self.assertEqual(len(out["categories"]), MAX_CATEGORIES)
        self.assertNotIn(OTHER, out["categories"])

    def test_top_series(self):
        rows = [{"x": "a", "s": f"s{i}", "v": 10 + i} for i in range(12)]
        out = shape(ChartPanel(type="BAR", x="branch", series="channel", agg="COUNT"), KINDS, rows, False)
        self.assertEqual(len(out["series"]), MAX_SERIES)
        self.assertEqual(out["series"][-1]["name"], OTHER)

    def test_numbers_sorted_by_value(self):
        rows = [{"x": "10", "s": None, "v": 1}, {"x": "9", "s": None, "v": 5}]
        out = shape(ChartPanel(type="LINE", x="id", agg="COUNT"), KINDS, rows, False)
        self.assertEqual(out["categories"], ["9", "10"])

    def test_indicator(self):
        out = shape(ChartPanel(type="KPI", agg="SUM", measure="credit_amount"), KINDS, [{"x": None, "s": None, "v": 42}], False)
        self.assertEqual(out["value"], 42.0)


if __name__ == "__main__":
    unittest.main()
