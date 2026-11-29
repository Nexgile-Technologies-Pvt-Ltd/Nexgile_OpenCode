# /// script
# requires-python = ">=3.12"
# dependencies = ["openpyxl>=3.1,<4", "click>=8.3,<9"]
# ///
"""Excel (.xlsx) operations tool.

Commands: read, write, write-range, info, add-sheet, export, build, format,
conditional-format, add-chart, recalc, schema.

Workbooks written by this tool contain real Excel formulas and are flagged to
recalculate when opened (fullCalcOnLoad). `recalc` (and `build`, when
LibreOffice is installed) also stores the computed values in the file, so
viewers that do not calculate show results too.

Usage:
    uv run xlsx_tool.py COMMAND [OPTIONS]
"""

import csv
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from copy import copy
from datetime import date, datetime
from html import unescape
from pathlib import Path
from xml.etree import ElementTree

import click
from openpyxl import Workbook, load_workbook
from openpyxl.chart import (
    AreaChart,
    BarChart,
    DoughnutChart,
    LineChart,
    PieChart,
    Reference,
    ScatterChart,
    Series,
)
from openpyxl.chart.label import DataLabelList
from openpyxl.chart.marker import DataPoint, Marker
from openpyxl.chart.shapes import GraphicalProperties
from openpyxl.formatting.rule import (
    CellIsRule,
    ColorScaleRule,
    DataBarRule,
    FormulaRule,
    IconSetRule,
)
from openpyxl.styles import Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.utils.cell import column_index_from_string, coordinate_from_string, range_boundaries
from openpyxl.workbook.defined_name import DefinedName
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.worksheet.table import Table, TableStyleInfo


def _json_serial(obj: object) -> str:
    """JSON serializer that uses ISO 8601 for dates/datetimes."""
    if hasattr(obj, "isoformat"):
        return obj.isoformat()
    return str(obj)


def write_output(text: str, output_path: str | None) -> None:
    """Write text to file or stdout."""
    if output_path:
        Path(output_path).write_text(text, encoding="utf-8")
        click.echo(f"Output written to {output_path}", err=True)
    else:
        click.echo(text)


class SpecError(ValueError):
    """An invalid workbook spec or option; the message tells the caller what to fix."""


# ---------------------------------------------------------------------------
# Values and formulas
# ---------------------------------------------------------------------------

# Functions added to Excel after 2007 must be stored with the "_xlfn." prefix,
# otherwise Excel shows #NAME? when it opens the file.
_XLFN_FUNCTIONS = {
    "AGGREGATE", "ARABIC", "BASE", "BITAND", "BITLSHIFT", "BITOR", "BITRSHIFT", "BITXOR",
    "CEILING.MATH", "CEILING.PRECISE", "CHISQ.DIST", "CHISQ.INV", "CHISQ.TEST", "CONCAT",
    "CONFIDENCE.NORM", "CONFIDENCE.T", "COVARIANCE.P", "COVARIANCE.S", "DAYS", "DECIMAL",
    "EXPON.DIST", "F.DIST", "F.INV", "FLOOR.MATH", "FLOOR.PRECISE", "FORECAST.LINEAR",
    "FORMULATEXT", "GAMMA", "IFNA", "IFS", "ISFORMULA", "ISOWEEKNUM", "LET", "LOGNORM.DIST",
    "MAXIFS", "MINIFS", "MODE.MULT", "MODE.SNGL", "NETWORKDAYS.INTL", "NORM.DIST", "NORM.INV",
    "NORM.S.DIST", "NORM.S.INV", "NUMBERVALUE", "PERCENTILE.EXC", "PERCENTILE.INC",
    "PERCENTRANK.EXC", "PERCENTRANK.INC", "POISSON.DIST", "QUARTILE.EXC", "QUARTILE.INC",
    "RANK.AVG", "RANK.EQ", "SHEET", "SHEETS", "STDEV.P", "STDEV.S", "SWITCH", "T.DIST",
    "T.INV", "T.TEST", "TEXTJOIN", "UNICHAR", "UNICODE", "VAR.P", "VAR.S", "WEIBULL.DIST",
    "WORKDAY.INTL", "XLOOKUP", "XMATCH", "XOR",
}
_FUNC_CALL = re.compile(r"(?<![\w.])([A-Za-z][A-Za-z0-9.]*)\s*\(")


def prepare_formula(text: str) -> str:
    """Return a storable formula: leading '=', modern functions prefixed with _xlfn."""
    formula = text.strip()
    if not formula.startswith("="):
        formula = "=" + formula
    # Only rewrite outside string literals ("..." with "" escapes).
    parts = re.split(r'("(?:[^"]|"")*")', formula)
    for i in range(0, len(parts), 2):
        parts[i] = _FUNC_CALL.sub(
            lambda m: ("_xlfn." + m.group(1).upper() + "(")
            if m.group(1).upper() in _XLFN_FUNCTIONS else m.group(0),
            parts[i],
        )
    return "".join(parts)


def _parse_date(text: str) -> datetime | date:
    try:
        parsed = datetime.fromisoformat(text.strip())
    except ValueError as e:
        raise SpecError(f"'{text}' is not an ISO date (expected e.g. 2026-01-31 or 2026-01-31T09:30)") from e
    if "T" not in text and " " not in text.strip():
        return parsed.date()
    return parsed


def coerce_value(value: object, val_type: str | None = None) -> tuple[object, str | None]:
    """Convert a spec/CLI value to what openpyxl stores. Returns (value, default number format).

    Strings beginning with '=' are formulas unless the type is 'text'.
    """
    if val_type in (None, "auto"):
        if isinstance(value, str) and value.startswith("=") and len(value) > 1:
            return prepare_formula(value), None
        return value, None
    if val_type == "formula":
        if not isinstance(value, str) or not value.strip():
            raise SpecError(f"formula must be a non-empty string, got {value!r}")
        return prepare_formula(value), None
    if val_type in ("string", "text"):
        return ("" if value is None else str(value)), None
    if val_type == "number":
        if isinstance(value, bool):
            raise SpecError(f"'{value}' is not a valid number")
        if isinstance(value, (int, float)):
            return value, None
        try:
            return int(str(value)), None
        except ValueError:
            try:
                return float(str(value)), None
            except ValueError as e:
                raise SpecError(f"'{value}' is not a valid number") from e
    if val_type == "bool":
        if isinstance(value, bool):
            return value, None
        return str(value).lower() in ("true", "1", "yes"), None
    if val_type == "date":
        if isinstance(value, (date, datetime)):
            parsed = value
        else:
            parsed = _parse_date(str(value))
        return parsed, ("yyyy-mm-dd hh:mm" if isinstance(parsed, datetime) else "yyyy-mm-dd")
    raise SpecError(f"unknown value type '{val_type}' (use auto, string, text, number, bool, date or formula)")


def set_cell(ws, coord: str, value: object, val_type: str | None = None, style: dict | None = None) -> None:
    """Write one value (with optional type and style) to a cell."""
    cell = ws[coord]
    stored, default_format = coerce_value(value, val_type)
    cell.value = stored
    if val_type == "text" and isinstance(stored, str):
        cell.data_type = "s"  # keep a leading '=' as literal text
    if default_format and not (style and "number_format" in style):
        cell.number_format = default_format
    if style:
        apply_style(cell, style)


def _write_spec_cell(ws, coord: str, raw: object) -> None:
    """A spec cell is a plain value or {"value": ..., "type": ..., <style keys>}."""
    if isinstance(raw, dict):
        extra = {k: v for k, v in raw.items() if k not in ("value", "type")}
        set_cell(ws, coord, raw.get("value"), raw.get("type"), extra or None)
    elif raw is not None:
        set_cell(ws, coord, raw)


# ---------------------------------------------------------------------------
# Styles
# ---------------------------------------------------------------------------

NUMBER_FORMAT_PRESETS = {
    "integer": "#,##0",
    "thousands": "#,##0",
    "decimal": "#,##0.00",
    "currency": '"$"#,##0.00',
    "currency0": '"$"#,##0',
    "eur": '#,##0.00 "€"',
    "inr": '"₹"#,##0.00',
    "accounting": '_("$"* #,##0.00_);_("$"* (#,##0.00);_("$"* "-"??_);_(@_)',
    "percent": "0%",
    "percent1": "0.0%",
    "percent2": "0.00%",
    "date": "yyyy-mm-dd",
    "datetime": "yyyy-mm-dd hh:mm",
    "time": "hh:mm",
    "month": "mmm yyyy",
    "text": "@",
    "scientific": "0.00E+00",
}

_BORDER_STYLES = {"thin", "medium", "thick", "dashed", "dotted", "double", "hair", "none"}
STYLE_KEYS = {
    "bold", "italic", "underline", "strike", "font_size", "font_name", "font_color", "fill",
    "number_format", "align", "valign", "wrap", "indent", "rotation", "border", "border_color",
    "border_top", "border_bottom", "border_left", "border_right",
}


def _color(value: object) -> str:
    text = str(value).strip().lstrip("#")
    if not re.fullmatch(r"[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?", text):
        raise SpecError(f"'{value}' is not a hex color (expected e.g. '1F4E78' or '#1F4E78')")
    return ("FF" + text if len(text) == 6 else text).upper()


