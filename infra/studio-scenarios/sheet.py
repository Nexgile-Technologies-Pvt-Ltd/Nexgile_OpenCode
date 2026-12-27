"""Makes the Excel sheet of the Studio scenarios out of docs/test-scenarios/studio/*.json.

    python3 infra/studio-scenarios/sheet.py [target.xlsx]

Needs openpyxl. The counts are formulas, so whoever changes a result in the sheet sees the summary follow.
"""
import json
import re
import sys
from datetime import datetime
from pathlib import Path

from openpyxl import Workbook
from openpyxl.formatting.rule import CellIsRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.table import Table, TableStyleInfo

ROOT = Path(__file__).resolve().parents[2]
FOLDER = ROOT / "docs/test-scenarios/studio"
ISSUES = "https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/"
FONT = "Arial"
INK, SOFT, LINE = "1F2430", "667085", "D9DDE5"
GREEN, RED, GREY, AMBER = "DDF3E4", "FBDCDC", "ECEEF2", "FFF1CC"
CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]")


def text(value):
    """What a cell can hold: no control signs, no half characters, and never a formula out of a test's input."""
    if not isinstance(value, str):
        return value
    clean = CONTROL.sub("\ufffd", value).encode("utf-16", "replace").decode("utf-16", "replace")
    return clean[:32000]


def put(sheet, row, column, value, bold=False, color=INK, size=10, fill=None, wrap=True, form=None, formula=False):
    cell = sheet.cell(row=row, column=column, value=value if formula else text(value))
    if isinstance(value, str) and not formula:
        cell.data_type = "s"
    cell.font = Font(name=FONT, size=size, bold=bold, color=color)
    cell.alignment = Alignment(vertical="top", wrap_text=wrap)
    if fill:
        cell.fill = PatternFill("solid", start_color=fill)
    if form:
        cell.number_format = form
    return cell


def table(sheet, name, headers, rows, widths, forms=None):
    for column, header in enumerate(headers, 1):
        cell = put(sheet, 1, column, header, bold=True, color="FFFFFF", fill="344054")
        cell.alignment = Alignment(vertical="center", wrap_text=True)
        sheet.column_dimensions[get_column_letter(column)].width = widths[column - 1]
    sheet.row_dimensions[1].height = 24
    line = Side(style="thin", color=LINE)
    for number, row in enumerate(rows, 2):
        for column, value in enumerate(row, 1):
            cell = put(sheet, number, column, value, form=(forms or {}).get(column))
            cell.border = Border(bottom=line)
    if rows:
        made = Table(displayName=name, ref=f"A1:{get_column_letter(len(headers))}{len(rows) + 1}")
        made.tableStyleInfo = TableStyleInfo(name="TableStyleMedium2", showRowStripes=False)
        sheet.add_table(made)
    sheet.freeze_panes = "C2"
    sheet.sheet_view.zoomScale = 90
    sheet.page_setup.orientation = "landscape"
    sheet.page_setup.fitToWidth = 1
    sheet.page_setup.fitToHeight = 0
    sheet.sheet_properties.pageSetUpPr.fitToPage = True
    sheet.print_title_rows = "1:1"


def colours(sheet, cells):
    for word, fill in (("pass", GREEN), ("fail", RED), ("not run", GREY), ("fixed", GREEN), ("open", AMBER)):
        sheet.conditional_formatting.add(cells, CellIsRule(operator="equal", formula=[f'"{word}"'], fill=PatternFill("solid", bgColor=fill)))


def load(name, otherwise):
    file = FOLDER / name
    return json.loads(file.read_text("utf8")) if file.exists() else otherwise


