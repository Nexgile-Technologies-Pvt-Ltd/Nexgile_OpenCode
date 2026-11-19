# Sheet artifacts (`sheet`)

A `sheet` artifact is a table people sort, filter and calculate with: a budget, a simple tracker, a list of records, a small model. It opens as an editable grid with formulas, and exports to XLSX and CSV.

A spreadsheet that belongs in the person's project (data a program reads) is a file, not an artifact; an Excel file the person asks for by name is made with the Office file tools (`xlsx-tool`, at an absolute path), not as a sheet: the app shows it under your answer and previews it. Offer Save as artifact afterwards in one line at most.

## Content format

Sheet JSON, the same shape as the app's `spreadsheet` block (see `~/.nexgile/docs/data-tables.md`): a `filename`, a `sheetName`, `columns` with `key`, `label` and `type` (`text`, `number`, `currency`, `percent`, `date`, `boolean`), and `rows` of values. A cell whose value is a string starting with `=` is a formula (`"=SUM(C2:C13)"`).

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