def _side(style: str, color: str | None) -> Side:
    if style not in _BORDER_STYLES:
        raise SpecError(f"unknown border style '{style}' (use {', '.join(sorted(_BORDER_STYLES))})")
    if style == "none":
        return Side()
    return Side(style=style, color=_color(color) if color else "FF000000")


def check_style_keys(style: dict, where: str) -> None:
    unknown = set(style) - STYLE_KEYS
    if unknown:
        raise SpecError(f"{where}: unknown style key(s) {sorted(unknown)}; allowed: {sorted(STYLE_KEYS)}")


def apply_style(cell, style: dict) -> None:
    """Apply style keys (see STYLE_KEYS) to one cell, keeping what the keys do not touch."""
    check_style_keys(style, f"cell {cell.coordinate}")
    font_changes: dict[str, object] = {}
    if "bold" in style:
        font_changes["bold"] = bool(style["bold"])
    if "italic" in style:
        font_changes["italic"] = bool(style["italic"])
    if "underline" in style:
        u = style["underline"]
        font_changes["underline"] = ("single" if u is True else (u or None))
    if "strike" in style:
        font_changes["strike"] = bool(style["strike"])
    if "font_size" in style:
        font_changes["size"] = float(style["font_size"])
    if "font_name" in style:
        font_changes["name"] = str(style["font_name"])
    if "font_color" in style:
        font_changes["color"] = _color(style["font_color"])
    if font_changes:
        font = copy(cell.font)
        for key, val in font_changes.items():
            setattr(font, key, val)
        cell.font = font

    if "fill" in style:
        if style["fill"] in (None, "", "none"):
            cell.fill = PatternFill(fill_type=None)
        else:
            c = _color(style["fill"])
            cell.fill = PatternFill(fill_type="solid", start_color=c, end_color=c)

    if "number_format" in style:
        fmt = str(style["number_format"])
        cell.number_format = NUMBER_FORMAT_PRESETS.get(fmt, fmt)

    align_changes: dict[str, object] = {}
    if "align" in style:
        align_changes["horizontal"] = style["align"]
    if "valign" in style:
        align_changes["vertical"] = style["valign"]
    if "wrap" in style:
        align_changes["wrap_text"] = bool(style["wrap"])
    if "indent" in style:
        align_changes["indent"] = int(style["indent"])
    if "rotation" in style:
        align_changes["text_rotation"] = int(style["rotation"])
    if align_changes:
        alignment = copy(cell.alignment)
        try:
            for key, val in align_changes.items():
                setattr(alignment, key, val)
        except ValueError as e:
            raise SpecError(f"cell {cell.coordinate}: bad alignment value ({e})") from e
        cell.alignment = alignment

    border_color = style.get("border_color")
    sides: dict[str, Side] = {}
    if "border" in style:
        s = _side(str(style["border"]), border_color)
        sides = {"left": s, "right": s, "top": s, "bottom": s}
    for side in ("top", "bottom", "left", "right"):
        key = f"border_{side}"
        if key in style:
            sides[side] = _side(str(style[key]), border_color)
    if sides:
        border = copy(cell.border)
        for side, val in sides.items():
            setattr(border, side, val)
        cell.border = border


def iter_range(ws, ref: str):
    """Yield every cell of a range like 'A1:D10', 'B:B', '3:3' or 'C5'."""
    min_col, min_row, max_col, max_row = range_boundaries(ref.replace("$", ""))
    min_col = min_col or 1
    min_row = min_row or 1
    max_col = max_col or max(ws.max_column, min_col)
    max_row = max_row or max(ws.max_row, min_row)
    for row in ws.iter_rows(min_row=min_row, max_row=max_row, min_col=min_col, max_col=max_col):
        yield from row


def format_range(ws, ref: str, style: dict) -> None:
    check_style_keys(style, f"range {ref}")
    for cell in iter_range(ws, ref):
        apply_style(cell, style)


def set_column(ws, col: str, spec: object) -> None:
    """Column spec: a width number, or {"width": n, "hidden": bool, <style keys>}."""
    letter = col.upper()
    column_index_from_string(letter)  # validates the letter
    if isinstance(spec, (int, float)):
        spec = {"width": spec}
    if not isinstance(spec, dict):
        raise SpecError(f"column {col}: expected a width or an object")
    dim = ws.column_dimensions[letter]
    if "width" in spec:
        dim.width = float(spec["width"])
    if spec.get("hidden"):
        dim.hidden = True
    style = {k: v for k, v in spec.items() if k not in ("width", "hidden")}
    if style:
        format_range(ws, f"{letter}1:{letter}{max(ws.max_row, 1)}", style)


def autofit_columns(ws, skip: set[str] | frozenset[str] = frozenset()) -> None:
    """Approximate Excel's autofit from the longest value in each column (columns in skip keep their width)."""
    widths: dict[str, float] = {}
    for row in ws.iter_rows():
        for cell in row:
            if cell.value is None or type(cell).__name__ == "MergedCell":
                continue
            value = cell.value
            if isinstance(value, str) and value.startswith("="):
                length = 12
            elif isinstance(value, float):
                length = min(len(f"{value:,.2f}"), 18)
            elif isinstance(value, (datetime, date)):
                length = 16 if isinstance(value, datetime) else 11
            else:
                length = max(len(line) for line in str(value).split("\n"))
            if cell.font is not None and cell.font.b:
                length *= 1.1
            size = (cell.font.sz or 11) if cell.font is not None else 11
            length *= size / 11
            letter = cell.column_letter
            widths[letter] = max(widths.get(letter, 0), length)
    for letter, length in widths.items():
        if letter in skip:
            continue
        ws.column_dimensions[letter].width = round(min(max(length + 2, 8), 60), 1)


# ---------------------------------------------------------------------------
# Conditional formatting, validation, tables
# ---------------------------------------------------------------------------

_OPERATORS = {
    ">": "greaterThan", ">=": "greaterThanOrEqual", "<": "lessThan", "<=": "lessThanOrEqual",
    "=": "equal", "==": "equal", "!=": "notEqual", "<>": "notEqual",
    "between": "between", "not_between": "notBetween",
}
_ICON_SETS = {"3Arrows", "3ArrowsGray", "3Flags", "3TrafficLights1", "3TrafficLights2", "3Signs", "3Symbols",
              "3Symbols2", "4Arrows", "4ArrowsGray", "4RedToBlack", "4Rating", "4TrafficLights", "5Arrows",
              "5ArrowsGray", "5Rating", "5Quarters"}
_OPERATOR_NAMES = {"greaterThan", "greaterThanOrEqual", "lessThan", "lessThanOrEqual", "equal",
                   "notEqual", "between", "notBetween"}


def _dxf_style(spec: dict) -> dict:
    kwargs: dict[str, object] = {}
    if spec.get("fill"):
        c = _color(spec["fill"])
        kwargs["fill"] = PatternFill(fill_type="solid", start_color=c, end_color=c, bgColor=c)
    font_kwargs: dict[str, object] = {}
    if spec.get("font_color"):
        font_kwargs["color"] = _color(spec["font_color"])
    if spec.get("bold"):
        font_kwargs["bold"] = True
    if spec.get("italic"):
        font_kwargs["italic"] = True
    if font_kwargs:
        kwargs["font"] = Font(**font_kwargs)
    if not kwargs:
        kwargs["fill"] = PatternFill(fill_type="solid", start_color="FFFFC7CE", end_color="FFFFC7CE",
                                     bgColor="FFFFC7CE")
        kwargs["font"] = Font(color="FF9C0006")
    return kwargs


def _formula_arg(value: object) -> str:
    if isinstance(value, str):
        text = value[1:] if value.startswith("=") else value
        try:
            float(text)
            return text
        except ValueError:
            # A cell reference or expression stays as is; plain words become text literals.
            if re.fullmatch(r"\$?[A-Za-z]{1,3}\$?\d+", text) or any(ch in text for ch in "()+-*/!&"):
                return prepare_formula(text)[1:]
            return '"' + text.replace('"', '""') + '"'
    return str(value)


def add_conditional_format(ws, spec: dict) -> None:
    """Conditional format types: color_scale, data_bar, cell_is, formula, icon_set."""
    ref = spec.get("range")
    kind = spec.get("type")
    if not ref or not kind:
        raise SpecError("conditional format needs 'range' and 'type'")
    if kind == "color_scale":
        start = _color(spec.get("start_color", "F8696B"))
        end = _color(spec.get("end_color", "63BE7B"))
        if spec.get("mid_color"):
            rule = ColorScaleRule(start_type="min", start_color=start,
                                  mid_type="percentile", mid_value=50, mid_color=_color(spec["mid_color"]),
                                  end_type="max", end_color=end)
        else:
            rule = ColorScaleRule(start_type="min", start_color=start, end_type="max", end_color=end)
    elif kind == "data_bar":
        rule = DataBarRule(start_type="min", end_type="max", color=_color(spec.get("color", "638EC6")),
                           showValue=spec.get("show_value", True))
    elif kind == "cell_is":
        op = str(spec.get("operator", ">"))
        op = _OPERATORS.get(op, op)
        if op not in _OPERATOR_NAMES:
            raise SpecError(f"unknown operator '{spec.get('operator')}' (use >, >=, <, <=, =, !=, between, not_between)")
        values = spec.get("values", spec.get("value"))
        if values is None:
            raise SpecError("cell_is rule needs 'value' (or 'values' for between)")
        if not isinstance(values, list):
            values = [values]
        rule = CellIsRule(operator=op, formula=[_formula_arg(v) for v in values], **_dxf_style(spec))
    elif kind == "formula":
        formula = spec.get("formula")
        if not formula:
            raise SpecError("formula rule needs 'formula', e.g. \"$D2>100\"")
        rule = FormulaRule(formula=[prepare_formula(str(formula))[1:]], **_dxf_style(spec))
    elif kind == "icon_set":
        icons = str(spec.get("icons", "3TrafficLights1"))
        if icons not in _ICON_SETS:
            raise SpecError(f"unknown icon set '{icons}' (use {', '.join(sorted(_ICON_SETS))})")
        count = int(icons[0])
        rule = IconSetRule(icons, "percent", [round(100 * i / count) for i in range(count)])
    else:
        raise SpecError(f"unknown conditional format type '{kind}' (use color_scale, data_bar, cell_is, formula, icon_set)")
    ws.conditional_formatting.add(ref.replace("$", ""), rule)


