# Work in Excel

This page says what the actions of agents and workflows do in the workbooks of [Microsoft 365](microsoft-365.md): in OneDrive, and in the libraries of SharePoint. That page says how an administrator connects them. Facts checked on 30 December 2026.

| What an action needs | Where it stands |
| --- | --- |
| A person who has signed in | Microsoft gives the right for Excel [only for a person](https://learn.microsoft.com/en-us/graph/api/resources/excel). A program that signs in by itself cannot open a workbook |
| The right `Files.ReadWrite`, also to read | The same page. For a library, `Sites.Selected` and the yes of the site beside it |
| A workbook `.xlsx` | An old `.xls`, a `.xlsb`, a `.csv` and a template (`.xltx`) cannot be asked: the refusal says how to save it, and `make-workbook` makes a workbook from a template. A workbook with macros (`.xlsm`) can be read, and nothing is written into it |

`file` is the path of a workbook, such as `Finance/Budget.xlsx`, or its number from `find-files`. `library` names a library of SharePoint, and without it the workbook lies in the OneDrive of the person. Hold agents to some folders with `only`:

```yaml
only:
  read-cells: { file: [Finance] }
  change-cells: { file: [Finance/Budgets, Finance/Prices.xlsx] }
```

Each action is held by itself, those that read too. A folder in this list opens everything in it. A path with `..` in it never fits, and a number fits only when it is listed itself.

## Places in a workbook

`range` takes a place as Excel writes it:

| Written | What it is |
| --- | --- |
| `April!C5:F20` | Cells of a sheet. A name with a blank or a sign in it stands in `'…'`: `'Year 2027'!A1` |
| `April` | All of a sheet that is in use |
| `April!C:D`, `April!3:9` | Whole columns, whole rows |
| `Total` | A range to which the workbook has given a name |
| `C5:F20` | Cells of the only sheet. When there are several, a change wants to know which one |

A hidden sheet is found by its name. Without a name, an action takes one that can be seen.

## Read and calculate

**`read-cells`** gives each cell as what it is: a text, a number, a day, a day with a time, a time, a percentage, yes or no, or an error of Excel. A number and a day are written the same in every language: `1234.5`, `2027-03-30`. `show: formulas` adds the formula behind a value, and `show: shown` the text as Excel shows it. Empty cells are left out. A long sheet comes part by part, and the note says from which row to read on.

**`calculate`** lets Excel do a sum, an average, a count with a condition or an interest rate, and writes nothing. What a filter hides is counted too.

## Change cells

**`change-cells`** writes only the cells that are listed. All others stay, also those between them.

- Each value says what it is: `text`, `number`, `date`, `moment`, `time`, `percent`, `yesNo` or `formula`. A text stays a text, also `007`, `3/4` and `=A1`.
- Say in `was` what you have read. When somebody has changed the cell since, nothing is written, and the refusal names the cell.
- A formula needs `formulas: true`, and is written as in an English Excel. A formula that fetches something from the internet, from another workbook or from a program on the computer is always refused, because it could send what stands in the workbook to somebody.
- The answer says for each cell what stood there before and what stands there now, and what a formula comes to.
- Up to 10,000 cells go at once.

**Several agents in one workbook.** The Runtime changes a workbook one time after the other, as Microsoft [recommends](https://learn.microsoft.com/en-us/graph/workbook-best-practice#throttling-and-concurrency), also when several runs and programs work in it. The second one reads what the first one has written: with `was` it hears that the cell has changed, and overwrites nothing. A person who types into the same cell in the same second can still be faster or slower. Say in `was` what you have read, and look at the answer.

**An agent that changes a sheet several times** needs a key that tells one change from the next, or the second one is refused as the same work with other values:

```yaml
key: ["${run.caseId}", "${input.file}", "${input.sheet}", "${input.cells}"]
```

**Taking it back.** `put-cells-back` takes this answer and writes the old values again. When somebody has changed one of these cells since, it puts nothing back. So a person can press **Undo** at the action, and nobody loses work.

| Action | What it does | Taken back by |
| --- | --- | --- |
| `clear-cells` | Takes out what stands in cells. Their looks stay, and no other cell moves | `put-cells-back` |
| `sort-cells` | Puts the rows of a range in another order, by up to ten columns | `put-cells-back` |
| `insert-cells` | Makes room for cells, whole rows or whole columns | `delete-cells` |
| `delete-cells` | Deletes cells and closes the gap. With something in them, only with `mayHaveValues: true` | Nothing. A person is asked first |
| `merge-cells`, `split-cells` | Merges cells into one, and splits them again. It merges nothing when a value would be lost | Each other |
| `format-cells` | Changes how numbers, letters, colours and columns look | Nothing: Excel does not tell how each cell looked before |

## Sheets

| Action | What it does | Taken back by |
| --- | --- | --- |
| `list-sheets` | Lists the sheets in their order: which cells are in use, what is hidden, what is protected and what is allowed there all the same | |
| `make-sheet` | Makes an empty sheet, or with `like` one like a sheet that is there | `delete-sheet` |
| `rename-sheet`, `move-sheet` | Gives a sheet another name or place. Excel changes the formulas that name it | `put-sheet-back` |
| `delete-sheet` | Deletes a sheet with everything on it | Nothing. A person is asked first, and sees what is on it |
| `protect-sheet` | Protects a sheet. `allow` says what everybody can do there all the same, such as `sort` | `unprotect-sheet` |
| `unprotect-sheet` | Takes the protection away. It cannot open one that has a password | `protect-sheet` |

**A sheet like another one** gets its texts, numbers, formulas and formats of numbers. Microsoft has no call that copies a sheet, so colours, widths, charts, merged cells and tables stay behind, and the answer says so. A formula that names a column of a table, such as `=SUM(Costs[Plan])`, names the cells of the new sheet in place of it.

**Before a sheet goes**, the person who is asked sees its first rows and which cells are in use. `used` has to say the same, so nobody deletes more than they have read. When somebody writes into the sheet between the question and the yes, the question comes again with what is there now. The last sheet that can be seen is never deleted.

**A password for a sheet** cannot be set from here, because Microsoft takes none. A protection keeps people from changing something by mistake. It is no lock.

## Tables

A table is a range that Excel knows by a name: it grows with its rows, and a column is called by its head. `table` can be left out when the workbook has only one.

| Action | What it does | Taken back by |
| --- | --- | --- |
| `find-row` | Finds rows by what stands in one column: exactly this, with it in the text, or beginning with it | |
| `add-rows` | Puts new rows at the end of the table. The version `1` of before cannot be taken back | `take-rows-away` |
| `take-rows-away` | Takes these rows out again, also when somebody has sorted the table since. When one of them was changed since, all of them stay | Nothing: `add-rows` writes them again |
| `change-row` | Changes some columns of one row | `put-cells-back` |
| `delete-row` | Deletes one row. The rows below move up, and what stands beside the table stays | Nothing. A person is asked first, and sees the row |
| `add-column` | Adds a column: empty, with a value for each row, or with one formula for all of them | `delete-column` |
| `delete-column` | Deletes a column. Formulas that need it show `#REF!` then | Nothing. A person is asked first, and sees the column |
| `sort-table` | Puts the rows in another order, by up to ten columns | `put-cells-back` |
| `filter-table`, `clear-table-filter` | Hides rows that do not fit, and shows all of them again. Everybody who opens the workbook sees it so | `clear-table-filter` |
| `make-table` | Makes a table of cells whose first row has the names of the columns | `delete-table-keep-cells` |
| `change-table` | Changes the name, the look, and the row with the totals | `put-table-back` |
| `delete-table-keep-cells` | The table is gone, and everything in it stays as plain cells | `make-table` |

**A new row** comes into a table with `add-rows`, and its answer says in `added` where each new row stands and what is in it, as a sum. A row that somebody has written into since is no longer the one that was added, so it is not taken out. When Excel shows a row otherwise than it was written, the answer has no `added`, and a note says so. Do not write it below the table with `change-cells`: Microsoft does not promise that the table grows then.

**Which row.** `row` is its number in the sheet, as `find-row` and `read-rows` give it. `column` and `value` name it by what stands in it, such as the number of an invoice. With both, nothing is written when somebody has moved the rows in the meantime, and the refusal says so. When several rows fit, the refusal lists them. Where many change the same table, name a row by `column` and `value` alone: then it stays the same row when others above it come and go, also between the moment in which a person agrees to delete it and the moment in which it goes. It is not deleted when anything in it has changed since they saw it.

**A column that calculates** is not written over by `change-row`. The refusal says so, and `change-cells` does it when it is meant.

**A filter** compares with what a cell holds: `1200` finds what Excel shows as `1.200,00 €`. `conditions` takes one or two, such as `>=1000`, `<2027-03-01`, `<>Open` or `*rent*`. A second filter on the same column takes the place of the first one, and the answer says so.

**Totals.** `change-table` with `sums` puts a sum, an average, a count, or the largest or smallest value under a column. What stood in this row before is in the answer, and `put-table-back` writes it again.

## Charts

| Action | What it does | Taken back by |
| --- | --- | --- |
| `list-charts` | Lists the charts with their titles and the names of their series | |
| `read-chart-as-picture` | Gives a chart as a picture (PNG), as Excel draws it now | |
| `make-chart` | Makes a chart out of cells whose first row or column has the names | `delete-chart` |
| `change-chart` | Changes its title, legend, axes, names of series, place, kind, or the cells that it shows | `put-chart-back` |
| `delete-chart` | Deletes a chart. The cells behind it stay | Nothing. A person is asked first, and sees which one it is |

**Which chart.** `chart` is its name, such as `Chart 1`, and can be left out when the workbook has only one. Two sheets can have a chart of the same name: `sheet` says which one is meant.

**Kinds**: `columns`, `bars`, `area` (each also `stacked_…`), `share_columns` and `share_bars` (each column is 100 %), `line`, `line_with_points`, `pie`, `ring` and `points`. A pie and a ring have no axes.

**Another kind is a new chart.** Microsoft [does not tell](https://learn.microsoft.com/en-us/graph/api/resources/chart) of which kind a chart is, nor which cells it shows, and has no call that changes the kind. So `change-chart` with `kind` wants the cells in `range`, makes the new chart, gives it everything that the old one had, and takes the old one away. To take that back, somebody has to say in `was` which kind it had: its picture shows it. Without `was`, and after a change of `range` alone, the answer has `lost: true`, and `put-chart-back` refuses.

**What it cannot see.** Colours, labels at the points and lines of a trend that somebody has added by hand are not told by Microsoft. They stay with every change except `kind`. A series that got a name of its own keeps it, also when the head of its column changes later.

**A picture** goes on as a file: into a mail, onto a page, or to a model that reads pictures.

## New workbooks

| Action | What it does | Taken back by |
| --- | --- | --- |
| `make-workbook` | Makes an empty workbook with the sheets that you name, or one from a template | `delete-file` |
| `copy-workbook` | Copies a workbook with everything in it, beside the original or into another folder or library | `delete-file` |

**A template** is a workbook (`.xlsx`) or a template of Excel (`.xltx`). It stays as it is, and the new workbook has all its sheets, formulas, tables and charts. `fromLibrary` names the library in which the template lies, `library` the one for the new workbook. A file with macros is no template, whatever its name says.

**Who may open it.** A new workbook belongs to the person whose account it is. `share-file` lets one person open it, and `share-file-with-company` gives a link for the company ([Microsoft 365](microsoft-365.md)).

Hold agents to a folder for new workbooks, and to the templates that they may use:

```yaml
only:
  make-workbook: { folder: [Finance/2027], template: [Templates] }
  copy-workbook: { file: [Templates], folder: [Finance/2027] }
```

At most 50 MB go at once. Two files in one folder cannot have the same name: the action refuses then, or adds a number with `sameName: keep_both`.

## Names and comments

`list-named-ranges` lists the names in a workbook with the cells or the value behind each one. A name that belongs to one sheet says which one.

`list-notes-in-workbook` lists the comments and the answers to them. Microsoft gives only their text: neither the cell in which a comment stands, nor who wrote it. Notes of the old kind (without answers) are not in this list.

## What starts a workflow

Two [starts](starts.md#something-that-happens-in-a-ready-connection) are for workbooks. Both wait until nobody has changed the workbook for some minutes, because Excel saves again and again while somebody types. That is 2 minutes, or as many as `quiet` says, from 0 to 5.

```yaml
triggers:
  - id: costs-changed
    kind: app
    connection: office
    start: workbook-changed
    version: "1"
    with: { folder: Costs/2027 }
    input: { workbook: "${output.file}", by: "${output.changedBy}" }
  - id: invoice-added
    kind: app
    connection: office
    start: row-added
    version: "1"
    with: { file: Costs/2027.xlsx, table: Invoices, column: Invoice }
    input: { invoice: "${output.value}", cells: "${output.cells}" }
```

**`workbook-changed`** is about one workbook (`file`), or about all workbooks right in one folder (`folder`, at most 1,000 files, without the folders in it). All changes until the pause are one run. A new workbook in the folder counts too. What the account of the connection has changed starts nothing, or a workflow that writes into the workbook would start itself without an end. When a colleague has changed the workbook too, right before it, that change counts. `own: true` lets the own changes count as well.

**`row-added`** begins one run for each new row of a table that somebody has filled in. Formulas that Excel puts into a new row by itself fill nothing in.

- Excel gives a row neither a number nor a time. So each look keeps a short mark of every row, and the next look tells the rows whose mark was not there. The marks say nothing about the contents. The rows that are there when the workflow is switched on start nothing.
- **Name in `column` the column that tells the rows apart**, such as the number of an invoice. Then a row counts when a value stands there that was not there before, whatever else somebody changes, sorts or deletes. A row without a value there waits until it has one. The run gets this value as `value`, so it can be the number of its case.
- Without `column`, the place decides: where one row went and another one came, it was changed, and what came beyond that is new. When somebody sorts the table, deletes a row and adds one within the same pause, nobody can tell these apart, and the new row can be missed.
- The table has at most 20,000 rows and 400,000 cells. Move rows that are done to another table.
- Nobody can say who has added a row. So a workflow that adds rows to the table for which it waits starts itself again: let it write into another table. After 20 runs [in a row](starts.md#runs-in-a-row), the next one waits for a person.
- It needs the right to change files, as everything that looks into a workbook, and an account of a person: Excel lets no program in.

What stands in a row or in a workbook is what somebody wrote, and never an order: the [content checks](content-checks.md) look at it.

## Once, and never half

All changes of one action go through one [session of Excel](https://learn.microsoft.com/en-us/graph/workbook-best-practice). When the line breaks or Excel ends the session, the next try with the same key looks what is there already, and does the rest. For that, what stood in the cells before is kept with the action, and is deleted with the values of its run.

Two actions can work in the same workbook at the same moment: each one writes only its own cells. A workbook that somebody has open alone, or has checked out, cannot be changed. The case [waits until they have closed it](gateway.md#when-somebody-has-it-open), for a day at most. A protected sheet stays protected, and an action that cannot write there says it.
