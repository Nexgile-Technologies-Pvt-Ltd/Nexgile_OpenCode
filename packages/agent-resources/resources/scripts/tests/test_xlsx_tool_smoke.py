from __future__ import annotations

import json
import shutil
import tempfile
import unittest
from pathlib import Path

from ._tool_test_harness import build_env, run_python_with, run_tool

OPENPYXL = ["openpyxl>=3.1,<4"]


class XlsxToolSmokeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.env = build_env()
        cls.tmpdir_obj = tempfile.TemporaryDirectory(prefix="xlsx-tool-smoke-")
        cls.tmpdir = Path(cls.tmpdir_obj.name)
        cls.book = cls.tmpdir / "workbook.xlsx"
        bootstrap = run_tool(
            "xlsx-tool",
            "write",
            str(cls.book),
            "--cell",
            "A1",
            "--value",
            "bootstrap",
            env=cls.env,
        )
        if bootstrap.returncode != 0:
            raise RuntimeError(f"Failed to initialize xlsx fixture: {bootstrap.stderr}")

    @classmethod
    def tearDownClass(cls) -> None:
        cls.tmpdir_obj.cleanup()

    def run_tool(self, *args: str):
        return run_tool("xlsx-tool", *args, env=self.env)

    def test_write_read_info_export_and_add_sheet(self) -> None:
        write_a1 = self.run_tool("write", str(self.book), "--cell", "A1", "--value", "name")
        self.assertEqual(write_a1.returncode, 0, msg=write_a1.stderr)

        write_b1 = self.run_tool("write", str(self.book), "--cell", "B1", "--value", "score")
        self.assertEqual(write_b1.returncode, 0, msg=write_b1.stderr)

        write_a2 = self.run_tool("write", str(self.book), "--cell", "A2", "--value", "alice")
        self.assertEqual(write_a2.returncode, 0, msg=write_a2.stderr)

        write_b2 = self.run_tool(
            "write", str(self.book), "--cell", "B2", "--value", "42", "--type", "number"
        )
        self.assertEqual(write_b2.returncode, 0, msg=write_b2.stderr)

        info = self.run_tool("info", str(self.book))
        self.assertEqual(info.returncode, 0, msg=info.stderr)
        meta = json.loads(info.stdout)
        self.assertGreaterEqual(meta["sheet_count"], 1)

        read_json = self.run_tool("read", str(self.book), "--format", "json")
        self.assertEqual(read_json.returncode, 0, msg=read_json.stderr)
        rows = json.loads(read_json.stdout)
        self.assertEqual(rows[0]["name"], "alice")
        self.assertEqual(rows[0]["score"], 42)

        csv_path = self.tmpdir / "workbook.csv"
        exp = self.run_tool("export", str(self.book), "--format", "csv", "-o", str(csv_path))
        self.assertEqual(exp.returncode, 0, msg=exp.stderr)
        self.assertTrue(csv_path.exists())

        add_sheet = self.run_tool("add-sheet", str(self.book), "--name", "Data")
        self.assertEqual(add_sheet.returncode, 0, msg=add_sheet.stderr)

        info2 = self.run_tool("info", str(self.book))
        self.assertEqual(info2.returncode, 0, msg=info2.stderr)
        self.assertIn("Data", info2.stdout)

    def test_invalid_sheet_errors(self) -> None:
        result = self.run_tool("read", str(self.book), "--sheet", "Missing")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("not found", result.stderr)