def when(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00")).replace(tzinfo=None) if value else None


def ids_of(feature, scenarios):
    """The scenarios of a feature, by their beginnings. Each beginning has to name some, and none may be named twice: the counts are added up."""
    found, seen = {}, set()
    for start in feature["scenarios"]:
        found[start] = sorted(one["id"] for one in scenarios if one["id"].startswith(start))
        if not found[start]:
            sys.exit(f"features.json: no scenario begins with {start} ({feature['feature']})")
        if seen & set(found[start]):
            sys.exit(f"features.json: a scenario counts twice at {start} ({feature['feature']})")
        seen |= set(found[start])
    return found


def named(ids):
    """A long list of ids as a short one: FCT-101 to FCT-304 (23)."""
    for of_start in ids.values():
        if len(of_start) > 3:
            yield f"{of_start[0]} to {of_start[-1]} ({len(of_start)})"
        else:
            yield from of_start


def main():
    target = Path(sys.argv[1]) if len(sys.argv) > 1 else FOLDER / "studio-test-scenarios.xlsx"
    data = load("results.json", {"areas": {}, "scenarios": [], "results": []})
    seen = {result["id"]: result for result in data["results"]}
    areas, scenarios = data["areas"], data["scenarios"]
    suites, defects, features = load("suites.json", []), load("defects.json", []), load("features.json", [])

    book = Workbook()
    summary = book.active
    summary.title = "Summary"
    sheet = book.create_sheet("Scenarios")
    rows = []
    for one in sorted(scenarios, key=lambda s: (list(areas).index(s["area"]), s["id"])):
        result = seen.get(one["id"], {})
        rows.append([
            one["id"], areas[one["area"]], one["kind"], one["priority"], one["title"], one["steps"], one["expected"],
            result.get("status", "not run"), result.get("actual", "Not played yet"),
            result.get("ms", 0) / 1000 if result else None, when(result.get("at")), one.get("issue"),
        ])
    table(sheet, "Scenarios", ["ID", "Area", "Kind", "Priority", "Scenario", "Steps", "Expected", "Result", "What was seen", "Seconds", "Run at (UTC)", "Issue"],
          rows, [11, 20, 15, 9, 38, 52, 52, 10, 52, 10, 17, 9], {10: "0.0", 11: "yyyy-mm-dd hh:mm", 12: '"#"0'})
    for number, row in enumerate(rows, 2):
        if row[11]:
            sheet.cell(row=number, column=12).hyperlink = f"{ISSUES}{row[11]}"
    last = len(rows) + 1
    colours(sheet, f"H2:H{last}")

    found = book.create_sheet("Defects")
    table(found, "Defects", ["Issue", "Severity", "Area", "What was wrong", "What it meant for people", "Found by", "State", "Fix (commit)"],
          [[d["issue"], d["severity"], areas.get(d["area"], d["area"]), d["title"], d["effect"], d["scenario"], d["state"], d.get("commit", "")] for d in defects],
          [9, 10, 22, 52, 60, 18, 10, 16], {1: '"#"0'})
    for number, defect in enumerate(defects, 2):
        found.cell(row=number, column=1).hyperlink = f"{ISSUES}{defect['issue']}"
    colours(found, f"G2:G{max(len(defects), 1) + 1}")

    # Which scenarios stand behind each feature. A scenario can count for several of them.
    covered = book.create_sheet("Features", 1)
    ids, results = (f"Scenarios!${c}$2:${c}${last}" for c in "AH")
    table(covered, "Features", ["Part", "Feature", "Where it is", "Scenarios", "Pass", "Fail", "Not run", "Which ones"],
          [[f["part"], f["feature"], f["where"], None, None, None, None, ", ".join(named(ids_of(f, scenarios)))] for f in features],
          [12, 56, 44, 11, 9, 9, 9, 60], {4: "#,##0", 5: "#,##0", 6: "#,##0", 7: "#,##0"})
    for number, feature in enumerate(features, 2):
        patterns = [f'"{start}*"' for start in feature["scenarios"]]
        for column, word in enumerate([None, "pass", "fail", "not run"], 4):
            also = f',{results},"{word}"' if word else ""
            put(covered, number, column, "=" + "+".join(f"COUNTIFS({ids},{pattern}{also})" for pattern in patterns), form="#,##0", formula=True)

    ran = book.create_sheet("Automated suites")
    table(ran, "Suites", ["Suite", "What it checks", "Command", "Passed", "Failed", "Skipped", "Minutes", "Run at (UTC)", "Notes"],
          [[s["suite"], s["what"], s["command"], s["pass"], s["fail"], s.get("skip", 0), s.get("minutes"), when(s["at"]), s.get("notes", "")] for s in suites],
          [30, 48, 60, 10, 10, 10, 10, 17, 60], {4: "#,##0", 5: "#,##0", 6: "#,##0", 7: "0.0", 8: "yyyy-mm-dd hh:mm"})

    # The summary
    for column, width in enumerate([34, 12, 12, 12, 12, 13, 4, 60], 1):
        summary.column_dimensions[get_column_letter(column)].width = width
    put(summary, 1, 1, "Nexgile Studio: test scenarios and results", bold=True, size=16, wrap=False)
    put(summary, 2, 1, "Each row of “Scenarios” was played by a program against a running Studio. The counts here are formulas over that sheet.", color=SOFT, wrap=False)
    area, kind, priority, status = (f"Scenarios!${c}$2:${c}${last}" for c in "BCDH")
    line = Side(style="thin", color=LINE)

    def block(row, title, names, column):
        for at, header in enumerate([title, "Scenarios", "Pass", "Fail", "Not run", "Pass rate"], 1):
            put(summary, row, at, header, bold=True, color="FFFFFF", fill="344054")
        first = row + 1
        for name in names:
            row += 1
            put(summary, row, 1, name).border = Border(bottom=line)
            for at, formula in enumerate([
                f"=COUNTIFS({column},$A{row})", f'=COUNTIFS({column},$A{row},{status},"pass")', f'=COUNTIFS({column},$A{row},{status},"fail")',
                f'=COUNTIFS({column},$A{row},{status},"not run")', f'=IF(C{row}+D{row}=0,"-",C{row}/(C{row}+D{row}))',
            ], 2):
                put(summary, row, at, formula, form="0.0%" if at == 6 else "#,##0", formula=True).border = Border(bottom=line)
        end = row
        row += 1
        put(summary, row, 1, "Total", bold=True, fill=GREY)
        for at in range(2, 6):
            letter = get_column_letter(at)
            put(summary, row, at, f"=SUM({letter}{first}:{letter}{end})", bold=True, fill=GREY, form="#,##0", formula=True)
        put(summary, row, 6, f'=IF(C{row}+D{row}=0,"-",C{row}/(C{row}+D{row}))', bold=True, fill=GREY, form="0.0%", formula=True)
        return row + 2

    used = [name for name in areas.values() if any(row[1] == name for row in rows)]
    row = block(4, "Area", used, area)
    row = block(row, "Priority", sorted({r[3] for r in rows}), priority)
    row = block(row, "Kind", sorted({r[2] for r in rows}), kind)

    notes = [("How to read it", True), *[(words, False) for words in load("notes.json", [])]]
    for number, (words, bold) in enumerate(notes, 4):
        put(summary, number, 8, words, bold=bold)
    summary.freeze_panes = "A4"
    summary.sheet_view.showGridLines = False
    summary.page_setup.fitToWidth = 1
    summary.page_setup.fitToHeight = 0
    summary.sheet_properties.pageSetUpPr.fitToPage = True

    target.parent.mkdir(parents=True, exist_ok=True)
    book.save(target)
    print(f"{target}: {len(rows)} scenarios, {len(features)} features, {len(defects)} defects, {len(suites)} suites")


main()
