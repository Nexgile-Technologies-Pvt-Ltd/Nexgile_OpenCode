# Spreadsheets Guide (`xlsx-tool`)

**Which to use.** No file format named ("a spreadsheet budget with formulas", "a tracker"): make a `sheet` artifact with `create_artifact`, not an .xlsx. It keeps formulas, totals and several sheets, and exports to .xlsx. Use `xlsx-tool` only when the person names Excel or .xlsx, for an .xlsx they already have, or when `create_artifact` is not offered.

Create Excel workbooks people can keep working in: live formulas that calculate when the
file opens, real formatting and native Excel charts. `xlsx-tool` is on PATH (run it via Bash).

## When to Use

| Task | Command |
|------|---------|
| New .xlsx the person named (Excel, .xlsx) | `xlsx-tool build out.xlsx --spec spec.json` |
| Add sheets, charts or formats to an existing file | `xlsx-tool build file.xlsx --spec spec.json --update`, or the single commands below |
| Compute values and check for formula errors | `xlsx-tool recalc file.xlsx` |
| Read values / formulas | `xlsx-tool read file.xlsx --format json` / `--formulas` |
| Inspect structure (formulas, charts, merges, tables) | `xlsx-tool info file.xlsx` |
| Print the spec reference | `xlsx-tool schema` |

## Rules for Good Workbooks

1. **Use formulas, not numbers you calculated yourself.** Totals, ratios, growth and lookups are
   formulas (`"=SUM(B2:B13)"`, `"=D2/B2"`, `"=IFERROR(C2/B2-1,0)"`) so the workbook stays correct when the
   user edits inputs. Put assumptions (rates, targets) in their own cells and reference them, or
   give them a defined name (`"names": {"TaxRate": "Inputs!$B$2"}`).
2. **Format every number.** Use `number_format` presets (`currency`, `integer`, `decimal`,
   `percent1`, `date`...) or any Excel code (`'#,##0.0,,"M"'`). Percentages are fractions (0.25 = 25%).
3. **Make it readable.** `"header": true` styles the first row and freezes it; set column widths
   (otherwise they are fitted to the content); bold total rows with a top border.
4. **Chart the story.** Add a native chart next to the data it plots (anchor it a column or two to
   the right). Charts reference cells, so they update with the data.
5. **Check your work.** `build` prints a JSON summary. When LibreOffice is installed it computes every
   formula, stores the values in the file and lists errors under `recalc.errors`
   (`#DIV/0!`, `#REF!`, `#NAME?`, `#VALUE!`). Fix every error and build again. Then
   `xlsx-tool read out.xlsx --format json` shows the computed values.

## Spec Format

```json
{
  "sheets": [
    {
      "name": "Sales",
      "rows": [
        ["Month", "Revenue", "Cost", "Profit", "Margin"],
        ["Jan", 1200, 800, "=B2-C2", "=D2/B2"],
        ["Feb", 1500, 900, "=B3-C3", "=D3/B3"],
        ["Total", "=SUM(B2:B3)", "=SUM(C2:C3)", "=SUM(D2:D3)", "=IFERROR(D4/B4,0)"]
      ],
      "header": true,
      "columns": {"A": 14, "B": {"number_format": "currency"}, "C": {"number_format": "currency"},
                  "D": {"number_format": "currency"}, "E": {"width": 10, "number_format": "percent1"}},
      "formats": [{"range": "A4:E4", "bold": true, "border_top": "thin"}],
      "conditional_formats": [
        {"range": "E2:E3", "type": "cell_is", "operator": "<", "value": 0.2, "fill": "FFC7CE", "font_color": "9C0006"},
        {"range": "D2:D3", "type": "data_bar", "color": "638EC6"}
      ],
      "charts": [
        {"type": "column", "data": "B1:C3", "categories": "A2:A3", "anchor": "G2",
         "title": "Revenue vs cost", "y_number_format": "currency0"}
      ]
    }
  ]
}
```

Pass `--spec -` to read the spec from stdin (heredoc). `start` (default `A1`) moves where `rows` begin.

### Sheet keys