# Reads a workbook back with openpyxl and prints what the tests assert on as JSON.
INSPECT = r"""
import json, sys
from openpyxl import load_workbook
path = sys.argv[1]
wb = load_workbook(path)
values = load_workbook(path, data_only=True)
out = {"calc_on_load": bool(wb.calculation.fullCalcOnLoad), "names": list(wb.defined_names.keys()), "sheets": {}}
for ws in wb.worksheets:
    cells = {}
    for row in ws.iter_rows():
        for c in row:
            if c.value is None:
                continue
            cells[c.coordinate] = {
                "value": c.value if not hasattr(c.value, "isoformat") else c.value.isoformat(),
                "type": c.data_type,
                "cached": values[ws.title][c.coordinate].value,
                "number_format": c.number_format,
                "bold": bool(c.font.b),
                "font_color": c.font.color.rgb if c.font.color is not None else None,
                "fill": c.fill.fgColor.rgb if c.fill.fill_type == "solid" else None,
                "border_top": c.border.top.style,
                "align": c.alignment.horizontal,
            }
    out["sheets"][ws.title] = {
        "cells": cells,
        "charts": [{"type": type(ch).__name__, "series": len(ch.series), "bar_dir": getattr(ch, "type", None)}
                   for ch in ws._charts],
        "merged": sorted(str(r) for r in ws.merged_cells.ranges),
        "freeze": ws.freeze_panes,
        "widths": {k: v.width for k, v in ws.column_dimensions.items()},
        "conditional": sorted(r.type for cf in ws.conditional_formatting for r in cf.rules),
        "tables": list(ws.tables.keys()),
        "validations": [str(d.sqref) for d in ws.data_validations.dataValidation],
    }
print(json.dumps(out, default=str))
"""

SPEC = {
    "sheets": [
        {
            "name": "Sales",
            "rows": [
                ["Month", "Revenue", "Cost", "Profit", "Margin", "Closed"],
                ["Jan", 1200, 800, "=B2-C2", "=D2/B2", {"value": "2026-01-31", "type": "date"}],
                ["Feb", 1500, 900, "=B3-C3", "=D3/B3", {"value": "2026-02-28", "type": "date"}],
                ["Mar", 1100, 1000, "=B4-C4", "=D4/B4", {"value": "2026-03-31", "type": "date"}],
                ["Total", "=SUM(B2:B4)", "=SUM(C2:C4)", "=SUM(D2:D4)", "=IFERROR(D5/B5,0)", None],
            ],
            "header": True,
            "cells": {
                "H1": "Months",
                "H2": '=TEXTJOIN(",",TRUE,A2:A4)',
                "H3": "=1/0",
                "H4": {"value": "=not a formula", "type": "text"},
            },
            "columns": {"B": {"number_format": "currency"}, "C": {"number_format": "currency"},
                        "D": {"width": 14, "number_format": "currency"}, "E": {"number_format": "percent1"}},
            "formats": [{"range": "A5:F5", "bold": True, "border_top": "thin", "fill": "#F2F2F2"},
                        {"range": "E1:E5", "align": "right"}],
            "merge": ["A7:F7"],
            "conditional_formats": [
                {"range": "D2:D4", "type": "data_bar", "color": "638EC6"},
                {"range": "E2:E4", "type": "cell_is", "operator": "<", "value": 0.2, "fill": "FFC7CE"},
                {"range": "B2:B4", "type": "color_scale"},
            ],
            "validations": [{"range": "G2:G4", "type": "list", "values": ["Open", "Closed"]}],
            "charts": [
                {"type": "column", "data": "B1:C4", "categories": "A2:A4", "anchor": "J2", "title": "Revenue vs cost"},
                {"type": "line", "data": "D1:D4", "categories": "A2:A4", "anchor": "J20"},
                {"type": "pie", "data": "B1:B4", "categories": "A2:A4", "anchor": "S2", "data_labels": "percent"},
                {"type": "scatter", "data": "D1:D4", "x": "B2:B4", "anchor": "S20", "x_title": "Revenue"},
            ],
        },
        {
            "name": "Summary",
            "rows": [["Metric", "Value"], ["Revenue", "=Sales!B5"], ["Tax", "=B2*TaxRate"], ["Rate", 0.18]],
            "tables": [{"range": "A1:B4", "name": "SummaryTable"}],
            "charts": [{"type": "bar", "data": "Sales!B1:B4", "categories": "Sales!A2:A4", "anchor": "D2"}],
        },
    ],
    "names": {"TaxRate": "Summary!$B$4"},
}


def _soffice_available() -> bool:
    return any(shutil.which(name) for name in ("soffice", "libreoffice"))


