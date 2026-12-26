# Sheet artifacts (`sheet`)

A `sheet` artifact is a table people sort, filter and calculate with: a budget, a simple tracker, a list of records, a small model. It opens as an editable grid with formulas, and exports to XLSX and CSV.

A spreadsheet that belongs in the person's project (data a program reads) is a file, not an artifact; an Excel file the person asks for by name is made with the Office file tools (`xlsx-tool`, at an absolute path), not as a sheet: the app shows it under your answer and previews it. Offer Save as artifact afterwards in one line at most.

## Content format

JSON with one or more sheets; each cell is keyed by its A1 address:

```json
{
  "sheets": [
    {
      "name": "Budget",
      "cells": {
        "A1": { "v": "Category" }, "B1": { "v": "Amount (USD)" },
        "A2": { "v": "Rent" },     "B2": { "v": 1200, "fmt": "currency" },
        "A3": { "v": "Food" },     "B3": { "v": 450, "fmt": "currency" },
        "A4": { "v": "Total" },    "B4": { "f": "SUM(B2:B3)", "fmt": "currency" }
      },
      "colWidths": { "A": 160, "B": 120 },
      "frozen": { "rows": 1, "cols": 0 }
    }
  ]
}
```

- `v` is a number, text, `true`/`false` or `null`; `f` is a formula without the `=`; `fmt` is `general` (leave `fmt` out: also for counts and other whole numbers), `number` (always two decimals), `currency` (US dollars; for other money add its ISO code, `{"v": 1200, "fmt": "currency", "cur": "EUR"}`), `percent` (0.12 shows 12%), `date` (a serial day number, or write the cell as `"2026-11-19"` with an edit) or `text`.
- Functions: `SUM`, `AVERAGE`, `MIN`, `MAX`, `COUNT`, `COUNTA`, `IF`, `AND`, `OR`, `ROUND`, `ABS`, `CONCAT`, `TODAY`; ranges (`B2:B10`), other sheets (`Inputs!B2`, `'Q1 plan'!C3`), `+ - * / ^ &` and comparisons. Errors show in the cell: `#REF!`, `#DIV/0!`, `#NAME?`, `#VALUE!`, and `#CIRC!` for a circular reference. `COUNT` counts numbers only; names and ids need `COUNTA`. The answer to each write lists what the formulas show (`formulas`): take the numbers you name from there.
- `colWidths` are pixels by column letter; `frozen.rows` keeps header rows in view.

## Changing a sheet

Change cells, never rewrite the whole sheet: `update_artifact` with `edits` whose `old` is the cell and `new` what a person would type there:

```json
{ "id": "…", "base": 3, "changeNote": "Rent to 1,250", "edits": [
  { "old": "cells.B2", "new": "1250" },
  { "old": "cells.A5", "new": "Savings" },
  { "old": "cells.B5", "new": "=B4*10%" },
  { "old": "Inputs!cells.B1", "new": "" }
] }
```

`""` clears a cell (its format stays); `{"v": 1250, "fmt": "currency"}` sets a cell exactly. `read_artifact` lists each cell with its computed value. The person edits the grid too, and each of their edits is a version: read before you change it.

## Rules

- **Formulas, not numbers you worked out**: totals, ratios and growth are formulas so the sheet stays right when someone edits an input.
- **Inputs apart from results**: assumptions (a rate, a target) in their own labelled rows that formulas refer to.
- **Every column has a type and a clear label** with its unit ("Cost (USD)", "Duration (days)").
- **One header row**, no merged cells, one record per row, so the sheet sorts and filters.
- **A total row at the bottom** where totals make sense, labelled "Total".
- **Real data or clearly marked examples**; never invent the person's figures.

## Examples

### 1. A trip budget

Columns Item, Category, Planned (USD), Actual (USD), Difference (`=D2-C2`); rows for flights, hotel, food and transport; a Total row with `=SUM(…)` under each money column.

### 2. A hiring tracker

Columns Candidate, Role, Stage (badge), Next step, Date (date), Owner; one row per candidate; sorted by Date.

### 3. A pricing model

An inputs block (Seats, Price per seat, Annual discount %) and a results block (Monthly revenue `=B2*B3`, Annual revenue `=B5*12*(1-B4)`), with each result's formula referring to the input cells.