def add_validation(ws, spec: dict) -> None:
    """Data validation: {"range", "type": list|whole|decimal|date, "values"|"min"/"max"}."""
    ref = spec.get("range")
    kind = spec.get("type", "list")
    if not ref:
        raise SpecError("validation needs 'range'")
    if kind == "list":
        values = spec.get("values")
        if isinstance(values, list):
            formula = '"' + ",".join(str(v) for v in values) + '"'
        elif isinstance(values, str):
            formula = values.lstrip("=")  # a range such as Lists!$A$1:$A$5
        else:
            raise SpecError("list validation needs 'values' (a list or a range)")
        dv = DataValidation(type="list", formula1=formula, allow_blank=True)
    elif kind in ("whole", "decimal", "date"):
        dv = DataValidation(type=kind, operator="between",
                            formula1=str(spec.get("min", 0)), formula2=str(spec.get("max", 10**9)))
    else:
        raise SpecError(f"unknown validation type '{kind}' (use list, whole, decimal, date)")
    if spec.get("prompt"):
        dv.prompt = str(spec["prompt"])
        dv.showInputMessage = True
    dv.showErrorMessage = True
    ws.add_data_validation(dv)
    dv.add(ref.replace("$", ""))


def add_table(ws, spec: dict, index: int) -> None:
    ref = spec.get("range")
    if not ref:
        raise SpecError("table needs 'range' (including the header row)")
    name = re.sub(r"[^A-Za-z0-9_]", "_", str(spec.get("name") or f"Table{index}"))
    if not re.match(r"[A-Za-z_]", name):
        name = "T_" + name
    table = Table(displayName=name, ref=ref.replace("$", ""))
    table.tableStyleInfo = TableStyleInfo(name=spec.get("style", "TableStyleMedium2"),
                                          showRowStripes=spec.get("striped", True), showColumnStripes=False)
    ws.add_table(table)


# ---------------------------------------------------------------------------
# Charts
# ---------------------------------------------------------------------------

CHART_TYPES = ("column", "bar", "line", "pie", "doughnut", "scatter", "area")
CHART_KEYS = {"type", "data", "categories", "x", "anchor", "title", "x_title", "y_title", "width", "height",
              "stacked", "percent_stacked", "legend", "data_labels", "colors", "style", "titles_from_data",
              "smooth", "lines", "markers", "y_min", "y_max", "y_number_format"}


def _split_ref(wb, default_ws, ref: str):
    """'Sheet 1'!A1:B5 / Sheet1!A1:B5 / A1:B5 -> (worksheet, bounds)."""
    text = ref.strip()
    ws = default_ws
    if "!" in text:
        sheet_part, text = text.rsplit("!", 1)
        sheet_name = sheet_part.strip()
        if sheet_name.startswith("'") and sheet_name.endswith("'"):
            sheet_name = sheet_name[1:-1].replace("''", "'")
        if sheet_name not in wb.sheetnames:
            raise SpecError(f"chart reference '{ref}': sheet '{sheet_name}' not found")
        ws = wb[sheet_name]
    try:
        min_col, min_row, max_col, max_row = range_boundaries(text.replace("$", ""))
    except ValueError as e:
        raise SpecError(f"bad range '{ref}'") from e
    if None in (min_col, min_row, max_col, max_row):
        raise SpecError(f"chart range '{ref}' must have explicit rows and columns, e.g. B1:C13")
    return ws, (min_col, min_row, max_col, max_row)


# Office default series colors, used where a series needs an explicit color (scatter markers).
_DEFAULT_PALETTE = ["4472C4", "ED7D31", "A5A5A5", "FFC000", "5B9BD5", "70AD47"]


def _style_series(series, color: str | None, kind: str, spec: dict, index: int = 0) -> None:
    hex6 = _color(color)[2:] if color else None
    if kind == "scatter" and not hex6:
        hex6 = _DEFAULT_PALETTE[index % len(_DEFAULT_PALETTE)]
    gp = series.graphicalProperties
    if kind in ("line", "scatter"):
        if spec.get("markers", kind == "scatter"):
            series.marker = Marker(symbol="circle", size=7)
            if hex6:
                series.marker.graphicalProperties = GraphicalProperties(solidFill=hex6)
                series.marker.graphicalProperties.line.solidFill = hex6
        else:
            series.marker = Marker(symbol="none")
        if kind == "line" or spec.get("lines"):
            gp.line.width = 28575  # 2.25pt
            if hex6:
                gp.line.solidFill = hex6
            series.smooth = bool(spec.get("smooth"))
        else:
            gp.line.noFill = True
    elif hex6:
        gp.solidFill = hex6
        gp.line.solidFill = hex6


def build_chart(wb, ws, spec: dict, index: int = 0):
    """Create an openpyxl chart from a chart spec and anchor it on ws."""
    unknown = set(spec) - CHART_KEYS
    if unknown:
        raise SpecError(f"chart: unknown key(s) {sorted(unknown)}; allowed: {sorted(CHART_KEYS)}")
    kind = spec.get("type", "column")
    if kind not in CHART_TYPES:
        raise SpecError(f"unknown chart type '{kind}' (use {', '.join(CHART_TYPES)})")
    if not spec.get("data"):
        raise SpecError("chart needs 'data', a range whose first row holds the series names, e.g. B1:C13")
    titles = spec.get("titles_from_data", True)
    data_ws, (dc1, dr1, dc2, dr2) = _split_ref(wb, ws, spec["data"])
    colors = spec.get("colors") or []

    if kind in ("column", "bar"):
        chart = BarChart()
        chart.type = "col" if kind == "column" else "bar"
    elif kind == "line":
        chart = LineChart()
    elif kind == "area":
        chart = AreaChart()
    elif kind == "pie":
        chart = PieChart()
    elif kind == "doughnut":
        chart = DoughnutChart()
    else:
        chart = ScatterChart()
        chart.style = 13

    if kind == "scatter":
        if not spec.get("x"):
            raise SpecError("scatter chart needs 'x', the range of x values without header, e.g. A2:A13")
        x_ws, (xc1, xr1, xc2, xr2) = _split_ref(wb, ws, spec["x"])
        xref = Reference(x_ws, min_col=xc1, min_row=xr1, max_col=xc2, max_row=xr2)
        for i, col in enumerate(range(dc1, dc2 + 1)):
            values = Reference(data_ws, min_col=col, min_row=dr1, max_row=dr2)
            series = Series(values, xref, title_from_data=titles)
            chart.series.append(series)
            _style_series(series, colors[i] if i < len(colors) else None, kind, spec, i)
    else:
        data = Reference(data_ws, min_col=dc1, min_row=dr1, max_col=dc2, max_row=dr2)
        chart.add_data(data, titles_from_data=titles)
        if spec.get("categories"):
            cat_ws, (cc1, cr1, cc2, cr2) = _split_ref(wb, ws, spec["categories"])
            chart.set_categories(Reference(cat_ws, min_col=cc1, min_row=cr1, max_col=cc2, max_row=cr2))
        if kind in ("pie", "doughnut"):
            if chart.series and colors:
                for i, color in enumerate(colors):
                    chart.series[0].dPt.append(
                        DataPoint(idx=i, spPr=GraphicalProperties(solidFill=_color(color)[2:])))
        else:
            for i, series in enumerate(chart.series):
                _style_series(series, colors[i] if i < len(colors) else None, kind, spec, i)

    if spec.get("stacked") or spec.get("percent_stacked"):
        if kind not in ("column", "bar", "area", "line"):
            raise SpecError("'stacked' applies to column, bar, area and line charts")
        chart.grouping = "percentStacked" if spec.get("percent_stacked") else "stacked"
        if kind in ("column", "bar"):
            chart.overlap = 100

    if spec.get("title"):
        chart.title = str(spec["title"])
    if spec.get("style"):
        chart.style = int(spec["style"])
    if kind not in ("pie", "doughnut"):
        # openpyxl 3.1 omits these, which makes Excel hide both axes.
        chart.x_axis.delete = False
        chart.y_axis.delete = False
        if spec.get("x_title"):
            chart.x_axis.title = str(spec["x_title"])
        if spec.get("y_title"):
            chart.y_axis.title = str(spec["y_title"])
        if spec.get("y_min") is not None:
            chart.y_axis.scaling.min = float(spec["y_min"])
        if spec.get("y_max") is not None:
            chart.y_axis.scaling.max = float(spec["y_max"])
        if spec.get("y_number_format"):
            fmt = str(spec["y_number_format"])
            chart.y_axis.number_format = NUMBER_FORMAT_PRESETS.get(fmt, fmt)
    legend = spec.get("legend", "r" if (kind in ("pie", "doughnut") or len(chart.series) > 1) else "none")
    if legend in ("none", None, False):
        chart.legend = None
    else:
        positions = {"right": "r", "left": "l", "top": "t", "bottom": "b"}
        chart.legend.position = positions.get(legend, legend)
    labels = spec.get("data_labels")
    if labels:
        percent = labels == "percent" or (labels is True and kind in ("pie", "doughnut"))
        chart.dataLabels = DataLabelList(showPercent=percent, showVal=not percent, showCatName=False,
                                         showSerName=False, showLegendKey=False, showLeaderLines=False)
    chart.width = float(spec.get("width", 16))
    chart.height = float(spec.get("height", 8))

    anchor = spec.get("anchor")
    if not anchor:
        col = get_column_letter(max(ws.max_column, 1) + 2)
        anchor = f"{col}{2 + index * 18}"
    ws.add_chart(chart, str(anchor).replace("$", ""))
    return chart