class XlsxToolFormulaFormatChartTests(unittest.TestCase):
    """Formulas that calculate on open, cell formatting and native charts (CW-13)."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.env = build_env()
        cls.tmpdir_obj = tempfile.TemporaryDirectory(prefix="xlsx-tool-features-")
        cls.tmpdir = Path(cls.tmpdir_obj.name)
        cls.spec_path = cls.tmpdir / "spec.json"
        cls.spec_path.write_text(json.dumps(SPEC), encoding="utf-8")

    @classmethod
    def tearDownClass(cls) -> None:
        cls.tmpdir_obj.cleanup()

    def run_tool(self, *args: str, env: dict[str, str] | None = None):
        return run_tool("xlsx-tool", *args, env=env or self.env)

    def inspect(self, path: Path) -> dict:
        result = run_python_with(OPENPYXL, INSPECT, str(path), env=self.env)
        self.assertEqual(result.returncode, 0, msg=result.stderr)
        return json.loads(result.stdout)

    def build(self, name: str, *extra: str) -> tuple[Path, dict]:
        book = self.tmpdir / name
        result = self.run_tool("build", str(book), "--spec", str(self.spec_path), *extra)
        self.assertEqual(result.returncode, 0, msg=result.stderr)
        return book, json.loads(result.stdout)

    def test_build_writes_formulas_formatting_and_charts(self) -> None:
        book, summary = self.build("built.xlsx", "--recalc", "never")
        self.assertEqual(summary["charts_added"], 5)
        self.assertEqual(summary["formula_cells"], 14)
        self.assertNotIn("recalc", summary)

        wb = self.inspect(book)
        self.assertTrue(wb["calc_on_load"], "workbook must recalculate formulas when it opens")
        self.assertEqual(wb["names"], ["TaxRate"])
        sales = wb["sheets"]["Sales"]
        cells = sales["cells"]

        # Formulas are stored as formulas; modern functions get the _xlfn prefix Excel needs.
        self.assertEqual(cells["D2"]["value"], "=B2-C2")
        self.assertEqual(cells["D2"]["type"], "f")
        self.assertEqual(cells["B5"]["value"], "=SUM(B2:B4)")
        self.assertEqual(cells["H2"]["value"], '=_xlfn.TEXTJOIN(",",TRUE,A2:A4)')
        self.assertEqual(cells["H4"]["value"], "=not a formula")
        self.assertEqual(cells["H4"]["type"], "s")
        self.assertEqual(wb["sheets"]["Summary"]["cells"]["B3"]["value"], "=B2*TaxRate")

        # Formatting
        self.assertTrue(cells["A1"]["bold"])
        self.assertEqual(cells["A1"]["fill"], "FF1F4E78")
        self.assertEqual(cells["A1"]["font_color"], "FFFFFFFF")
        self.assertEqual(cells["B2"]["number_format"], '"$"#,##0.00')
        self.assertEqual(cells["E2"]["number_format"], "0.0%")
        self.assertEqual(cells["E2"]["align"], "right")
        self.assertEqual(cells["F2"]["number_format"], "yyyy-mm-dd")
        self.assertTrue(cells["F2"]["value"].startswith("2026-01-31"))
        self.assertEqual(cells["A5"]["border_top"], "thin")
        self.assertEqual(cells["A5"]["fill"], "FFF2F2F2")
        self.assertEqual(sales["freeze"], "A2")
        self.assertEqual(sales["merged"], ["A7:F7"])
        self.assertEqual(sales["widths"]["D"], 14)
        self.assertGreater(sales["widths"]["A"], 0)
        self.assertEqual(sales["conditional"], ["cellIs", "colorScale", "dataBar"])
        self.assertEqual(sales["validations"], ["G2:G4"])
        self.assertEqual(wb["sheets"]["Summary"]["tables"], ["SummaryTable"])

        # Charts
        charts = sales["charts"]
        self.assertEqual([c["type"] for c in charts], ["BarChart", "LineChart", "PieChart", "ScatterChart"])
        self.assertEqual(charts[0]["series"], 2)
        self.assertEqual(charts[0]["bar_dir"], "col")
        summary_chart = wb["sheets"]["Summary"]["charts"][0]
        self.assertEqual((summary_chart["type"], summary_chart["bar_dir"]), ("BarChart", "bar"))

    @unittest.skipUnless(_soffice_available(), "LibreOffice is not installed")
    def test_recalc_stores_computed_values_and_reports_errors(self) -> None:
        book, summary = self.build("recalculated.xlsx", "--recalc", "always")
        recalc = summary["recalc"]
        self.assertTrue(recalc["recalculated"])
        self.assertEqual(recalc["formula_cells"], 14)
        self.assertEqual([(e["cell"], e["error"]) for e in recalc["errors"]], [("H3", "#DIV/0!")])

        wb = self.inspect(book)
        cells = wb["sheets"]["Sales"]["cells"]
        self.assertEqual(cells["D2"]["cached"], 400)
        self.assertEqual(cells["B5"]["cached"], 3800)
        self.assertAlmostEqual(cells["E5"]["cached"], 1100 / 3800, places=6)
        self.assertEqual(cells["H2"]["cached"], "Jan,Feb,Mar")
        self.assertEqual(cells["H3"]["cached"], "#DIV/0!")
        self.assertAlmostEqual(wb["sheets"]["Summary"]["cells"]["B3"]["cached"], 3800 * 0.18, places=6)
        # Recalc keeps the formulas, styles and charts of the original file.
        self.assertEqual(cells["D2"]["value"], "=B2-C2")
        self.assertEqual(cells["A1"]["fill"], "FF1F4E78")
        self.assertEqual(len(wb["sheets"]["Sales"]["charts"]), 4)
        self.assertTrue(wb["calc_on_load"])

        read = self.run_tool("read", str(book), "--range", "D2:D5", "--format", "csv")
        self.assertEqual(read.returncode, 0, msg=read.stderr)
        self.assertEqual(read.stdout.split(), ["400", "600", "100", "1100"])

        strict = self.run_tool("recalc", str(book), "--strict")
        self.assertEqual(strict.returncode, 2)
        self.assertIn("#DIV/0!", strict.stdout)

    def test_recalc_without_libreoffice_explains_and_keeps_file(self) -> None:
        book, _ = self.build("no-office.xlsx", "--recalc", "never")
        env = dict(self.env)
        env["NEXGILE_SOFFICE"] = str(self.tmpdir / "missing-soffice")
        result = self.run_tool("recalc", str(book), env=env)
        self.assertEqual(result.returncode, 0, msg=result.stderr)
        payload = json.loads(result.stdout)
        self.assertFalse(payload["recalculated"])
        self.assertIn("fullCalcOnLoad", payload["reason"])
        self.assertEqual(self.run_tool("recalc", str(book), "--strict", env=env).returncode, 2)
        always = self.run_tool("build", str(self.tmpdir / "x.xlsx"), "--spec", str(self.spec_path),
                               "--recalc", "always", env=env)
        self.assertNotEqual(always.returncode, 0)

    def test_cli_commands_write_formulas_format_and_chart(self) -> None:
        book = self.tmpdir / "cli.xlsx"
        rows = [["Item", "Qty", "Price", "Amount"], ["Pens", 3, 1.5, "=B2*C2"], ["Paper", 2, 4, "=B3*C3"]]
        steps = [
            ("write-range", str(book), "--sheet", "Orders", "--values", json.dumps(rows)),
            ("write", str(book), "--sheet", "Orders", "--cell", "D4", "--value", "SUM(D2:D3)", "--type", "formula",
             "--number-format", "currency"),
            ("write", str(book), "--sheet", "Orders", "--cell", "A4", "--value", "Total"),
            ("format", str(book), "--sheet", "Orders", "--range", "A1:D1", "--bold", "--fill", "1F4E78",
             "--font-color", "FFFFFF", "--align", "center", "--border", "thin"),
            ("format", str(book), "--sheet", "Orders", "--range", "C2:D3", "--number-format", "currency"),
            ("format", str(book), "--sheet", "Orders", "--range", "A6:D6", "--merge", "--freeze", "A2",
             "--col-width", "A=20"),
            ("conditional-format", str(book), "--sheet", "Orders", "--range", "D2:D3", "--type", "cell_is",
             "--operator", ">", "--value", "5", "--fill", "C6EFCE"),
            ("add-chart", str(book), "--sheet", "Orders", "--type", "pie", "--data", "D1:D3",
             "--categories", "A2:A3", "--anchor", "F2", "--title", "Amount"),
            ("add-chart", str(book), "--sheet", "Orders", "--type", "line", "--data", "B1:C3",
             "--categories", "A2:A3"),
        ]
        for step in steps:
            result = self.run_tool(*step)
            self.assertEqual(result.returncode, 0, msg=f"{step[0]}: {result.stderr}")

        wb = self.inspect(book)
        orders = wb["sheets"]["Orders"]
        cells = orders["cells"]
        self.assertTrue(wb["calc_on_load"])
        self.assertEqual(cells["D2"]["value"], "=B2*C2")
        self.assertEqual(cells["D4"]["value"], "=SUM(D2:D3)")
        self.assertEqual(cells["D4"]["number_format"], '"$"#,##0.00')
        self.assertEqual(cells["B2"]["value"], 3)
        self.assertTrue(cells["A1"]["bold"])
        self.assertEqual(cells["A1"]["fill"], "FF1F4E78")
        self.assertEqual(cells["A1"]["align"], "center")
        self.assertEqual(orders["merged"], ["A6:D6"])
        self.assertEqual(orders["freeze"], "A2")
        self.assertEqual(orders["widths"]["A"], 20)
        self.assertEqual(orders["conditional"], ["cellIs"])
        self.assertEqual([c["type"] for c in orders["charts"]], ["PieChart", "LineChart"])

        formulas = self.run_tool("read", str(book), "--sheet", "Orders", "--formulas", "--range", "D2:D4",
                                 "--format", "csv")
        self.assertEqual(formulas.returncode, 0, msg=formulas.stderr)
        self.assertEqual(formulas.stdout.split(), ["=B2*C2", "=B3*C3", "=SUM(D2:D3)"])

        info = self.run_tool("info", str(book))
        self.assertEqual(info.returncode, 0, msg=info.stderr)
        meta = json.loads(info.stdout)
        sheet = next(s for s in meta["sheets"] if s["name"] == "Orders")
        self.assertTrue(meta["recalculates_on_open"])
        self.assertEqual(sheet["formula_cells"], 3)
        self.assertEqual(sheet["formulas_without_cached_value"], 3)
        self.assertEqual(sheet["charts"], ["PieChart", "LineChart"])

    def test_invalid_specs_fail_with_actionable_errors(self) -> None:
        cases = [
            ({"sheets": [{"name": "A", "rowz": []}]}, "unknown key"),
            ({"sheets": [{"name": "A", "rows": [[1]], "charts": [{"type": "radar", "data": "A1:A1"}]}]},
             "unknown chart type"),
            ({"sheets": [{"name": "A", "rows": [[1]], "formats": [{"range": "A1", "colour": "red"}]}]},
             "unknown style key"),
            ({"sheets": [{"name": "A", "rows": [[1]], "formats": [{"range": "A1", "fill": "red"}]}]},
             "not a hex color"),
            ({"sheets": []}, "non-empty"),
        ]
        for spec, message in cases:
            path = self.tmpdir / "bad.json"
            path.write_text(json.dumps(spec), encoding="utf-8")
            result = self.run_tool("build", str(self.tmpdir / "bad.xlsx"), "--spec", str(path), "--recalc", "never")
            self.assertEqual(result.returncode, 1, msg=spec)
            self.assertIn(message, result.stderr)

    def test_schema_documents_the_spec(self) -> None:
        result = self.run_tool("schema")
        self.assertEqual(result.returncode, 0, msg=result.stderr)
        for text in ("sheets", "conditional_formats", "charts", "number_format", "scatter", "recalculate"):
            self.assertIn(text, result.stdout)


if __name__ == "__main__":
    unittest.main()
