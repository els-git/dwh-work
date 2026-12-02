"""I28: charts of marts -- query building over a mart with the filters of the view (pure parts, no database)."""
from __future__ import annotations

import os
import unittest

os.environ.setdefault("DWH_DB_NAME", "unit-test-not-used")
os.environ.setdefault("DWH_APP_PASSWORD", "unit-test-not-used")

from dwh_api.mart_charts import build_query, chart_kind
from dwh_api.mart_view import Column, ColumnFilter, MartViewError, ViewRequest
from dwh_api.report_charts import MAX_GROUPS, ChartFilter, ChartPanel

COLUMNS = [Column("issue_date", "date", "date"), Column("created_at", "timestamp with time zone", "date"),
           Column("channel", "text", "text"), Column("credit_amount", "numeric(18,2)", "number"),
           Column('od"d', "text", "text"), Column("is_new", "boolean", "boolean")]


class KindTest(unittest.TestCase):
    def test_kinds(self):
        self.assertEqual([chart_kind(c) for c in COLUMNS], ["date", "timestamp", "text", "number", "text", "text"])


class QueryTest(unittest.TestCase):
    def test_bars_by_month_with_view_filters(self):
        view = ViewRequest(filters=[ColumnFilter(column="channel", op="eq", value="Онлайн")])
        panel = ChartPanel(type="BAR", x="issue_date", date_step="MONTH", series="channel", agg="SUM",
                           measure="credit_amount")
        query, params = build_query("dm", "credit_issue", COLUMNS, view, panel, None, None)
        self.assertEqual(query, 'SELECT to_char(date_trunc(%s, "issue_date"), \'YYYY-MM-DD\') AS x, "channel"::text AS s, '
                                'sum("credit_amount") AS v FROM "dm"."credit_issue" WHERE "channel"::text = %s '
                                'GROUP BY 1, 2 LIMIT %s')
        self.assertEqual(params, ["month", "Онлайн", MAX_GROUPS + 1])

    def test_linked_click_values_are_parameters(self):
        first = ChartPanel(type="BAR", x="issue_date", date_step="MONTH", series="channel", agg="COUNT")
        second = ChartPanel(type="PIE", x="channel", agg="COUNT", link=True)
        flt = ChartFilter(x="2026-08-01'; DROP TABLE x; --", series=None, has_series=True)
        query, params = build_query("dm", "t", COLUMNS, ViewRequest(), second, first, flt)
        self.assertNotIn("DROP", query)
        self.assertIn(' WHERE to_char(date_trunc(%s, "issue_date"), \'YYYY-MM-DD\') = %s AND "channel"::text IS NULL', query)
        self.assertEqual(params, ["month", "2026-08-01'; DROP TABLE x; --", MAX_GROUPS + 1])

    def test_click_after_view_filters(self):
        first = ChartPanel(type="BAR", x="channel", agg="COUNT")
        second = ChartPanel(type="DONUT", x="issue_date", date_step="YEAR", agg="SUM", measure="credit_amount", link=True)
        view = ViewRequest(filters=[ColumnFilter(column="credit_amount", op="gte", value="100")])
        query, params = build_query("dm", "t", COLUMNS, view, second, first, ChartFilter(x="Онлайн"))
        self.assertIn('WHERE "credit_amount" >= CAST(%s AS numeric(18,2)) AND "channel"::text = %s GROUP BY', query)
        self.assertEqual(params, ["year", "100", "Онлайн", MAX_GROUPS + 1])

    def test_identifiers_are_quoted(self):
        panel = ChartPanel(type="BAR", x='od"d', agg="COUNT", measure='od"d')
        query, _ = build_query("dm", "t", COLUMNS, ViewRequest(), panel, None, None)
        self.assertIn('"od""d"::text AS x', query)
        self.assertIn('count("od""d") AS v', query)

    def test_indicator(self):
        query, params = build_query("dm", "t", COLUMNS, ViewRequest(), ChartPanel(type="KPI", agg="COUNT"), None, None)
        self.assertTrue(query.startswith("SELECT NULL::text AS x, NULL::text AS s, count(*) AS v FROM"))
        self.assertEqual(params, [MAX_GROUPS + 1])

    def test_unknown_filter_column_refused(self):
        view = ViewRequest(filters=[ColumnFilter(column="nope", op="eq", value="1")])
        with self.assertRaises(MartViewError):
            build_query("dm", "t", COLUMNS, view, ChartPanel(type="KPI", agg="COUNT"), None, None)


if __name__ == "__main__":
    unittest.main()