# ---------------------------------------------------------------------------
# Building workbooks from a JSON spec
# ---------------------------------------------------------------------------

SHEET_KEYS = {"name", "rows", "start", "cells", "columns", "row_heights", "formats", "merge", "freeze",
              "conditional_formats", "validations", "tables", "autofilter", "charts", "auto_width",
              "header", "tab_color", "show_gridlines", "zoom"}
HEADER_STYLE = {"bold": True, "fill": "1F4E78", "font_color": "FFFFFF", "valign": "center",
                "border_bottom": "thin", "wrap": True}


def _write_rows(ws, rows: list, start: str) -> tuple[int, int, int, int]:
    col_letter, start_row = coordinate_from_string(start.replace("$", ""))
    start_col = column_index_from_string(col_letter)
    width = 0
    for r, row in enumerate(rows):
        if not isinstance(row, list):
            raise SpecError(f"rows[{r}] must be a list of cell values")
        width = max(width, len(row))
        for c, raw in enumerate(row):
            _write_spec_cell(ws, f"{get_column_letter(start_col + c)}{start_row + r}", raw)
    return start_col, start_row, start_col + max(width, 1) - 1, start_row + max(len(rows), 1) - 1


def build_sheet(ws, spec: dict) -> None:
    """Write values and layout of one sheet (charts are added later, once every sheet exists)."""
    unknown = set(spec) - SHEET_KEYS
    if unknown:
        raise SpecError(f"sheet '{ws.title}': unknown key(s) {sorted(unknown)}; allowed: {sorted(SHEET_KEYS)}")
    block = None
    if spec.get("rows"):
        block = _write_rows(ws, spec["rows"], spec.get("start", "A1"))
    for coord, raw in (spec.get("cells") or {}).items():
        _write_spec_cell(ws, coord.upper().replace("$", ""), raw)

    header = spec.get("header")
    if header and block:
        c1, r1, c2, _ = block
        style = HEADER_STYLE if header is True else header
        format_range(ws, f"{get_column_letter(c1)}{r1}:{get_column_letter(c2)}{r1}", style)
        if "freeze" not in spec:
            ws.freeze_panes = f"{get_column_letter(c1)}{r1 + 1}"

    for col, col_spec in (spec.get("columns") or {}).items():
        set_column(ws, col, col_spec)
    for row, height in (spec.get("row_heights") or {}).items():
        ws.row_dimensions[int(row)].height = float(height)
    for i, fmt in enumerate(spec.get("formats") or []):
        if not isinstance(fmt, dict) or "range" not in fmt:
            raise SpecError(f"formats[{i}] needs a 'range' plus style keys")
        style = {k: v for k, v in fmt.items() if k != "range"}
        format_range(ws, fmt["range"], style)
    merges = spec.get("merge") or []
    for ref in ([merges] if isinstance(merges, str) else merges):
        ws.merge_cells(ref.replace("$", ""))
    for cf in spec.get("conditional_formats") or []:
        add_conditional_format(ws, cf)
    for dv in spec.get("validations") or []:
        add_validation(ws, dv)
    for i, table in enumerate(spec.get("tables") or [], start=1):
        add_table(ws, table, i)
    if spec.get("autofilter"):
        ws.auto_filter.ref = str(spec["autofilter"]).replace("$", "")
    if spec.get("freeze"):
        ws.freeze_panes = str(spec["freeze"]).replace("$", "")
    if spec.get("tab_color"):
        ws.sheet_properties.tabColor = _color(spec["tab_color"])
    if spec.get("show_gridlines") is False:
        ws.sheet_view.showGridLines = False
    if spec.get("zoom"):
        ws.sheet_view.zoomScale = int(spec["zoom"])
    if spec.get("auto_width", True):
        explicit = {col.upper() for col, col_spec in (spec.get("columns") or {}).items()
                    if isinstance(col_spec, (int, float)) or (isinstance(col_spec, dict) and "width" in col_spec)}
        autofit_columns(ws, skip=explicit)


def build_workbook(spec: dict, output: str, update: bool = False) -> dict:
    if not isinstance(spec, dict) or not isinstance(spec.get("sheets"), list) or not spec["sheets"]:
        raise SpecError('spec must be an object with a non-empty "sheets" list')
    path = Path(output)
    if update and path.exists():
        wb = load_workbook(path)
        fresh = False
    else:
        wb = Workbook()
        fresh = True

    sheets = []
    for i, sheet_spec in enumerate(spec["sheets"]):
        if not isinstance(sheet_spec, dict):
            raise SpecError(f"sheets[{i}] must be an object")
        name = str(sheet_spec.get("name") or f"Sheet{i + 1}")
        if len(name) > 31 or any(ch in name for ch in "[]:*?/\\"):
            raise SpecError(f"invalid sheet name '{name}' (max 31 chars, none of []:*?/\\)")
        if fresh and i == 0:
            ws = wb.active
            ws.title = name
        elif name in wb.sheetnames:
            ws = wb[name]
        else:
            ws = wb.create_sheet(name)
        sheets.append((ws, sheet_spec))

    for ws, sheet_spec in sheets:
        build_sheet(ws, sheet_spec)
    charts = 0
    for ws, sheet_spec in sheets:
        for i, chart_spec in enumerate(sheet_spec.get("charts") or []):
            build_chart(wb, ws, chart_spec, i)
            charts += 1

    for name, target in (spec.get("names") or {}).items():
        wb.defined_names[name] = DefinedName(name, attr_text=str(target).lstrip("="))
    if spec.get("active"):
        if spec["active"] not in wb.sheetnames:
            raise SpecError(f"active sheet '{spec['active']}' not found")
        wb.active = wb.sheetnames.index(spec["active"])

    save_workbook(wb, output)
    return {"file": str(path.resolve()), "sheets": wb.sheetnames, "charts_added": charts,
            "formula_cells": _count_formulas(wb)}


def _count_formulas(wb) -> int:
    return sum(1 for ws in wb.worksheets for row in ws.iter_rows() for c in row if c.data_type == "f")


def save_workbook(wb, path: str) -> None:
    """Save and flag the workbook so Excel and LibreOffice calculate every formula on open."""
    wb.calculation.fullCalcOnLoad = True
    wb.calculation.calcMode = "auto"
    wb.save(path)


# ---------------------------------------------------------------------------
# Recalculation with LibreOffice (computes and stores cached formula values)
# ---------------------------------------------------------------------------

_NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
       "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
       "rel": "http://schemas.openxmlformats.org/package/2006/relationships"}
_LO_PROFILE_XCU = """<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<item oor:path="/org.openoffice.Office.Calc/Formula/Load"><prop oor:name="OOXMLRecalcMode" oor:op="fuse"><value>0</value></prop></item>
<item oor:path="/org.openoffice.Office.Calc/Formula/Load"><prop oor:name="ODFRecalcMode" oor:op="fuse"><value>0</value></prop></item>
</oor:items>
"""
_CELL_WITH_FORMULA = re.compile(
    r"<c\b([^>]*)>(<f\b[^>]*/>|<f\b[^>]*>.*?</f>)(?:<v\s*/>|<v>.*?</v>|<v\s[^>]*>.*?</v>)?(</c>)", re.S)
_CELL_ANY = re.compile(r"<c\b([^>]*?)(?:/>|>(.*?)</c>)", re.S)


def find_soffice() -> str | None:
    """Locate LibreOffice: NEXGILE_SOFFICE, PATH, then the usual install folders."""
    override = os.environ.get("NEXGILE_SOFFICE")
    if override:
        return override if Path(override).exists() else None
    for name in ("soffice", "libreoffice"):
        found = shutil.which(name)
        if found:
            return found
    candidates = [
        "/Applications/LibreOffice.app/Contents/MacOS/soffice",
        str(Path.home() / "Applications/LibreOffice.app/Contents/MacOS/soffice"),
        "/usr/lib/libreoffice/program/soffice",
        "/opt/libreoffice/program/soffice",
        "/snap/bin/libreoffice",
    ]
    for env in ("PROGRAMFILES", "PROGRAMFILES(X86)"):
        base = os.environ.get(env)
        if base:
            candidates.append(str(Path(base) / "LibreOffice" / "program" / "soffice.exe"))
    for candidate in candidates:
        if Path(candidate).exists():
            return candidate
    return None


