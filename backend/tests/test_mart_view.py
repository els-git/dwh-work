"""I22 step 3: query building and export files of the mart view (pure parts, no database)."""
from __future__ import annotations

import os
import tempfile
import unittest
from datetime import date, datetime, timezone
from decimal import Decimal

os.environ.setdefault("DWH_DB_NAME", "unit-test-not-used")
os.environ.setdefault("DWH_APP_PASSWORD", "unit-test-not-used")

from dwh_api.mart_view import (
    EXPORT_LIMITS, Column, ColumnFilter, MartViewError, Sort, ViewRequest, build_pdf, build_xlsx, excel_value,
    filters_text, json_value, order_clause, select_sql, text_value, too_many_rows, where_clause,
)

COLUMNS = [Column("id", "bigint", "number"), Column("name", "character varying(100)", "text"),
           Column("created_at", "timestamp with time zone", "date"), Column("flag", "boolean", "boolean"),
           Column('od"d', "text", "text")]


class WhereTest(unittest.TestCase):
    def test_operators(self):
        where, params = where_clause(COLUMNS, [
            ColumnFilter(column="id", op="eq", value=" 5 "),
            ColumnFilter(column="name", op="contains", value="a%b_c"),
            ColumnFilter(column="created_at", op="gte", value="2026-01-01"),
            ColumnFilter(column="id", op="lte", value="9"),
            ColumnFilter(column="name", op="empty"),
            ColumnFilter(column="flag", op="not_empty"),
            ColumnFilter(column="name", op="eq", value="Ann"),
        ])
        self.assertEqual(where, ' WHERE "id" = CAST(%s AS bigint) AND "name"::text ILIKE %s'
                                ' AND "created_at" >= CAST(%s AS timestamp with time zone)'
                                ' AND "id" <= CAST(%s AS bigint) AND ("name" IS NULL OR "name"::text = \'\')'
                                ' AND "flag" IS NOT NULL AND "name"::text = %s')
        self.assertEqual(params, ["5", "%a\\%b\\_c%", "2026-01-01", "9", "Ann"])

    def test_no_filters(self):
        self.assertEqual(where_clause(COLUMNS, []), ("", []))

    def test_quoted_identifier(self):
        where, _ = where_clause(COLUMNS, [ColumnFilter(column='od"d', op="empty")])
        self.assertIn('"od""d"', where)

    def test_unknown_column_is_refused(self):
        with self.assertRaises(MartViewError) as ctx:
            where_clause(COLUMNS, [ColumnFilter(column="id; DROP TABLE x", op="empty")])
        self.assertEqual(ctx.exception.code, "MART_FILTER_COLUMN")

    def test_value_required(self):
        with self.assertRaises(MartViewError) as ctx:
            where_clause(COLUMNS, [ColumnFilter(column="name", op="contains", value="  ")])
        self.assertEqual(ctx.exception.code, "MART_FILTER_VALUE")

    def test_range_on_text_refused(self):
        with self.assertRaises(MartViewError) as ctx:
            where_clause(COLUMNS, [ColumnFilter(column="name", op="gte", value="a")])
        self.assertEqual(ctx.exception.code, "MART_FILTER_OPERATOR")


class OrderTest(unittest.TestCase):
    def test_default_first_column(self):
        self.assertEqual(order_clause(COLUMNS, None), ' ORDER BY "id"')

    def test_sort_with_tie_breaker(self):
        self.assertEqual(order_clause(COLUMNS, Sort(column="name", desc=True)),
                         ' ORDER BY "name" DESC NULLS LAST, "id"')
        self.assertEqual(order_clause(COLUMNS, Sort(column="id")), ' ORDER BY "id" ASC NULLS LAST')

    def test_unknown_sort_column(self):
        with self.assertRaises(MartViewError) as ctx:
            order_clause(COLUMNS, Sort(column="nope"))
        self.assertEqual(ctx.exception.code, "MART_SORT_COLUMN")

    def test_select(self):
        count, select, params = select_sql("dm", "cdp_clients", COLUMNS,
                                           ViewRequest(filters=[ColumnFilter(column="id", op="eq", value="1")]))
        self.assertEqual(count, 'SELECT count(*) AS n FROM "dm"."cdp_clients" WHERE "id" = CAST(%s AS bigint)')
        self.assertTrue(select.startswith('SELECT "id", "name", "created_at", "flag", "od""d" FROM "dm"."cdp_clients"'))
        self.assertTrue(select.endswith('ORDER BY "id"'))
        self.assertEqual(params, ["1"])


