# Moving data

When a new system replaces an old one, its data moves too: many records, some of them wrong. The rules that clean them
are requirements, and someone has to sign that the old and the new system agree. A spec made from the **Data
migration** template holds the mapping of the fields, the cleaning rules and the counts and sums that must match, and
its page holds the **rehearsals** that show whether they do (RPL-2, #1038). Nexgile does not move the data, and it
never holds a record of it: only names of fields, rules, counts and sums.

## Start one

In **New spec**, choose **Data migration** under **Start from**. It is a feature spec (Requirements-First) with the same
three documents as any other, and more sections:

| Document | What the template asks for |
|---|---|
| `requirements.md` | what moves and what does not, the history that moves and the cut-off date, the cleaning rules, the checks that must hold, personal data and its deletion, who signs |
| `design.md` | the mapping, the order of the run, the rehearsals, the cut-over and the way back |
| `tasks.md` | the steps every migration has |

The three texts are templates like any other: a project's or the organisation's Admins change them under
**Settings**, **Templates** ([templates](templates.md#the-templates)). The tables' column names are what Nexgile looks
for, so keep them.

A spec that exists becomes one that moves data when its requirements get a table with the columns of
[the checks that must hold](#the-checks-that-must-hold), and stops being one when the table is taken out. The page of
such a spec shows **Rehearsals** above its documents.

## The mapping

A table in the design, one row for each field, with these columns:

| Old table and field | New table and field | Type | Rule | Example | Wrong values |
|---|---|---|---|---|---|
| `cust.mail` | `customers.email` | `varchar(200) → varchar(120)` | As it is | | Longer than 120: left empty, and listed |
| `cust.fax` | | `varchar(30)` | Does not move | | |
| `cust.flag3` | `?` | `char(1)` | `?` | | |

- An old field that does not move has no new field, and a **Rule** that says why. Old fields that are joined into one
  new field are in one row, separated by commas.
- **Type** is the old type, an arrow (`→`, `->` or `to`) and the new type, with `required` when the new field may not be
  empty.
- `?` in **New table and field** or in **Rule** marks what is not decided yet.
- The mapping may be split over several tables, such as one for each old table. They are read as one.

The **Checks** panel says what is wrong with it ([checks](checks.md#what-is-checked)):

| Finding | Code | Severity |
|---|---|---|
| Two rows fill the same new field | `MIGRATION_TARGET_TWICE` | error |
| A required new field without an old field and without a rule | `MIGRATION_NO_SOURCE` | error |
| An old field without a new one and without a rule, or a row marked `?` | `MIGRATION_UNDECIDED` | warning |
| The new type holds less than the old one | `MIGRATION_SHORTER_TYPE` | warning; info once **Wrong values** says what happens to a value that does not fit |

Types are compared by what they hold: text by its length, numbers by their digits before and after the point, dates
and times by their parts. A type Nexgile does not know is not compared.

## Cleaning rules

A cleaning rule is an acceptance criterion like any other: "WHEN a customer has no country THEN THE migration SHALL set
the country of the invoice address, and list the record." A rehearsal can say how many records each criterion rejected.

## The checks that must hold

A table in the requirements, one row for each count or sum that must be the same in both systems:

| Check | Old count or sum | New count or sum | Allowed difference | Reason |
|---|---|---|---|---|
| Number of customers | rows of `cust` | rows of `customers` | 0 | |
| Sum of the invoices of 2026 | `inv.amt` of 2026 | `invoices.total` of 2026 | 0.01 | rounded in the old system |

- **Allowed difference** is a number such as `0.01`. When it is empty, no difference is allowed. When it is not a number,
  none is allowed either, and the Checks panel says so (`MIGRATION_CHECK_DIFFERENCE`).
- Two rows with the same name count once (`MIGRATION_CHECK_TWICE`). A rehearsal holds the values of at most 500 checks
  (`MIGRATION_CHECKS_MANY`).

## Rehearsals

Run the migration on a copy, count both systems, and press **Enter a rehearsal** on the spec's page: the day it ran, how
many records it moved, how long it took, the two values of each check, and how many records each cleaning rule rejected.

- **Numbers** are written out with a point: `1234.50`, without thousands separators. They are compared digit by digit,
  never rounded: a sum that is 0.01 off does not hold, and holds once the table allows 0.01.
- **Import a table** fills in the form from a CSV file or an Excel workbook (`.xlsx`) with the columns `check,old,new` or
  `rule,rejected`. The browser reads the file and does not upload it. A file with any other column is refused: a rehearsal takes no records.
- The page shows the last three rehearsals side by side with their duration, and older ones with **Show older**. A check
  without values does not hold.
- A rehearsal is compared with the checks as the requirements say them now. A check added later has no values in an
  earlier rehearsal, so it does not hold there. Values of a check that was taken out are shown below the table.
- The person who entered a rehearsal can delete it, and so can the project's Admins and Owners, until the spec's last
  phase is approved. A rehearsal is never edited: delete it and enter it again.
- A spec keeps at most 100 rehearsals. A copy of the project does not take them along.

## Ask for a rehearsal before the approval

In the spec's approval policy, **The last document needs a rehearsal in which every check held** refuses the last approval
while no rehearsal is entered, or while a check did not hold in the latest one (the one of the latest day, then the last
entered). The Approve dialog says which. The policy can be set only on a spec that moves data. It is off until an Admin
turns it on ([approvals](approvals.md#who-may-approve)).

## Let the agent draft it

Attach the list of the old tables to a question in **Ask the agent** and choose the skill **Data migration mapping** with
`/`. When the design does not list the new tables yet, say where they are, such as a folder of the code. The agent
suggests the mapping at the end of the design, with every field the documents do not settle marked `?`, and the checks
at the end of the requirements: a count for each table, sums of money by year, open items and samples.
Attach the structure only (tables, columns and types), never an extract of records
([skills](skills.md#data-migration-mapping)). A chat takes no `.sql` file: save the `CREATE TABLE` statements as a `.txt` file first.

## Who may do what

| | Viewer, Commenter | Editor | Admin, Owner |
|---|---|---|---|
| See the rehearsals | yes | yes | yes |
| Enter one | | yes | yes |
| Delete one | | their own | any |
| Change the approval policy | | | yes |

The project's activity and the audit log say that a rehearsal was entered or deleted, with how many checks it had and how
many did not hold, never a name or a value. While `specs.data_migration` is off, the template is not offered and
rehearsals cannot be entered or deleted; everything else stays ([kill switches](../runbooks/kill-switches.md)).