def _sheet_paths(zf: zipfile.ZipFile) -> dict[str, str]:
    """Map sheet name -> worksheet part path inside the package."""
    wb_xml = ElementTree.fromstring(zf.read("xl/workbook.xml"))
    rels_xml = ElementTree.fromstring(zf.read("xl/_rels/workbook.xml.rels"))
    targets = {}
    for rel in rels_xml.findall("rel:Relationship", _NS):
        target = rel.get("Target", "")
        targets[rel.get("Id")] = target.lstrip("/") if target.startswith("/") else "xl/" + target
    paths = {}
    for sheet in wb_xml.findall("m:sheets/m:sheet", _NS):
        rid = sheet.get(f"{{{_NS['r']}}}id")
        if rid in targets:
            paths[sheet.get("name")] = targets[rid]
    return paths


def _attr(attrs: str, name: str) -> str | None:
    m = re.search(rf'\b{name}="([^"]*)"', attrs)
    return m.group(1) if m else None


def _computed_values(zf: zipfile.ZipFile, part: str) -> dict[str, tuple[str | None, str]]:
    """cell -> (type, escaped value) for every formula cell in a recalculated sheet part."""
    values = {}
    xml = zf.read(part).decode("utf-8")
    for m in _CELL_ANY.finditer(xml):
        attrs, inner = m.group(1), m.group(2) or ""
        if "<f" not in inner:
            continue
        v = re.search(r"<v>(.*?)</v>", inner, re.S)
        ref = _attr(attrs, "r")
        if ref and v:
            values[ref] = (_attr(attrs, "t"), v.group(1))
    return values


def recalculate(path: str, timeout: int = 180) -> dict:
    """Recalculate a workbook with LibreOffice and store the values in the original file.

    The original package is kept as written (styles, charts, conditional formats); only
    the cached <v> of each formula cell is filled in. Excel still recalculates on open.
    """
    soffice = find_soffice()
    if not soffice:
        return {"recalculated": False,
                "reason": "LibreOffice (soffice) was not found; formulas are still calculated by Excel "
                          "or LibreOffice when the file is opened (fullCalcOnLoad is set). "
                          "Set NEXGILE_SOFFICE to the soffice path to enable recalc."}
    src = Path(path).resolve()
    with tempfile.TemporaryDirectory(prefix="xlsx-recalc-") as tmp:
        tmpdir = Path(tmp)
        profile = tmpdir / "profile"
        (profile / "user").mkdir(parents=True)
        (profile / "user" / "registrymodifications.xcu").write_text(_LO_PROFILE_XCU, encoding="utf-8")
        work = tmpdir / "in"
        work.mkdir()
        staged = work / "book.xlsx"
        shutil.copyfile(src, staged)
        outdir = tmpdir / "out"
        outdir.mkdir()
        cmd = [soffice, f"-env:UserInstallation={profile.as_uri()}", "--headless", "--norestore",
               "--nolockcheck", "--nodefault", "--nologo", "--convert-to", "xlsx:Calc Office Open XML",
               "--outdir", str(outdir), str(staged)]
        try:
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, check=False)
        except subprocess.TimeoutExpired:
            return {"recalculated": False, "reason": f"LibreOffice did not finish within {timeout}s"}
        converted = outdir / "book.xlsx"
        if proc.returncode != 0 or not converted.exists():
            return {"recalculated": False,
                    "reason": f"LibreOffice conversion failed: {(proc.stderr or proc.stdout).strip()[:500]}"}

        with zipfile.ZipFile(converted) as lo_zip:
            lo_paths = _sheet_paths(lo_zip)
            computed = {name: _computed_values(lo_zip, part) for name, part in lo_paths.items()}

        errors: list[dict[str, str]] = []
        formula_cells = 0
        written = 0
        replaced: dict[str, bytes] = {}
        with zipfile.ZipFile(src) as zin:
            for name, part in _sheet_paths(zin).items():
                sheet_values = computed.get(name, {})
                xml = zin.read(part).decode("utf-8")

                def inject(m: re.Match, sheet_values=sheet_values, name=name) -> str:
                    nonlocal formula_cells, written
                    attrs, ftag = m.group(1), m.group(2)
                    formula_cells += 1
                    ref = _attr(attrs, "r")
                    hit = sheet_values.get(ref) if ref else None
                    if hit is None:
                        return m.group(0)
                    vtype, value = hit
                    attrs = re.sub(r'\s+t="[^"]*"', "", attrs)
                    if vtype == "e":
                        formula = unescape(re.sub(r"<[^>]+>", "", ftag))
                        errors.append({"sheet": name, "cell": ref, "error": unescape(value),
                                       "formula": "=" + formula if formula else ""})
                        if value == "#NAME?":
                            # Often a function this LibreOffice lacks; let Excel compute it on open.
                            return f"<c{attrs}>{ftag}</c>"
                    if vtype == "s":
                        return m.group(0)  # shared-string results are not expected; leave uncached
                    t_attr = f' t="{vtype}"' if vtype in ("str", "b", "e") else ""
                    written += 1
                    return f"<c{attrs}{t_attr}>{ftag}<v>{value}</v></c>"

                new_xml = _CELL_WITH_FORMULA.sub(inject, xml)
                if new_xml != xml:
                    replaced[part] = new_xml.encode("utf-8")

            out_tmp = tmpdir / "result.xlsx"
            with zipfile.ZipFile(out_tmp, "w", zipfile.ZIP_DEFLATED) as zout:
                for item in zin.infolist():
                    data = replaced.get(item.filename)
                    zout.writestr(item, data if data is not None else zin.read(item.filename))
        shutil.copyfile(out_tmp, src)

    result: dict[str, object] = {"recalculated": True, "engine": "LibreOffice", "formula_cells": formula_cells,
                                 "values_cached": written, "errors": errors}
    if any(e["error"] == "#NAME?" for e in errors):
        result["note"] = ("#NAME? can mean a misspelled function or one this LibreOffice version does not "
                          "support; Excel recalculates every formula when the file opens.")
    return result


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------


@click.group()
def cli() -> None:
    """Excel (.xlsx) operations tool.

    Which to use: No file format named ("a spreadsheet budget with formulas", "a
    tracker"): make a `sheet` artifact with `create_artifact`, not an .xlsx. It keeps
    formulas, totals and several sheets, and exports to .xlsx. Use `xlsx-tool` only when
    the person names Excel or .xlsx, for an .xlsx they already have, or when
    `create_artifact` is not offered.

    Writes real formulas (recalculated on open), formatting, conditional
    formats, tables and native charts. Start with `build` for a whole
    workbook (see `schema`), then `recalc` to compute values and check errors.
    """
    pass


def _fail(message: str) -> None:
    click.echo(f"Error: {message}", err=True)
    sys.exit(1)


def _open_for_write(file: str):
    file_path = Path(file)
    return load_workbook(file) if file_path.exists() else Workbook()


def _pick_sheet(wb, sheet: str | None, create: bool = False):
    if sheet:
        if sheet not in wb.sheetnames:
            if not create:
                raise SpecError(f"sheet '{sheet}' not found. Available: {', '.join(wb.sheetnames)}")
            wb.create_sheet(sheet)
        return wb[sheet]
    ws = wb.active
    if ws is None:
        raise SpecError("no active sheet found. Use --sheet to specify one.")
    return ws


def _read_sheet_data(ws, cell_range: str | None = None) -> list[list[object]]:
    """Read data from a worksheet, returning list of rows."""
    if cell_range:
        rows = ws[cell_range]
        if not isinstance(rows, tuple):
            rows = ((rows,),)
        elif rows and not isinstance(rows[0], tuple):
            rows = (rows,)
        rows = list(rows)
    else:
        rows = list(ws.iter_rows())
    return [[cell.value for cell in row] for row in rows]


def _build_records(data: list[list[object]]) -> list[dict[str, object]]:
    """Convert row data (with header row) to list of dicts."""
    if not data or len(data) <= 1:
        return []
    headers = [str(h) if h is not None else f"col_{i}" for i, h in enumerate(data[0])]
    records = []
    for row_data in data[1:]:
        record: dict[str, object] = {}
        for i, val in enumerate(row_data):
            key = headers[i] if i < len(headers) else f"col_{i}"
            record[key] = val
        records.append(record)
    return records


def _format_data(data: list[list[object]], fmt: str) -> str:
    """Format row data as text, csv, or json."""
    if not data:
        if fmt == "json":
            return "[]"
        elif fmt == "csv":
            return ""
        else:
            return "(empty)"

    if fmt == "json":
        if len(data) > 1:
            return json.dumps(_build_records(data), indent=2, default=_json_serial)
        # Single row = header only, no data rows
        return "[]"
    elif fmt == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf)
        for row_data in data:
            writer.writerow(row_data)
        return buf.getvalue()
    else:
        lines: list[str] = []
        str_data = [[str(v) if v is not None else "" for v in row] for row in data]
        if str_data:
            max_cols = max(len(row) for row in str_data)
            col_widths = [0] * max_cols
            for row in str_data:
                for i, val in enumerate(row):
                    col_widths[i] = max(col_widths[i], len(val))
            for row in str_data:
                parts = []
                for i, val in enumerate(row):
                    width = col_widths[i] if i < len(col_widths) else 0
                    parts.append(val.ljust(width))
                lines.append("  ".join(parts).rstrip())
        return "\n".join(lines)