class LimitTest(unittest.TestCase):
    def test_limits(self):
        self.assertEqual(EXPORT_LIMITS, {"CSV": 1_000_000, "XLSX": 1_000_000, "PDF": 5_000})

    def test_too_many_rows_explains(self):
        exc = too_many_rows("PDF", 44_300, "Клиенты")
        self.assertEqual(exc.status, 409)
        self.assertEqual(exc.code, "MART_EXPORT_TOO_MANY_ROWS")
        self.assertEqual(exc.extra["rows"], 44_300)
        self.assertEqual(exc.extra["limit"], 5_000)
        self.assertEqual(exc.extra["other_formats"], ["CSV", "XLSX"])
        self.assertEqual(too_many_rows("CSV", 2_000_000, "x").extra["other_formats"], [])


class ValueTest(unittest.TestCase):
    def test_values(self):
        moment = datetime(2026, 11, 18, 10, 0, tzinfo=timezone.utc)
        self.assertEqual(json_value(Decimal("1.50")), "1.50")
        self.assertEqual(json_value(date(2026, 1, 2)), "2026-01-02")
        self.assertIsNone(json_value(None))
        self.assertEqual(text_value(None), "")
        self.assertEqual(text_value(True), "true")
        self.assertIsNone(excel_value(moment).tzinfo)
        self.assertEqual(filters_text(ViewRequest(filters=[ColumnFilter(column="id", op="gte", value="3")])), "id ≥ 3")


ROWS = [{"id": i, "name": f"Имя {i}", "created_at": datetime(2026, 1, 1, tzinfo=timezone.utc), "flag": i % 2 == 0,
         'od"d': None} for i in range(30)]


