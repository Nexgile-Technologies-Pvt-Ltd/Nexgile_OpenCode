# Decision tables in Studio

A rule of the [business map](business-map.md) can decide with a table: each row says when it fits, and what the result is then. The view
**Tables** of a project lists these rules, and each of them opens as a table that works like a spreadsheet:
`/o/<organisation>/studio/projects/<project>/tables?rule=<id>`. With `&row=<id>`, the address leads to a row. The entry of the rule in the
business map leads there too.

The code is in `apps/web/src/studio/tables`. What a cell means, what the check finds and how two changes go together is in
`packages/agent-spec/src/tables`, which works without a browser. How a rule is written in its file is in
[the package format](package-format.md#rules), and how a run evaluates it in [Expressions](expressions.md#decision-tables).

## A new table

**New table** in the list asks for a title and for who says how it is decided: a person, a department or a document. The name of the file
comes from the title, and the project's owner is responsible for the rule until somebody else is written there. The table opens empty and asks
for its first column. It becomes a file when it is saved for the first time, which needs one result and one row.

- What is not saved stays in this browser, and the list of tables offers it again.
- When somebody else makes a rule with the same name meanwhile, nothing of theirs is written over: the page offers another name for the new
  table.

## Columns

A column is a condition (a field of the rule's `input`) or a result (a field of its `output`). **Add a column** puts a new one behind the
column with the focus. **Change the column**, or a double click on its head, changes what people call it, its name in the files, and what
can stand in it: a text, one of a few values, an amount, a whole number, a day, a day with a time, or yes or no.

| What changes | What happens |
| --- | --- |
| A new condition | It says `any` in every row, so the table decides as before. The steps that ask the rule have to give it: the check of the project names them |
| A new result | It is empty in every row, and the table can be saved when somebody has written it |
| Another title | Only the words change |
| Another name | With the same save, the new name goes into the conditions of the table that calculate with it, the steps of the workflows that ask the rule or read its result, and the tests of the rule. The page names them before |
| Another type | Each cell is read again. What the new type does not have is a mistake at its cell. Limits of the old type, such as the smallest amount, go |
| A column that goes | The page names the steps and tests that use it, and asks. They are not changed, and the check of the project names each of them afterwards |

- The cases of a [test set](test-sets.md) keep the column they were made with. The page names these sets.
- A type that this list does not have, such as a list of texts, stays as the file says it while the title or the name changes.
- A column that holds the currency of an amount can go when that amount is gone.

## What a cell says

| A cell | Fits |
| --- | --- |
| `any`, `*` or `-` | everything |
| `DE` | this value |
| `DE, AT, CH` | one of these. Numbers with a comma stand between semicolons |
| `not (DE, AT)`, `!= DE` | everything else |
| `>= 1000 and < 5000`, `[1000, 5000)`, `1000 to 5000` | from one end to the other. A round bracket leaves the end out |
| `${input.amount} > ${input.limit}` | what the expression says. One without `${` begins with `expr:` |
| `"any"`, `„any“`, `« any »` | in quotation marks of any kind: this text. In straight ones it counts with every sign in it |

- **An empty condition is a mistake** until somebody says `any`. A person who forgot a cell and a person who meant "everything" look the
  same otherwise. **Write "any" into them** fills all of them at once.
- **What can mean two things is asked and never guessed.** `1.234` is more than a thousand in Germany and a little more than one in England,
  and `3/4/2027` is a day in March or in April. The page asks once for the whole table. Before that it looks at the other cells of the same
  paste: a table with `1.234,50` in it is written the German way, and one with `12/31/2027` the American way.
- **A cell means what a person sees in it.** Word, a web page and a PDF put signs into a text that nobody sees, and blanks of another width.
  A cell is read without them: `DE` is `DE`, wherever it comes from. Whoever means such a sign puts the text in straight quotation marks.
  In a file that came another way, [the check refuses them](checks.md#unseen_sign).
- **A number and a day are what they look like, on any keyboard.** `１２．５` from a Japanese keyboard and `١٢٫٥` from an Arabic one are 12.5,
  and `2027年4月3日` is that day. A text keeps the signs that somebody wrote.
- **A formula stays a text.** `=1+1` from a spreadsheet is the text `=1+1`. Nothing calculates it, here or in a run.
- A result that is a list is written with commas between its values. A text with a comma in it stands in quotation marks:
  `ann, "Lee, Jo"`.
- **Quotation marks count at the beginning of a value.** In `12" pipe, 19" rack` they stand for inches, and there are two values.

## When several rows fit

A case can fit several rows, and that is not always a mistake: a delay can count because it is long, because many orders wait, and because the
customer is a key account. **When several rows fit** above the table says what comes out then. These are all hit policies of the DMN standard,
with its words in brackets:

| In the list | `fits` in the file | What comes out |
| --- | --- | --- |
| One row fits, and two are an error (UNIQUE) | `one` | What the row says. When two rows fit a case, a run stops and names both |
| Several fit, and all give the same (ANY) | `any` | What they say. When they say different things, a run stops and names them |
| The upper row wins (FIRST) | `first` | What the first row that fits says |
| The most important answer wins (PRIORITY) | `priority` | What the row with the most important result says |
| A list of what they give (COLLECT) | `list` | One entry for each row that fits. Nobody should count on the order |
| Add up what they give (COLLECT, sum) | `sum` | One number |
| Count the rows that fit (COLLECT, count) | `count` | One whole number. The rows give nothing |
| The smallest value, the largest value (COLLECT, min and max) | `smallest`, `largest` | One number or one day |
| A list, in the order of the rows (RULE ORDER) | `list_by_row` | One entry for each row that fits, the upper row first |
| A list, the most important answer first (OUTPUT ORDER) | `list_by_priority` | One entry for each row that fits, the most important first |

- **The most important first.** With PRIORITY and OUTPUT ORDER, a card above the table lists the values of a result, and buttons move them up
  and down. With several results, the one further left counts first. A value that a row gives and the list does not have is a mistake. Two
  rows with the same place in this order may both fit when they give the same.
- **A list has a name of its own**, because the rule gives the list and a row gives one entry of it. The line above the table says the name,
  and changes it together with the steps and tests that use it. Of a table with one result the entries are plain values, and of one with
  several results they have the names of the columns.
- **Another way can change what the rule gives**: a list where there was one value. The page names the steps and tests that read the result.
- **When no row fits**, a list is empty, and a sum and a count are 0. The smallest and the largest value are missing. With the other ways, a
  run stops. The last line, **In all other cases**, is the `otherwise` of the rule and says something else, such as one entry of a list.
- **Amounts are added up in one currency.** When the rows that fit give amounts in two currencies, a run stops and names both. Nobody
  calculates one into the other.

What a run records says each row that had a part in the result, and what it gave ([The record](record.md)).

This stands behind the switch `studio.gaps.flw`. Without it, the page offers "Exactly one row has to fit" and "The first row that fits", as
before. A table with another way keeps it, also there.

## What the check finds

The check runs beside the page after each change, for the table as it stands there.

| The check found | What it means |
| --- | --- |
| Cells that are not right yet | A cell that nobody can read, or a value that the field does not have. Only these keep the table from being saved |
| Cases that no row fits | With one case as an example. **Add a row for it** makes the row that is missing, and the person writes its result. Of a list, a sum and a count this is a hint and no warning: the page says what comes out then |
| Rows that overlap | Two rows fit the same case, with an example. Said for "one row fits". Said for "all give the same" when the two give different things, and for "the most important answer wins" when the two are equally important and give different things |
| Rows that never decide | Nothing fits the row, or the rows above decide all its cases, or more important rows do. With the ways that take every row, only a row that nothing fits is named |
| An order that is not whole | A row gives a value that nobody said how important it is |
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

**What is copied is the same in the spreadsheet.** The copy says for each cell whether it is a number or a text, because a spreadsheet guesses
otherwise: it makes `123` of the code `00123`, a day of `3/4`, `100000` of `1E5`, and calculates a cell that begins with `=`. A number is a
number there in every country, so that it can be sorted and added up, and is shown with the comma or the point of that computer. Two things
to know:

- `4.50` can come back as `4.5`. It is the same amount.
- A number with three decimals, such as `1.234`, comes back from a German spreadsheet as `1,234`. That can mean two things, so the page asks.

With a finger, a tap chooses a cell and a second tap changes its text. A tap on the number of a row chooses the row. **Paste here** does what
Ctrl+V does, from the chosen cell on; the browser may ask first.

## Rows have a name

Each row has an id, such as `middle`, which stands beside its number and stays the same when rows move. A run says which row decided, the
[changes between two versions](compare-versions.md) name the row, and a [test](test-sets.md) can ask for it. A new row is called `row-1`,
`row-2` and so on. **Give the row another name**, or a double click on the row's head, changes it. The tests that say which row decides get
the new name with the same save, and the page names them before. Runs of the past keep the name that the row had then.

## Trying a table

**Try it** says what the table on the page decides, also before it is saved: for values that somebody types, or for the settled cases of a
[test set](test-sets.md) of this rule. The row that decides is marked. When several rows have a part in the result, each of them is marked and
named with what it gives, as in "Row 1: 10 + Row 3: 20 = 30 points", and a click on one leads to it. A case that comes out in another way than people decided says so.
Locked cases are not shown here, because nobody should fit a table to them.

## Saving

- Saving makes a new version of the project, as in [the code](code-editor.md#changing-and-saving). Only the lines of the file that say
  something else are different, and comments stay.
- **An approved rule becomes a draft when its table changes**, and its owner [approves it again](map-review.md).
- When two people changed different cells, both changes hold, also in the same row. When both changed the same cell, the page shows what the
  other person wrote, and asks. When both changed the same column, or gave one row two names, what the other person wrote holds, and the page
  says for which.
- What is not saved stays in this browser, as with [the text of a file](code-editor.md#nothing-is-lost).
- Everybody who may read the project can read, copy and try a table. Changing it needs the right `studio.package.edit`.

## Variants for a region, a customer or a plan

The same rule often holds in ten countries with small differences: Austria asks a person from 300 euros on, everybody else from 500. As ten
rules, a change for all of them is made ten times and forgotten once. So one table can have up to 200 variants. The rows of the table are the
**basis**, and a variant says only what is different.

```yaml
table:
  rows:
    - { id: small, when: { amount: { at_most: "500.00" } }, then: { decision: pay } }
    - { id: large, when: { amount: { more: "500.00" } }, then: { decision: ask, who: head of finance } }
  variants:
    by: customer.region
    of:
      - id: austria
        title: Austria
        values: [AT]
        cells:
          small: { when: { amount: { at_most: "300.00" } }, basis: { when: { amount: { at_most: "500.00" } } } }
          large: { when: { amount: { more: "300.00" } }, then: { who: head of Austria } }
        owner: role:austria-head
        state: approved
```

- **A field of the input chooses the variant** (`by`): `region`, or `customer.region` for a field inside another one. Each variant names its
  `values`, and one value has one variant. Large and small letters are the same, so `at` is Austria too.
- **When no variant has the value, or the value is missing, the basis decides.** With `when_none: refuse` the table decides nothing then, and
  the run says why (`no_variant`).
- **A variant changes single cells** (`cells`, by the id of the row), **has rows of its own** (`rows`, each `before` a row of the basis or at
  the end), **leaves rows out** (`without`), and can answer in another way when no row fits (`otherwise`).
- **What a variant does not say comes from the basis**, also after the basis has changed. `basis` in a cell keeps what the basis said when
  somebody wrote the own value. When the basis says something else now, [the check](checks.md#variant_holds_against_change) names the cell:
  the variant keeps its own value, and somebody looks whether it still holds.
- **The check looks at each variant as at a whole table.** A case that no row decides is named with its variant. What several variants have
  alike is said once. In a table with many variants it names twenty problems, the cases without a row first, and then says how many more
  there are and in which variants.
- A Runtime from before variants refuses a package that has them, and names the field `variants`. It never decides with the basis alone.
- **Each variant is checked as a whole table**: gaps, rows that fit the same case, and rows that can never decide are named with the variant.

### Each variant has its own approval

A variant has a `state` like an entry of the [business map](business-map.md), and an `owner` who can be somebody else than the owner of the
rule. **A variant that nobody has approved decides nothing.** The step fails with `rule_not_in_use` and says which variant it is. The basis
never decides in its place: it says what holds elsewhere, and somebody has said that it does not hold here. The other variants go on.

Whoever approves the rule decides which variants there are, by which field they are chosen, for which values each holds, and who approves it. What
is different inside of a variant is approved [by its own owner](map-review.md#a-variant-of-a-decision-table), who can approve nothing else.

### On the page of a table

**Variant** makes one: Studio asks for the field that chooses, the values, a name, and who approves it. A new variant begins as the basis is, or as
another variant. Beside the table stands the list of all of them with the number of differences, and it leads to each one.

- **A variant is shown as a whole table.** What is its own is marked, with the value of the basis beside it. Whoever types into a cell changes this
  variant alone. A cell that says the same as the basis again, also written in another way (`> 500` and `> 500.00`), belongs to the basis again.
  A deleted row is left out in this variant, and **Take it back in** brings it back.
- **A change of the basis reaches every variant that says nothing else there.** Where one does, the page lists the cell with what the basis said
  before and says now: **Look** goes there, one button keeps the own value, because it still holds, and one takes that of the basis in its place.
  Both buttons name the value. The table can be saved before somebody has looked, and the list stays. A row that goes out of the basis stays in a variant that says something about it, and the page asks
  whether it goes there too.
- The columns, their order, the names of the rows and how the rows decide are those of the basis, for all variants.
- **The row with the focus stands beside the table in all variants**, and **Compare two variants** lists what is different between any two of them.
- **Try it** begins with a value of the variant that is shown, and says which variant decided, with which row, and what the basis says to the same case.
- **What the check found** is about the shown variant as a whole table, and the list names every other variant in which it found something.
- One save takes all variants. A mistake in one of them is named with a way to it.
- When two people changed different variants, or one of them the basis, both changes hold. When both changed the same cell of a variant, its name,
  its values or its owner, the page asks as it does for the table.

### Taken in from Excel

Ten countries usually stand in a workbook already. **Take in from Excel** reads it (`.xlsx`, `.xlsm`, `.csv`, `.tsv` or `.txt`, up to 20 MB) in one
of two forms. Studio guesses which one it is, and you can say something else:

- **One sheet for each variant.** Each sheet is a whole table with the columns of this one, in any order. Titles may stand above it. The basis is the
  table on the page, or a sheet of the file that you choose; one that is called Basis, Base, Default or Standard is proposed. A line that begins with
  *Otherwise* says what holds in all other cases.
- **One column for each variant.** One sheet has a line for each row of the table, and beside it one column for each country. The values belong to one
  column of the table, such as the amount or the result. A column `id` with the names of the rows says which row a line is about, or the other
  columns of the table do. Without both, the first line is the first row, and the page says so. An empty cell is as in the basis.
  A title can stand above the names of the columns.

What the file says is laid over the basis, and only what is different becomes part of a variant:

- A row of a sheet is the row of the basis with the same `id`, or the one that is most alike. Lines that are more, and rows that are missing, are rows of
  the variant alone and rows that it leaves out.
- A number alone takes the place of the number in the basis: `300` where the basis says `<= 500.00` is `<= 300`.
- A column of the table that a sheet does not have is as in the basis.
- A variant that is there already, by its name, its id or one of its values, gets what the file says and keeps its name, its values and its owner.
  A new one is called as its sheet or its column. When no value of the field is called so, you choose the value.

Before anything is taken, you see each variant with what is different in it, the cells that the table cannot read (`about 300`, a formula without a
result), and the sheets, columns and lines that have no place in the table. You can leave single variants out. Taking them in is one step of the
table, so **Undo** takes all of it back, and nothing is saved before you save the table. The file is read in the browser and is not kept.

### One test for all variants

A test of a rule can run for several variants. The field that chooses the variant gets a value of each of them, and `but` says what is
expected in single ones:

```yaml
id: four-hundred-everywhere
title: 400 euros, in every country
rule: refund-by-country
input: { amount: "400.00" }
variants:
  in: all            # or a list: [basis, austria]
  but:
    austria: { output: ['${output.decision} == "ask"'] }
expect:
  output: ['${output.decision} == "pay"']
```

The test passes when every variant passes. The command line, the [report](test-report.md#variants-of-a-decision-table) and the page of a
release say in which variants it did not, with the reason for each.

### What the record says

`rule.decided` names the variant beside the row, or says that the basis decided. The page of the run and the page for the person about whom
was decided say it in words.

### In a DMN file

DMN has no variants. **Save as a DMN file** writes the basis and each variant as a whole table, so that another program can use one alone.
Studio marks each table with the variant and what is different in it, and puts them together again when it reads the file. When a table was
changed elsewhere, the cells that are different from the basis now become cells of the variant. A variant whose basis is gone from the file,
or whose columns are other ones now, becomes a table of its own, and the page says so. Who owns a variant and who approved it does not stand
in the file.

## Files of the DMN standard

**From a DMN file** opens the tables of a file (DMN 1.1 to 1.5, at most 40 MB). **Save as a DMN file** gives a table as DMN 1.3, which most
programs read. The code is in `packages/agent-spec/src/dmn`.

A rule that is read in part decides wrongly without a word. So nothing is guessed, and nothing is saved before a person has looked at it:

- The page first says what of the file is taken over and what is not. A table then opens like a new one that nobody has saved.
- **A cell that is not understood is empty**, which keeps the table from being saved until a person has written it. The words of the file
  stand in the note of its row.
- **A decision that no table here can say is left out as a whole**, with its name and the reason: a decision without a table, a function, a row
  with too few cells, a hit policy that the standard does not have, and a sum of texts or of two results at once.

| In the file | Here |
| --- | --- |
| `UNIQUE`, `ANY`, `FIRST`, `PRIORITY`, `RULE ORDER`, `OUTPUT ORDER` | the way with this name, see [When several rows fit](#when-several-rows-fit) |
| `COLLECT`, with `SUM`, `COUNT`, `MIN` or `MAX` | a list, the sum, how many rows fit, the smallest or the largest value |
| The values of a result (`outputValues`) of `PRIORITY` and `OUTPUT ORDER` | the order, the most important first |
| `"DE", "AT"`, `not("DE")`, `[1000..5000)`, `]1..5]`, `>= 18`, `date("2027-01-01")`, `-` | the same as a cell |
| `[1..5], > 9` | an expression that means the same |
| A name, `Applicant.Age` | an input with this name |
| A calculation as input, `income - costs` | an input: whoever asks the rule hands over the finished value. The page says so |
| Another decision as input | an input: a workflow asks for the other decision first. The page says so |
| The values that a column can have | a choice, or a smallest and a largest number |
| The default result | **In all other cases** |
| Functions, names in a cell, durations, times, `null`, an exponent, more than six digits after the point | not understood |

- **When no row fits, DMN gives nothing (`null`).** Here a list is empty, and a sum and a count are 0. What a row gives while the rows are only
  counted has no place here, so it stands in the note of the row, and the page says so.
- Without the switch `studio.gaps.flw`, only `UNIQUE`, `FIRST` and `ANY` are taken over, and `ANY` becomes the first row that fits.
- A file that is damaged, has a document type (`DOCTYPE`), or has letters that do not fit to what it says about itself is refused. Nothing
  that a file names is ever loaded.
- In a cell of another language than FEEL (`expressionLanguage`), only a plain value counts.
- **What Studio writes, it reads again as the same table**, with the names, the types, the names of the rows and their notes. A cell with a
  formula of Studio is marked with a language of its own: another program refuses such a file, and the page says so when it is saved.

What another program makes of a file of Studio was tried with 864 made-up tables and 20,000 cases, in KIE 8.44 (the engine of Drools) and
Camunda 7.24. Each file fits the schema of the standard. Wherever a row fits, KIE gives what Studio gives. Four things are worth knowing:

- **Names.** A name in DMN is part of a calculation, so it cannot have every sign. A table with the title `Discount (2027)` is the decision
  `Discount 2027` there, with the whole title as its `label`. An input has the name of its field, and a field that is called like a word of
  the language has a `_` in front: `_for`.
- **In all other cases.** KIE gives nothing at all when one of several results has no value there, and nothing for `COLLECT` without an
  operator. Camunda 7 does not know the default result. Give each result a value there, or write a last row without conditions and take
  the first row that fits.
- **No row fits a list.** `RULE ORDER` and `OUTPUT ORDER` give `null` in KIE, and an empty list here.
- **Camunda 7** knows neither `PRIORITY` nor `OUTPUT ORDER` and refuses the file, and it adds up no amounts of different currencies. Its
  columns of days hold moments, so **a cell with a day, such as `date("2027-01-01")`, fits nothing there**. A moment with its zone fits when
  the program hands over a `ZonedDateTime`.

## The library of the organisation

Who is a key account, or how much a late delivery counts, is often decided in several projects. Such a table is written once, in the library:
**Decision tables** on the start page of Studio, `/o/<organisation>/studio/decision-tables`, behind the [switch](new-parts.md)
`studio.gaps.flw`. The page is in `apps/web/src/studio/table-library`, the service in `apps/platform-api/src/studio/decision-tables`, and what
two versions have in common in `packages/agent-spec/src/library`.

### Put a table in

A table comes out of a project, where it has its tests and somebody has tried it. **Put it into the library** beside the table makes it version
1 there. The table in the project is a copy of it from then on: its file says `version: 1`, and nothing else in it changes, so an approval in the
business map stays.

**Every version waits until somebody else has looked at it**, an owner or an admin who did not write it. Before that no other project can take
it. Whoever is alone in an organisation approves their own. Refusing a version needs a reason, and its writer reads it on the page of the table.
Whoever may approve it and wrote nothing in it gets a message that it waits, once a day for each table, and its writers get one when somebody has
decided ([messages](../cloud/notifications.md)).

A table with a mistake does not go in, nor one that holds something like a password. A table keeps its name (the id of the rule) for good, and
the library has each name once.

### Take it, and take a newer one

**Take one from the library** on the page of the tables of a project shows what is there, and what the project would get. The project gets a copy,
so its workflows, its tests and its releases need nothing from outside. As every rule, it is approved in the project by whoever answers for it there.

**A newer version changes no project by itself.** Beside the table stands that one is there, and what it changes: "Version 5 is there: 1 row
changed." **See the difference** says which row, which steps use the table, which tests of the project would not pass any more, and what the check
would find then. **Take version 5** makes a new version of the project. Whoever answers for a table can do the same for each project on its page in
the library, which names the projects that are behind first. A [release](releases.md) says what it said when it was signed.

What a project says for itself stays in it: who answers for the rule there, from when it is valid, where it comes from, and whether it is approved.
What somebody decides about the rule in the [business map](business-map.md) leaves the number of the version in the file as it is.

### When a project has changed its copy

- The page says so. **Make it version 6 of the library** offers the change to all others. A copy that is behind has to take the newer version first
  (409 `older_copy`), so that nobody writes over what others have.
- When the project and the newer version changed different rows, columns or cells, both hold.
- When both changed the same place, a person says what holds: what the project says, or the table as it stands in the library.
- When the project has a table of its own with the same name, the one of the library takes its place only after a person has said so.

### Taken out of the library

The question says how many projects have it, also those that one does not see. Every project goes on with its copy, and says that the table is not in the library any more. When a new table gets the same name later, its versions go on after the greatest number that a project still has, so that no project takes the one for a newer version of the other. The versions there are gone for good. The project can
put its copy in again as a new table.

### Who may do what

| | |
| --- | --- |
| Read the library, see the difference in a project | every member (`studio.project.view`). A project that they do not see is neither named nor counted there. Only whoever may take the table out of the library is told how many more there are, and never which |
| Put a table in, write a version, take one, say who answers for it, take it out | `studio.package.edit`, and for a project the right to change this project |
| Approve or refuse a version | `studio.entry.approve`, and never somebody who wrote in it. A program can never do it ([Studio for programs](studio-for-programs.md)) |

The [audit log](../cloud/audit-log.md) has each version, each decision, each copy that a project took and each table that was taken out, without a word
of the table. The [export](../privacy/data-inventory.md) of the organisation has the tables whole.

1,000 tables in an organisation, each with its newest 50 versions and those that a project has ([Limits](../cloud/limits.md)).

## What it does not do


- A paste makes rows and no columns: a new table needs its columns first.