@cli.command()
@click.argument("file", type=click.Path(exists=True, dir_okay=False))
@click.option("--sheet", type=str, default=None, help="Sheet name (default: active sheet).")
@click.option("--all-sheets", is_flag=True, default=False, help="Read all sheets in the workbook.")
@click.option("--range", "cell_range", type=str, default=None, help="Cell range, e.g. 'A1:C10'.")
@click.option("--format", "fmt", type=click.Choice(["text", "csv", "json"]), default="text", help="Output format.")
@click.option("--formulas", is_flag=True, default=False,
              help="Show formulas (e.g. '=SUM(B2:B9)') instead of their calculated values.")
@click.option("-o", "--output", type=click.Path(), default=None, help="Write output to file.")
def read(file: str, sheet: str | None, all_sheets: bool, cell_range: str | None, fmt: str, formulas: bool,
         output: str | None) -> None:
    """Read cells, ranges, or entire sheets from an Excel file.

    Formula cells show their last calculated value; a file never opened or
    recalculated has none (empty). Run `recalc` first, or pass --formulas.
    """
    try:
        wb = load_workbook(file, read_only=True, data_only=not formulas)

        if all_sheets and sheet:
            wb.close()
            click.echo("Error: --all-sheets and --sheet are mutually exclusive.", err=True)
            sys.exit(1)

        if all_sheets:
            # Read all sheets
            if fmt == "json":
                all_data: dict[str, object] = {}
                for name in wb.sheetnames:
                    ws = wb[name]
                    data = _read_sheet_data(ws, cell_range)
                    all_data[name] = _build_records(data)
                result = json.dumps(all_data, indent=2, default=_json_serial)
            else:
                parts: list[str] = []
                for name in wb.sheetnames:
                    ws = wb[name]
                    data = _read_sheet_data(ws, cell_range)
                    if fmt == "csv":
                        parts.append(f"# Sheet: {name}")
                    else:
                        parts.append(f"=== Sheet: {name} ===")
                    parts.append(_format_data(data, fmt))
                    parts.append("")
                result = "\n".join(parts)
            wb.close()
            write_output(result, output)
            return

        if sheet:
            if sheet not in wb.sheetnames:
                wb.close()
                click.echo(f"Error: sheet '{sheet}' not found. Available: {', '.join(wb.sheetnames)}", err=True)
                sys.exit(1)
            ws = wb[sheet]
        else:
            ws = wb.active
            if ws is None:
                click.echo("Error: no active sheet found. Use --sheet to specify one.", err=True)
                wb.close()
                sys.exit(1)

        data = _read_sheet_data(ws, cell_range)
        result = _format_data(data, fmt)

        wb.close()
        write_output(result, output)
    except Exception as e:
        click.echo(f"Error: {e}", err=True)
        sys.exit(1)


@cli.command()
@click.argument("file", type=click.Path(dir_okay=False))
@click.option("--sheet", type=str, default=None, help="Sheet name (default: active sheet; created if missing).")
@click.option("--cell", type=str, required=True, help="Cell reference, e.g. 'A1'.")
@click.option("--value", type=str, required=True, help="Value to write. A value starting with '=' is a formula.")
@click.option("--type", "val_type",
              type=click.Choice(["string", "number", "bool", "date", "formula", "text"]), default="string",
              help="Value type. 'string' keeps a leading '=' as a formula; 'text' forces literal text; "
                   "'date' takes ISO dates (2026-01-31).")
@click.option("--number-format", type=str, default=None,
              help="Number format code or preset (currency, percent, integer, decimal, date...).")
def write(file: str, sheet: str | None, cell: str, value: str, val_type: str, number_format: str | None) -> None:
    """Write a value or formula to a specific cell in an Excel file.

    Creates the file if it does not exist.
    """
    try:
        wb = _open_for_write(file)
        ws = _pick_sheet(wb, sheet, create=True)
        coord = cell.upper()
        set_cell(ws, coord, value, None if val_type == "string" else val_type,
                 {"number_format": number_format} if number_format else None)
        save_workbook(wb, file)
        stored = ws[coord].value
        wb.close()
        click.echo(f"Wrote '{stored}' to {coord} in {Path(file).name}", err=True)
    except SpecError as e:
        _fail(str(e))
    except Exception as e:
        click.echo(f"Error: {e}", err=True)
        sys.exit(1)


@cli.command("write-range")
@click.argument("file", type=click.Path(dir_okay=False))
@click.option("--sheet", type=str, default=None, help="Sheet name (default: active sheet; created if missing).")
@click.option("--cell", "start", type=str, default="A1", show_default=True, help="Top-left cell.")
@click.option("--values", type=str, default=None,
              help='JSON array of rows, e.g. \'[["Item","Qty"],["Pens",3],["Total","=SUM(B2:B2)"]]\'.')
@click.option("--values-file", type=click.Path(exists=True, dir_okay=False), default=None,
              help="Read the JSON rows from a file instead.")
def write_range(file: str, sheet: str | None, start: str, values: str | None, values_file: str | None) -> None:
    """Write a block of rows (values and '=' formulas) starting at a cell.

    A cell may also be {"value": ..., "type": ..., <style keys>}.
    Creates the file if it does not exist.
    """
    try:
        if bool(values) == bool(values_file):
            raise SpecError("pass exactly one of --values or --values-file")
        rows = json.loads(Path(values_file).read_text(encoding="utf-8") if values_file else values)
        if not isinstance(rows, list):
            raise SpecError("values must be a JSON array of rows")
        wb = _open_for_write(file)
        ws = _pick_sheet(wb, sheet, create=True)
        c1, r1, c2, r2 = _write_rows(ws, rows, start.upper())
        save_workbook(wb, file)
        wb.close()
        click.echo(f"Wrote {get_column_letter(c1)}{r1}:{get_column_letter(c2)}{r2} in {Path(file).name}", err=True)
    except json.JSONDecodeError as e:
        _fail(f"invalid JSON: {e}")
    except SpecError as e:
        _fail(str(e))
    except Exception as e:
        click.echo(f"Error: {e}", err=True)
        sys.exit(1)


@cli.command()
@click.argument("file", type=click.Path(exists=True, dir_okay=False))
@click.option("-o", "--output", type=click.Path(), default=None, help="Write output to file.")
def info(file: str, output: str | None) -> None:
    """Show workbook information: sheets, dimensions, formulas, charts, layout."""
    try:
        wb = load_workbook(file)
        cached = load_workbook(file, read_only=True, data_only=True)

        sheets_info = []
        for name in wb.sheetnames:
            ws = wb[name]
            formula_cells = {c.coordinate for row in ws.iter_rows() for c in row if c.data_type == "f"}
            with_value = 0
            if formula_cells:
                for row in cached[name].iter_rows():
                    for c in row:
                        if c.value is not None and getattr(c, "coordinate", None) in formula_cells:
                            with_value += 1

            sheets_info.append({
                "name": name,
                "dimensions": ws.dimensions,
                "min_row": ws.min_row,
                "max_row": ws.max_row,
                "min_column": ws.min_column,
                "max_column": ws.max_column,
                "formula_cells": len(formula_cells),
                "formulas_without_cached_value": len(formula_cells) - with_value,
                "charts": [type(c).__name__ for c in ws._charts],
                "merged_ranges": [str(r) for r in ws.merged_cells.ranges],
                "freeze_panes": ws.freeze_panes,
                "conditional_formats": sum(len(cf.rules) for cf in ws.conditional_formatting),
                "tables": list(ws.tables.keys()),
            })

        info_dict = {
            "file": str(Path(file).resolve()),
            "sheet_count": len(wb.sheetnames),
            "sheet_names": wb.sheetnames,
            "recalculates_on_open": bool(wb.calculation and wb.calculation.fullCalcOnLoad),
            "defined_names": list(wb.defined_names.keys()),
            "sheets": sheets_info,
        }

        cached.close()
        wb.close()
        write_output(json.dumps(info_dict, indent=2, default=_json_serial), output)
    except Exception as e:
        click.echo(f"Error: {e}", err=True)
        sys.exit(1)


@cli.command("add-sheet")
@click.argument("file", type=click.Path(dir_okay=False))
@click.option("--name", type=str, required=True, help="Name for the new sheet.")
@click.option("--position", type=int, default=None, help="Position index (0-based). Default: append at end.")
def add_sheet(file: str, name: str, position: int | None) -> None:
    """Add a new sheet to an Excel file.

    Creates the file if it does not exist.
    """
    try:
        file_path = Path(file)
        if file_path.exists():
            wb = load_workbook(file)
        else:
            wb = Workbook()
            # Remove default sheet if creating new file
            if "Sheet" in wb.sheetnames:
                del wb["Sheet"]

        if name in wb.sheetnames:
            wb.close()
            click.echo(f"Error: sheet '{name}' already exists.", err=True)
            sys.exit(1)

        if position is not None:
            wb.create_sheet(name, position)
        else:
            wb.create_sheet(name)

        save_workbook(wb, file)
        wb.close()
        click.echo(f"Added sheet '{name}' to {file_path.name}", err=True)
    except Exception as e:
        click.echo(f"Error: {e}", err=True)
        sys.exit(1)