| Key | Meaning |
|-----|---------|
| `name` | Sheet name (max 31 chars, none of `[]:*?/\`) |
| `rows` | 2D array written from `start`; strings starting with `=` are formulas |
| `cells` | Sparse writes: `{"H1": "Label", "H2": "=MAX(D2:D9)"}` |
| `header` | `true` (dark header, white bold text, frozen below) or a style object |
| `columns` | `{"A": 18}` or `{"B": {"width": 12, "hidden": false, <style keys>}}` (style applies to the column's cells) |
| `row_heights` | `{"1": 28}` (points) |
| `formats` | `[{"range": "A1:D1", <style keys>}]` applied in order |
| `merge` | `["A1:D1"]` |
| `freeze` | `"B2"` freezes rows above and columns left of B2 |
| `conditional_formats` | See below |
| `validations` | `[{"range": "E2:E50", "type": "list", "values": ["Open", "Closed"]}]`, or `whole`/`decimal`/`date` with `min`/`max` |
| `tables` | `[{"range": "A1:E20", "name": "Orders", "style": "TableStyleMedium2"}]` (Excel table with filters and banding) |
| `autofilter` | `"A1:E20"` (do not combine with a table on the same range) |
| `charts` | See below |
| `auto_width` | Default `true`: fit columns that have no explicit width |
| `tab_color`, `show_gridlines`, `zoom` | Sheet appearance |

Top level: `sheets` (required), `names` (defined names), `active` (sheet shown first).

### Cell values

A cell is a plain value (`"text"`, `42`, `3.5`, `true`, `null` to skip), a formula string (`"=A1*2"`),
or an object `{"value": ..., "type": ..., <style keys>}`:

| `type` | Use |
|--------|-----|
| `date` | `{"value": "2026-01-31", "type": "date"}` (ISO; `T09:30` adds a time) |
| `text` | Keeps a leading `=` as literal text |
| `formula` | Adds the `=` if missing |
| `number`, `bool`, `string` | Explicit conversion |

### Style keys

`bold`, `italic`, `underline`, `strike`, `font_size`, `font_name`, `font_color`, `fill`,
`number_format`, `align` (left/center/right/justify), `valign` (top/center/bottom), `wrap`, `indent`,
`rotation`, `border` (all sides), `border_top`, `border_bottom`, `border_left`, `border_right`
(thin/medium/thick/dashed/dotted/double/hair/none), `border_color`. Colors are hex (`"1F4E78"` or `"#1F4E78"`).

Number format presets: `integer`, `thousands`, `decimal`, `currency`, `currency0`, `eur`, `inr`,
`accounting`, `percent`, `percent1`, `percent2`, `date`, `datetime`, `time`, `month`, `text`, `scientific`.

### Conditional formats

| `type` | Keys |
|--------|------|
| `color_scale` | `start_color`, optional `mid_color`, `end_color` |
| `data_bar` | `color` |
| `cell_is` | `operator` (`>`, `>=`, `<`, `<=`, `=`, `!=`, `between`, `not_between`), `value` or `values` (2 for between), `fill`, `font_color`, `bold` |
| `formula` | `formula` written for the first row of the range (`"$D2>100"`), `fill`, `font_color`, `bold` |
| `icon_set` | `icons`: `3TrafficLights1`, `3Arrows`, `3Symbols`, `4Rating`, `5Rating`... |

### Charts

| Key | Meaning |
|-----|---------|
| `type` | `column`, `bar` (horizontal), `line`, `area`, `pie`, `doughnut`, `scatter` |
| `data` | Series range, first row = series names (`"B1:C13"`); each column is a series. Other sheets: `"'Raw Data'!B1:C13"` |
| `categories` | Labels without header (`"A2:A13"`) |
| `x` | Scatter only: x values without header; `data` holds the y series |
| `anchor` | Top-left cell (`"G2"`). Charts are ~16 cm x 8 cm; leave ~18 rows between stacked charts |
| `title`, `x_title`, `y_title` | Titles |
| `stacked`, `percent_stacked` | Column, bar, area, line |
| `legend` | `right`, `bottom`, `top`, `left`, `none` |
| `data_labels` | `true`, `"value"`, `"percent"` (pie) |
| `colors` | Hex list per series (per slice for pie) |
| `y_min`, `y_max`, `y_number_format` | Value axis |
| `width`, `height` | cm |
| `smooth`, `markers`, `lines` | Line/scatter styling |
| `titles_from_data` | `false` when `data` has no header row |

## Single-Step Commands

```bash
xlsx-tool write book.xlsx --cell D10 --value "=SUM(D2:D9)" --number-format currency
xlsx-tool write-range book.xlsx --sheet Data --cell A1 --values '[["Item","Qty"],["Pens",3],["Total","=SUM(B2:B2)"]]'
xlsx-tool format book.xlsx --range A1:D1 --bold --fill 1F4E78 --font-color FFFFFF --border thin
xlsx-tool format book.xlsx --col-width A=24 --col-width B=12 --freeze A2
xlsx-tool format book.xlsx --range A12:D12 --merge --align center
xlsx-tool conditional-format book.xlsx --range E2:E9 --type cell_is --operator "<" --value 0 --fill FFC7CE
xlsx-tool add-chart book.xlsx --type line --data B1:C13 --categories A2:A13 --anchor F2 --title "Trend"
xlsx-tool recalc book.xlsx
```

## How Calculation Works

- Formulas are stored as real Excel formulas, and every workbook is flagged to fully recalculate when
  it is opened (Excel, LibreOffice).
- `recalc` (and `build` when LibreOffice is installed) computes the formulas in a headless LibreOffice
  and stores the results in the file, so previews and `xlsx-tool read` show values. Formatting and
  charts are untouched. Any later edit with `xlsx-tool` drops the stored values again (Excel still
  recalculates on open); run `recalc` after the last edit.
- Without LibreOffice, `recalc` reports `"recalculated": false` and the file still calculates on open.
  `--recalc always` on `build` (or `recalc --strict`) makes that an error. `NEXGILE_SOFFICE` can point to
  a LibreOffice binary that is not on PATH.
- Functions newer than Excel 2007 (`XLOOKUP`, `IFS`, `TEXTJOIN`, `MAXIFS`, `STDEV.S`...) are stored with
  the `_xlfn.` prefix Excel needs. A `#NAME?` from `recalc` on such a function can mean the installed
  LibreOffice lacks it; Excel computes it on open.
- Dynamic-array functions that spill (`FILTER`, `SORT`, `UNIQUE`, `SEQUENCE`) are not supported: write
  per-cell formulas instead.
