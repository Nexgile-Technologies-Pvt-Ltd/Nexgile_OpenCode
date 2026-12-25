# Decision tables in Studio

A rule of the [business map](business-map.md) can decide with a table: each row says when it fits, and what the result is then. The view
**Tables** of a project lists these rules, and each of them opens as a table that works like a spreadsheet:
`/o/<organisation>/studio/projects/<project>/tables?rule=<id>`. With `&row=<id>`, the address leads to a row. The entry of the rule in the
business map leads there too.

The code is in `apps/web/src/studio/tables`. What a cell means, what the check finds and how two changes go together is in
`packages/agent-spec/src/tables`, which works without a browser. How a rule is written in its file is in
[the package format](package-format.md#rules), and how a run evaluates it in [Expressions](expressions.md#decision-tables).

## What a cell says

| A cell | Fits |
| --- | --- |
| `any`, `*` or `-` | everything |
| `DE` | this value |
| `DE, AT, CH` | one of these. Numbers with a comma stand between semicolons |
| `not (DE, AT)`, `!= DE` | everything else |
| `>= 1000 and < 5000`, `[1000, 5000)`, `1000 to 5000` | from one end to the other. A round bracket leaves the end out |
| `${input.amount} > ${input.limit}` | what the expression says. One without `${` begins with `expr:` |
| `"any"` | in quotation marks: exactly this text |

- **An empty condition is a mistake** until somebody says `any`. A person who forgot a cell and a person who meant "everything" look the
  same otherwise. **Write "any" into them** fills all of them at once.
- **What can mean two things is asked and never guessed.** `1.234` is more than a thousand in Germany and a little more than one in England,
  and `3/4/2027` is a day in March or in April. The page asks once for the whole table. Before that it looks at the other cells of the same
  paste: a table with `1.234,50` in it is written the German way, and one with `12/31/2027` the American way.
- **A formula stays a text.** `=1+1` from a spreadsheet is the text `=1+1`. Nothing calculates it, here or in a run.
- A result that is a list is written with commas between its values. A text with a comma in it stands in quotation marks:
  `ann, "Lee, Jo"`.

## Two ways to read a table

- **Exactly one row has to fit** (`fits: one`): when two rows fit a case, a run stops and names both.
- **The first row that fits** (`fits: first`): the rows are read from the top.

The last line, **In all other cases**, is the `otherwise` of the rule.

## What the check finds

The check runs beside the page after each change, for the table as it stands there.

| The check found | What it means |
| --- | --- |
| Cells that are not right yet | A cell that nobody can read, or a value that the field does not have. Only these keep the table from being saved |
| Cases that no row fits | With one case as an example. **Add a row for it** makes the row that is missing, and the person writes its result |
| Rows that overlap | Two rows fit the same case. Said only for "exactly one row", with an example |
| Rows that never decide | Nothing fits the row, or the rows above decide all its cases |
| Written in two ways | `DE` and `Germany`, or `Österreich` and `Oesterreich`, in one column. A run compares texts letter by letter |

The answers are exact, also at the edges: `[1000, 5000)` and `[5000, …)` leave out nothing and share nothing. An amount has up to six digits
after the point, so between "at most 4999.99" and "at least 5000.00" there is a hole, and `< 5000` closes it. A condition that calculates
with other fields is not judged, and the page says so. A table that is too tangled to be judged in a few seconds gets the findings up to
there, and the page says that there may be more.

A table with 500 rows and 8 conditions is checked in less than half a second. A table can have 1,000 rows
(`PACKAGE_LIMITS`), and only the rows in sight are drawn.

## The keyboard

| Key | What it does |
| --- | --- |
| a letter | writes over the cell. For a field with fixed values, the first letters are enough |
| F2, or a double click | changes the text of the cell |
| Enter, Shift+Enter | down, up. After Tab, Enter goes to the first cell that was written in this row, one row down |
| Tab, Shift+Tab | to the right, to the left |
| Escape | takes back what was typed. **Escape and then Tab leaves the table** |
| arrows, Home, End, Page Up, Page Down, with Ctrl to the edge | another cell. With Shift, more cells are chosen |
| Delete | empties the chosen cells |
| Ctrl+C, Ctrl+X, Ctrl+V | the chosen cells, also from and to a spreadsheet |
| Ctrl+D | writes the first chosen cell into the cells below |
| Alt+Up, Alt+Down | moves the chosen rows |
| Ctrl+Z, Ctrl+Y | takes back, and does again |
| Ctrl+S | saves |

Writing into the empty line below the rows makes a new row. A paste with more lines than rows makes the rows that are missing. When the first
line of a paste has the names of the columns, the columns are found by their names. **Copy the table** gives the whole table with this line,
so that it can go into a spreadsheet and come back.

## Rows have a name

Each row has an id, such as `middle`, which stands beside its number and stays the same when rows move. A run says which row decided, the
[changes between two versions](compare-versions.md) name the row, and a [test](test-sets.md) can ask for it. A new row is called `row-1`,
`row-2` and so on. Another name for a row is written in the file.

The page changes rows. The inputs and the results of a rule, which are the columns, are changed in [the file](code-editor.md) or by
[the assistant](assistant.md).

## Trying a table

**Try it** says what the table on the page decides, also before it is saved: for values that somebody types, or for the settled cases of a
[test set](test-sets.md) of this rule. The row that decides is marked. A case that comes out in another way than people decided says so.
Locked cases are not shown here, because nobody should fit a table to them.

## Saving

- Saving makes a new version of the project, as in [the code](code-editor.md#changing-and-saving). Only the lines of the file that say
  something else are different, and comments stay.
- **An approved rule becomes a draft when its table changes**, and its owner [approves it again](map-review.md).
- When two people changed different cells, both changes hold, also in the same row. When both changed the same cell, the page shows what the
  other person wrote, and asks.
- What is not saved stays in this browser, as with [the text of a file](code-editor.md#nothing-is-lost).
- Everybody who may read the project can read, copy and try a table. Changing it needs the right `studio.package.edit`.

## What it does not do

The page reads and writes no files of the DMN standard. A table comes from a spreadsheet and goes into one through the clipboard.