@cli.command()
@click.argument("file", type=click.Path(exists=True, dir_okay=False))
@click.option("--sheet", type=str, default=None, help="Sheet name (default: active sheet).")
@click.option("--all-sheets", is_flag=True, default=False, help="Export all sheets in the workbook.")
@click.option("--format", "fmt", type=click.Choice(["csv", "json"]), default="csv", help="Export format.")
@click.option("-o", "--output", type=click.Path(), default=None, help="Write output to file.")
def export(file: str, sheet: str | None, all_sheets: bool, fmt: str, output: str | None) -> None:
    """Export a sheet as CSV or JSON."""
    try:
        wb = load_workbook(file, read_only=True, data_only=True)

        if all_sheets and sheet:
            wb.close()
            click.echo("Error: --all-sheets and --sheet are mutually exclusive.", err=True)
            sys.exit(1)

        if all_sheets:
            if fmt == "json":
                all_data: dict[str, object] = {}
                for name in wb.sheetnames:
                    ws = wb[name]
                    data = _read_sheet_data(ws)
                    all_data[name] = _build_records(data)
                result = json.dumps(all_data, indent=2, default=_json_serial)
            else:
                parts: list[str] = []
                for name in wb.sheetnames:
                    ws = wb[name]
                    data = _read_sheet_data(ws)
                    parts.append(f"# Sheet: {name}")
                    parts.append(_format_data(data, "csv"))
                    parts.append("")
                result = "\n".join(parts)
            wb.close()
            write_output(result, output)
            return

        if sheet:
            if sheet not in wb.sheetnames:
                wb.close()
                click.echo(f"Error: sheet '{sheet}' not found. Available: {', '.join(wb.sheetnames)}", err=True)
                sys.exit(1)
            ws = wb[sheet]
        else:
            ws = wb.active
            if ws is None:
                click.echo("Error: no active sheet found. Use --sheet to specify one.", err=True)
                wb.close()
                sys.exit(1)

        data = _read_sheet_data(ws)
        result = _format_data(data, fmt)

        wb.close()
        write_output(result, output)
    except Exception as e:
        click.echo(f"Error: {e}", err=True)
        sys.exit(1)


def _run_recalc(file: str, mode: str, timeout: int) -> dict | None:
    if mode == "never":
        return None
    result = recalculate(file, timeout=timeout)
    if not result["recalculated"] and mode == "always":
        _fail(str(result["reason"]))
    if result.get("errors"):
        click.echo(f"Warning: {len(result['errors'])} formula error(s), see 'errors'.", err=True)
    return result


@cli.command()
@click.argument("file", type=click.Path(dir_okay=False))
@click.option("--spec", "spec_path", type=str, required=True,
              help="Workbook spec JSON file, or '-' for stdin. Run `xlsx-tool schema` for the format.")
@click.option("--update", is_flag=True, default=False,
              help="Modify FILE if it exists (sheets in the spec are merged in) instead of replacing it.")
@click.option("--recalc", "recalc_mode", type=click.Choice(["auto", "always", "never"]), default="auto",
              show_default=True,
              help="Compute and store formula values with LibreOffice: auto = when installed.")
@click.option("--timeout", type=int, default=180, show_default=True, help="Recalc timeout in seconds.")
def build(file: str, spec_path: str, update: bool, recalc_mode: str, timeout: int) -> None:
    """Build a formatted workbook (formulas, styles, charts) from a JSON spec.

    Prints a JSON summary including any formula errors found by recalc.
    """
    try:
        raw = sys.stdin.read() if spec_path == "-" else Path(spec_path).read_text(encoding="utf-8")
        spec = json.loads(raw)
        summary = build_workbook(spec, file, update=update)
        recalc = _run_recalc(file, recalc_mode, timeout)
        if recalc is not None:
            summary["recalc"] = recalc
        click.echo(json.dumps(summary, indent=2))
    except json.JSONDecodeError as e:
        _fail(f"invalid JSON spec: {e}")
    except (SpecError, FileNotFoundError) as e:
        _fail(str(e))
    except Exception as e:
        click.echo(f"Error: {e}", err=True)
        sys.exit(1)


@cli.command("format")
@click.argument("file", type=click.Path(exists=True, dir_okay=False))
@click.option("--sheet", type=str, default=None, help="Sheet name (default: active sheet).")
@click.option("--range", "cell_range", type=str, default=None, help="Range to style, e.g. 'A1:D1' or 'B:B'.")
@click.option("--bold/--no-bold", default=None)
@click.option("--italic/--no-italic", default=None)
@click.option("--font-size", type=float, default=None)
@click.option("--font-name", type=str, default=None)
@click.option("--font-color", type=str, default=None, help="Hex color, e.g. FFFFFF.")
@click.option("--fill", type=str, default=None, help="Background hex color, e.g. 1F4E78 ('none' clears).")
@click.option("--number-format", type=str, default=None,
              help="Format code ('#,##0.00') or preset: " + ", ".join(NUMBER_FORMAT_PRESETS))
@click.option("--align", type=click.Choice(["general", "left", "center", "right", "fill", "justify",
                                            "centerContinuous", "distributed"]), default=None)
@click.option("--valign", type=click.Choice(["top", "center", "bottom", "justify", "distributed"]), default=None)
@click.option("--wrap/--no-wrap", default=None)
@click.option("--border", type=click.Choice(sorted(_BORDER_STYLES)), default=None, help="All four sides.")
@click.option("--border-bottom", type=click.Choice(sorted(_BORDER_STYLES)), default=None)
@click.option("--border-top", type=click.Choice(sorted(_BORDER_STYLES)), default=None)
@click.option("--border-color", type=str, default=None)
@click.option("--style-json", type=str, default=None, help="Extra style keys as JSON (same keys as the spec).")
@click.option("--col-width", "col_widths", multiple=True, help="Column width, e.g. 'A=18' (repeatable).")
@click.option("--row-height", "row_heights", multiple=True, help="Row height in points, e.g. '1=28' (repeatable).")
@click.option("--autofit", is_flag=True, default=False, help="Fit column widths to their contents.")
@click.option("--merge", is_flag=True, default=False, help="Merge --range into one cell.")
@click.option("--unmerge", is_flag=True, default=False, help="Unmerge --range.")
@click.option("--freeze", type=str, default=None, help="Freeze panes above/left of this cell, e.g. 'A2' ('none' clears).")
@click.option("--autofilter", is_flag=True, default=False, help="Add a filter dropdown to the header of --range.")
def format_cmd(file: str, sheet: str | None, cell_range: str | None, style_json: str | None,
               col_widths: tuple[str, ...], row_heights: tuple[str, ...], autofit: bool, merge: bool,
               unmerge: bool, freeze: str | None, autofilter: bool, **style_opts: object) -> None:
    """Format cells (fonts, fills, borders, number formats, alignment) and sheet layout."""
    try:
        style = {k: v for k, v in style_opts.items() if v is not None}
        if style_json:
            style.update(json.loads(style_json))
        needs_range = bool(style) or merge or unmerge or autofilter
        if needs_range and not cell_range:
            raise SpecError("--range is required for styling, --merge, --unmerge and --autofilter")
        wb = load_workbook(file)
        ws = _pick_sheet(wb, sheet)
        done: list[str] = []
        if style:
            format_range(ws, cell_range, style)
            done.append(f"styled {cell_range}")
        if unmerge:
            ws.unmerge_cells(cell_range.replace("$", ""))
            done.append(f"unmerged {cell_range}")
        if merge:
            ws.merge_cells(cell_range.replace("$", ""))
            done.append(f"merged {cell_range}")
        if autofilter:
            ws.auto_filter.ref = cell_range.replace("$", "")
            done.append(f"filter on {cell_range}")
        for item in col_widths:
            col, _, width = item.partition("=")
            if not width:
                raise SpecError(f"--col-width expects COL=WIDTH, got '{item}'")
            set_column(ws, col.strip(), float(width))
        for item in row_heights:
            row, _, height = item.partition("=")
            if not height:
                raise SpecError(f"--row-height expects ROW=HEIGHT, got '{item}'")
            ws.row_dimensions[int(row)].height = float(height)
        if col_widths or row_heights:
            done.append("sized columns/rows")
        if autofit:
            autofit_columns(ws)
            done.append("autofit columns")
        if freeze:
            ws.freeze_panes = None if freeze.lower() == "none" else freeze.upper()
            done.append(f"freeze {freeze}")
        if not done:
            raise SpecError("nothing to do: pass style options with --range, or layout options")
        save_workbook(wb, file)
        wb.close()
        click.echo(f"{Path(file).name}: " + ", ".join(done), err=True)
    except json.JSONDecodeError as e:
        _fail(f"invalid --style-json: {e}")
    except SpecError as e:
        _fail(str(e))
    except Exception as e:
        click.echo(f"Error: {e}", err=True)
        sys.exit(1)


@cli.command("conditional-format")
@click.argument("file", type=click.Path(exists=True, dir_okay=False))
@click.option("--sheet", type=str, default=None, help="Sheet name (default: active sheet).")
@click.option("--range", "cell_range", type=str, required=True, help="Range the rule applies to, e.g. 'D2:D20'.")
@click.option("--type", "kind", type=click.Choice(["color_scale", "data_bar", "cell_is", "formula", "icon_set"]),
              required=True)