class FileTest(unittest.TestCase):
    def test_xlsx(self):
        from openpyxl import load_workbook
        handle = tempfile.NamedTemporaryFile(suffix=".xlsx", delete=False)
        handle.close()
        try:
            self.assertEqual(build_xlsx(iter(ROWS), COLUMNS, "Клиенты: [тест]", handle.name), 30)
            sheet = load_workbook(handle.name).active
            self.assertEqual([c.value for c in sheet[4]], [c.name for c in COLUMNS])
            self.assertEqual(sheet.max_row, 34)
            self.assertEqual(sheet["B5"].value, "Имя 0")
            self.assertEqual(sheet["A1"].value, "Клиенты: [тест]")
        finally:
            os.unlink(handle.name)

    def test_xlsx_styled(self):
        """I22-05: title, subtitle, Excel table, frozen header, widths and formats by type."""
        from openpyxl import load_workbook
        cols = [Column("id", "bigint", "number"), Column("credit_amount", "numeric(12,2)", "number"),
                Column("day", "date", "date"), Column("dm_loaded_at", "timestamp with time zone", "date"),
                Column("note", "text", "text", "Примечание"), Column("note2", "text", "text", "примечание")]
        rows = [{"id": 54615, "credit_amount": Decimal("3600.00"), "day": date(2026, 12, 1),
                 "dm_loaded_at": datetime(2026, 12, 1, 12, 22, 9, tzinfo=timezone.utc), "note": "x" * 100,
                 "note2": None}]
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "t.xlsx")
            self.assertEqual(build_xlsx(iter(rows), cols, "Tool testing (dm.applications_v2)", path,
                                        "01.12.2026 12:58 · 1 · id = 54615"), 1)
            wb = load_workbook(path)
            ws = wb.active
            self.assertEqual(ws.title, "Tool testing")
            self.assertEqual(ws["A1"].value, "Tool testing (dm.applications_v2)")
            self.assertTrue(ws["A1"].font.b)
            self.assertTrue(ws["A4"].font.b)
            self.assertEqual(ws["A4"].fill.fgColor.rgb, "004472C4")
            self.assertEqual(ws["A2"].value, "01.12.2026 12:58 · 1 · id = 54615")
            self.assertEqual(ws.freeze_panes, "A5")
            self.assertEqual(list(ws.tables), ["mart_data"])
            table = ws.tables["mart_data"]
            self.assertEqual(table.ref, "A4:F5")
            self.assertEqual(table.tableStyleInfo.name, "TableStyleMedium2")
            self.assertEqual([c.name for c in table.tableColumns], [c.value for c in ws[4]])
            self.assertEqual(table.autoFilter.ref, "A4:F5")
            self.assertEqual([c.value for c in ws[4]], ["id", "credit_amount", "day", "dm_loaded_at", "Примечание",
                                                        "примечание (2)"])
            self.assertEqual(ws["A5"].number_format, "0")
            self.assertEqual(ws["B5"].number_format, "#,##0.00")
            self.assertEqual(ws["C5"].number_format, "DD.MM.YYYY")
            self.assertEqual(ws["D5"].number_format, "DD.MM.YYYY HH:MM")
            self.assertIsNone(ws["D5"].value.tzinfo)
            self.assertEqual(ws.column_dimensions["E"].width, 60)
            self.assertGreaterEqual(ws.column_dimensions["D"].width, 18)

    def test_xlsx_empty(self):
        from openpyxl import load_workbook
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "t.xlsx")
            self.assertEqual(build_xlsx(iter([]), COLUMNS, "T", path), 0)
            ws = load_workbook(path).active
            self.assertEqual(ws.tables["mart_data"].ref, "A4:E5")

    def test_pdf_wide_mart(self):
        wide = [Column(f"c{i}", "text", "text") for i in range(25)]
        rows = [{f"c{i}": "значение " * 10 for i in range(25)} for _ in range(50)]
        body = build_pdf(rows, wide, "Клиенты (dm.cdp_clients)", "c1 ∋ x")
        self.assertTrue(body.startswith(b"%PDF"))
        self.assertGreater(len(body), 5000)

    def test_pdf_cells_fit_their_columns(self):
        """Long values are cut to the column width (the cells of the PDF do not wrap)."""
        from unittest import mock
        import reportlab.platypus as platypus
        seen = []
        real = platypus.LongTable

        def spy(data, *args, **kwargs):
            seen.append((data, kwargs["colWidths"]))
            return real(data, *args, **kwargs)

        cols = [Column(f"column_with_a_long_name_{i}", "text", "text") for i in range(10)]
        rows = [{c.name: datetime(2024, 8, 2, 9, 34, 20, 719000, tzinfo=timezone.utc) if i % 2 else "x" * 200
                 for i, c in enumerate(cols)} for _ in range(5)]
        from reportlab.pdfbase.pdfmetrics import stringWidth
        with mock.patch.object(platypus, "LongTable", side_effect=spy):
            build_pdf(rows, cols, "t", "")
        data, widths = seen[0]
        for row in data[1:]:
            for text, width in zip(row, widths):
                self.assertLessEqual(stringWidth(text, "DwhMart", 6.5), width - 6 + 0.01)
        self.assertNotIn(".719", " ".join(data[1]))


if __name__ == "__main__":
    unittest.main()


class TitlesTest(unittest.TestCase):
    """I22-04: titles of the published mart fields on the screen and in XLSX/PDF headers."""

    def test_with_titles_and_label(self):
        from dwh_api.mart_view import with_titles
        cols = with_titles(COLUMNS, {"name": "Имя клиента"})
        self.assertEqual([c.label for c in cols][:2], ["id", "Имя клиента"])
        self.assertIsNone(cols[0].title)
        self.assertEqual(cols[1].name, "name")

    def test_page_answer_has_title(self):
        from dwh_api.mart_view import _page_answer, with_titles
        answer = _page_answer(1, with_titles(COLUMNS[:2], {"id": "Номер"}), 0, [], 1, ViewRequest())
        self.assertEqual(answer["columns"][0], {"name": "id", "title": "Номер", "type": "bigint", "kind": "number"})
        self.assertIsNone(answer["columns"][1]["title"])

    def test_xlsx_header_uses_title(self):
        from openpyxl import load_workbook
        from dwh_api.mart_view import with_titles
        cols = with_titles(COLUMNS[:2], {"name": "Имя клиента"})
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "t.xlsx")
            build_xlsx(iter([{"id": 1, "name": "A"}]), cols, "T", path)
            ws = load_workbook(path).active
            self.assertEqual([c.value for c in ws[4]], ["id", "Имя клиента"])

    def test_field_titles_falls_back_on_error(self):
        import psycopg
        from unittest import mock
        from dwh_api import mart_view
        with mock.patch.object(mart_view, "connect_readonly", side_effect=psycopg.OperationalError("down")):
            self.assertEqual(mart_view.field_titles("cdp_clients"), {})