@click.option("--operator", type=str, default=None, help="cell_is: >, >=, <, <=, =, !=, between, not_between.")
@click.option("--value", "values", multiple=True, help="cell_is comparison value (twice for between).")
@click.option("--formula", type=str, default=None, help="formula rule, e.g. '$D2>100' (relative to the first row).")
@click.option("--fill", type=str, default=None, help="cell_is/formula: fill hex color.")
@click.option("--font-color", type=str, default=None, help="cell_is/formula: font hex color.")
@click.option("--bold", is_flag=True, default=False, help="cell_is/formula: bold text.")
@click.option("--start-color", type=str, default=None, help="color_scale: color of the minimum.")
@click.option("--mid-color", type=str, default=None, help="color_scale: color of the median (3-color scale).")
@click.option("--end-color", type=str, default=None, help="color_scale: color of the maximum.")
@click.option("--color", type=str, default=None, help="data_bar: bar color.")
@click.option("--icons", type=str, default=None, help="icon_set: e.g. 3TrafficLights1, 3Arrows, 5Rating.")
def conditional_format(file: str, sheet: str | None, cell_range: str, kind: str, values: tuple[str, ...],
                       **opts: object) -> None:
    """Add a conditional formatting rule (color scale, data bar, highlight rule, icons)."""
    try:
        spec: dict[str, object] = {"range": cell_range, "type": kind}
        spec.update({k: v for k, v in opts.items() if v not in (None, False)})
        if values:
            spec["values"] = [_maybe_number(v) for v in values]
        wb = load_workbook(file)
        ws = _pick_sheet(wb, sheet)
        add_conditional_format(ws, spec)
        save_workbook(wb, file)
        wb.close()
        click.echo(f"Added {kind} rule on {cell_range} in {Path(file).name}", err=True)
    except SpecError as e:
        _fail(str(e))
    except Exception as e:
        click.echo(f"Error: {e}", err=True)
        sys.exit(1)


def _maybe_number(text: str) -> object:
    try:
        return int(text)
    except ValueError:
        try:
            return float(text)
        except ValueError:
            return text


@cli.command("add-chart")
@click.argument("file", type=click.Path(exists=True, dir_okay=False))
@click.option("--sheet", type=str, default=None, help="Sheet to place the chart on (default: active sheet).")
@click.option("--type", "kind", type=click.Choice(CHART_TYPES), default="column", show_default=True)
@click.option("--data", type=str, required=True,
              help="Series range with the series names in its first row, e.g. 'B1:C13' or 'Data!B1:C13'.")
@click.option("--categories", type=str, default=None, help="Category labels without header, e.g. 'A2:A13'.")
@click.option("--x", "x_range", type=str, default=None, help="scatter: x values without header, e.g. 'A2:A13'.")
@click.option("--anchor", type=str, default=None, help="Top-left cell of the chart, e.g. 'F2'.")
@click.option("--title", type=str, default=None)
@click.option("--x-title", type=str, default=None)
@click.option("--y-title", type=str, default=None)
@click.option("--width", type=float, default=None, help="Width in cm (default 16).")
@click.option("--height", type=float, default=None, help="Height in cm (default 8).")
@click.option("--stacked", is_flag=True, default=False, help="Stack series (column, bar, area, line).")
@click.option("--legend", type=click.Choice(["right", "left", "top", "bottom", "none"]), default=None)
@click.option("--data-labels", type=click.Choice(["value", "percent"]), default=None)
@click.option("--colors", type=str, default=None, help="Comma-separated hex colors per series (pie: per slice).")
@click.option("--no-header", is_flag=True, default=False, help="--data has no header row with series names.")
def add_chart(file: str, sheet: str | None, kind: str, data: str, categories: str | None, x_range: str | None,
              anchor: str | None, title: str | None, x_title: str | None, y_title: str | None,
              width: float | None, height: float | None, stacked: bool, legend: str | None,
              data_labels: str | None, colors: str | None, no_header: bool) -> None:
    """Add a native Excel chart (column, bar, line, pie, doughnut, scatter, area)."""
    try:
        spec: dict[str, object] = {"type": kind, "data": data}
        optional = {"categories": categories, "x": x_range, "anchor": anchor, "title": title,
                    "x_title": x_title, "y_title": y_title, "width": width, "height": height,
                    "legend": legend, "data_labels": data_labels}
        spec.update({k: v for k, v in optional.items() if v is not None})
        if stacked:
            spec["stacked"] = True
        if colors:
            spec["colors"] = [c.strip() for c in colors.split(",") if c.strip()]
        if no_header:
            spec["titles_from_data"] = False
        wb = load_workbook(file)
        ws = _pick_sheet(wb, sheet)
        build_chart(wb, ws, spec, index=len(ws._charts))
        save_workbook(wb, file)
        wb.close()
        click.echo(f"Added {kind} chart to '{ws.title}' in {Path(file).name}", err=True)
    except SpecError as e:
        _fail(str(e))
    except Exception as e:
        click.echo(f"Error: {e}", err=True)
        sys.exit(1)


@cli.command()
@click.argument("file", type=click.Path(exists=True, dir_okay=False))
@click.option("--timeout", type=int, default=180, show_default=True, help="Seconds to wait for LibreOffice.")
@click.option("--strict", is_flag=True, default=False,
              help="Exit with status 2 when LibreOffice is unavailable or a formula evaluates to an error.")
def recalc(file: str, timeout: int, strict: bool) -> None:
    """Calculate every formula with LibreOffice and store the values in the file.

    Keeps formatting and charts. Prints a JSON summary listing formula errors
    (#DIV/0!, #REF!, #NAME?...). Run it after the last edit: later edits
    with this tool drop cached values again (Excel still recalculates on open).
    """
    try:
        result = recalculate(file, timeout=timeout)
        click.echo(json.dumps(result, indent=2))
        if result.get("errors"):
            click.echo(f"Warning: {len(result['errors'])} formula error(s).", err=True)
        if strict and (not result["recalculated"] or result.get("errors")):
            sys.exit(2)
    except Exception as e:
        click.echo(f"Error: {e}", err=True)
        sys.exit(1)


SCHEMA_TEXT = """xlsx-tool build FILE --spec spec.json   (spec '-' reads stdin)

Spec (JSON):
{
  "sheets": [ {
    "name": "Sales",                       # max 31 chars
    "rows": [["Region","Q1","Q2","Total"],  # written from "start" (default A1)
             ["North", 1200, 1350, "=SUM(B2:C2)"],
             ["South", 900, {"value": 1010, "number_format": "currency"}, "=SUM(B3:C3)"],
             ["Total", "=SUM(B2:B3)", "=SUM(C2:C3)", "=SUM(D2:D3)"]],
    "header": true,                        # style first row (or a style object) + freeze below it
    "cells": {"F1": "Growth", "F2": "=C2/B2-1"},
    "columns": {"A": 18, "B": {"width": 12, "number_format": "currency"}},
    "row_heights": {"1": 24},
    "formats": [{"range": "A4:D4", "bold": true, "border_top": "thin"},
                {"range": "F2:F3", "number_format": "percent1"}],
    "merge": ["A6:D6"],
    "freeze": "B2",
    "conditional_formats": [{"range": "D2:D3", "type": "data_bar", "color": "638EC6"},
                            {"range": "F2:F3", "type": "cell_is", "operator": "<", "value": 0,
                             "fill": "FFC7CE", "font_color": "9C0006"}],
    "validations": [{"range": "G2:G3", "type": "list", "values": ["Open", "Closed"]}],
    "tables": [{"range": "A1:D3", "name": "SalesTable", "style": "TableStyleMedium2"}],
    "autofilter": "A1:D3",
    "charts": [{"type": "column", "data": "B1:C3", "categories": "A2:A3", "anchor": "H2",
                "title": "Sales by region", "y_title": "USD", "y_number_format": "currency0"}],
    "auto_width": true, "tab_color": "1F4E78", "show_gridlines": true, "zoom": 100
  } ],
  "names": {"TaxRate": "Inputs!$B$1"},     # defined names usable in formulas
  "active": "Sales"
}

Cells: plain value, "=FORMULA", or {"value": v, "type": auto|string|text|number|bool|date|formula, <style keys>}.
  Dates: {"value": "2026-01-31", "type": "date"}. Percent values are fractions (0.25 -> 25%).
Style keys: bold italic underline strike font_size font_name font_color fill number_format
  align(left|center|right) valign(top|center|bottom) wrap indent rotation
  border border_top border_bottom border_left border_right (thin|medium|thick|dashed|dotted|double|none) border_color
Number format presets: """ + ", ".join(NUMBER_FORMAT_PRESETS) + """ (or any Excel code, e.g. '#,##0.0,,"M"').
Conditional formats: color_scale(start_color, mid_color, end_color) data_bar(color)
  cell_is(operator > >= < <= = != between not_between, value|values, fill, font_color, bold)
  formula(formula "$D2>100", fill, font_color, bold) icon_set(icons 3TrafficLights1|3Arrows|5Rating...)
Charts: type column|bar|line|pie|doughnut|scatter|area; data (first row = series names), categories,
  x (scatter x values), anchor, title, x_title, y_title, width/height (cm), stacked, percent_stacked,
  legend (right|bottom|top|left|none), data_labels (true|"value"|"percent"), colors [hex...], smooth,
  markers, lines (scatter), y_min, y_max, y_number_format, titles_from_data. Ranges may be 'Sheet'!A1:B5.

Formulas are stored as real Excel formulas and the file is flagged to recalculate on open.
With LibreOffice installed, build also stores computed values and reports formula errors.
"""


@cli.command()
def schema() -> None:
    """Print the JSON spec format accepted by `build`."""
    click.echo(SCHEMA_TEXT)


if __name__ == "__main__":
    cli()
