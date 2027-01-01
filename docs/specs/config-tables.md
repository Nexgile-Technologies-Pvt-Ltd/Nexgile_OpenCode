# Configuration tables as sources

The code of an old system often says "read the limit from `T_LIMITS`", and the limit itself is a row of that table. Until
somebody looks at the row, a rule such as "orders above 5,000 euros are held" is half known. A small table of settings can
be exported, imported here, and one of its cells be the source of a requirement (DBR-2). The rule then says its number, the
table, the row and the day of the export. When a later export has another number, the rules that rest on it are among the
[sources to check](sources.md#sources-to-check), and no other rule is.

**Nexgile never opens your database.** A person who may runs a query there and uploads the result.

| | Needs |
| --- | --- |
| Import a table, import it again, remove it | an Editor, Admin or Owner of the project |
| Name a cell as a source, or take it away | who may [add a source](sources.md#who-may-do-what), with a role on the project |
| See the tables, their rows and what changed | everyone with a role on the project |

A person a single document is shared with sees that there is a source, and not what it says.

The states of your **feature flags** are such a table too, with a page of their own: [feature-flags.md](feature-flags.md). So is the plan of
your **night batch**, as a scheduler has it: [batch-jobs.md](batch-jobs.md).

## Which tables

Open **Design** and press **Open configuration tables**. Below the imported tables stand **Tables that the code reads like
settings**, for one repository at a time. They come from the code graph of the project's agent
([code-graph.md](../cloud/code-graph.md)), so the agent has to be awake: **Start the agent** when it sleeps. A table is
listed when

- the code reads it and never changes it,
- or the code reads it, and its name is that of settings (`T_LIMITS`, `TAX_RATES`, `APP_CONFIG`) or its columns are: a name
  and a value, a limit or a rate with the day from which it holds, or several of them,
- or no code here reads it, and both its name and its columns are those of settings.

A table with a column that says whose a row is (`CUSTOMER_ID`, `ORDER_NO`), a log and an archive are not listed: they hold
data. Nor is a view, whose rows are those of its tables, nor what belongs to the database itself, such as `SYSIBM.SYSDUMMY1` or its catalogue. The list is a help and not a check. You can import any small table, also one that is not in it.

Each entry says why it is there, where the code makes and reads the table, and has a query to copy. Columns whose names
sound like a person's data or like a password are not in the query; the line under it names them.

The links between code and tables come from SQL and PL/SQL files, from SQL that stands in COBOL programs and in the strings of Java,
Kotlin, Groovy, C#, Go, Python, TypeScript and JavaScript programs, from the mapper files and annotations of MyBatis, and from the calls
of jOOQ. The changelogs of Liquibase make tables as scripts do. A table that Hibernate
keeps for a class of Java or Kotlin (`@Entity`) is listed too, with the class's fields as its columns: its repositories read and
change it, although no SQL says so. So is a table that **Entity Framework** keeps for a class of C#, with the class's properties as its
columns ([how it is found](code-uses.md)); such a table is never said to be unchanged, because an object may be changed far from where it
is read. Of a class of another language that stands for a table, such as one of Django, only the SQL beside it
counts, so nothing is said of whether the code changes the table. Nor is a table that a program of jOOQ hands on, for what is done with it stands elsewhere. Where a program puts the
name of the table together, the table may be missing. MyBatis Generator writes an
`insert` and an `update` for every table, used or not: with it a table counts as changed, and its name or its columns have to say that it
holds settings.

## Import a table

1. Run the query and save the result as **CSV** or as an **Excel workbook** (`.xlsx`), with the names of the columns in the first
   row. In a CSV file, commas, semicolons or tabs may stand between the values. **Do not open the file in a spreadsheet on the way**: it
   drops the zeros in front of `00471`, makes a day of `1/2` and keeps 15 digits of a long number. Only the last one can be seen
   afterwards, and the page names those columns.
2. Press **Import a table** and choose the file. Nothing is stored yet. The page shows every column with its first values,
   and what was found in it.
3. Say what the table is called in the database, which system it is from, and **the day of the export**: a rule says of
   which day its number is.
4. Check the columns that **tell the rows apart**. They are chosen for you, the fewest that do. A row is found again by their
   values in the next import, so choose the ones that stay the same: the customer type and the country, not the number.
5. Press **Import**. The file itself is not kept.

| | At most |
| --- | --- |
| Rows of a table | 5,000. A larger one is refused: it holds data, not settings. Export only the rows you need. |
| Columns | 100, five of which tell the rows apart |
| One value | 1,000 characters |
| File | 5 MB |
| Tables of a project | 200 |
| Files read for one person | 20 a minute |

### Personal data and secrets

**A column with personal data or secrets is left out before anything is stored**, by the same rules as in knowledge files
([personal-data.md](personal-data.md)):

- A column with names, email addresses, phone numbers and so on is left out. When your organisation lets people decide, you can
  store it all the same and say why. Everybody who can open the project reads the reason, so it may hold no personal data
  itself.
- A column of passwords, tokens or keys is always left out.
- A single such value in another column, such as a phone number in a note, is stored as a mark.
- In a table of names and values, the value beside a name such as `SMTP_PASSWORD` is stored as a mark, also when the value
  sounds like such a name itself (`password`, `my-secret-1`). A number, a day and a yes or no stay. So does what says where the
  setting holds, such as a region that other settings of the table have too.

The page of the table names the columns that were left out, without their values.

## Rest a rule on a row

Put the cursor into the requirement, press **Add source** and choose **A row of a configuration table**. Choose the table, find
the row by one of its values, and choose the column with the value the rule rests on. The section **Sources** then shows the
row, the value and the day of the export, with a link to the table.

An agent does the same with a suggestion: it finds the row with the tool `read_config_tables` ([mcp.md](mcp.md#read_config_tables)) and names it as the
source of what it writes. The value it names must be the one in the table, otherwise the suggestion is refused. The skill
[Reverse engineering](reverse-engineering.md) names the tables that hold settings when it plans the work, asks for their
export, and writes a rule from the code and the row together, each as a source of its own.

## When the values change

Open the table and press **Import again** with a newer export. The columns that were left out stay left out, and the
columns that tell the rows apart are the ones of the first import. The page says which rows were added, changed or are gone, and how many requirements rest
on a value that is another one now.

| In the new export | Here |
| --- | --- |
| another value in the cell | **The export of … has another value**: a source to check, with both values and their days |
| the same number written in another way (`5000` and `5000.00`) | nothing |
| the row has moved, or other cells of it changed | nothing |
| the row or the column is not there | **… no longer has this row or column**: a source to check, with the last value |
| the old value is back | the entry goes away by itself |

What a person can do on **Sources to check** is the same as with a file: **Still right** (the value of now becomes the source),
**Ask the agent for a change**, **Reopen and change**, and **Remove the source** for a row that is gone. Accepting a change that names
the value of now closes the entry, for a place names each cell once. The same people are
told ([sources.md](sources.md#sources-to-check)). Approved versions of a document keep the value they were approved with.

An export of an earlier day than the last one is refused. When two people import at the same moment, the second is told that the table changed, and
nothing of the first is lost.

**Remove** takes the table and its rows away. Requirements keep the value they were written with, say that the table was
removed, and later changes are not seen. Import a table of the same name and system again to go on.

## When something is wrong

| The page says | What to do |
| --- | --- |
| "The table has … rows, and 5,000 is the most" | Export only the rows that hold settings, with a `where`. |
| "These rows of the file are the same in the columns that tell the rows apart" | Choose one more column. The numbers are the rows of the file, the heading being row 1. |
| "Only one column was found" | The file has another character between its values. Save it with commas, semicolons or tabs. |
| "A spreadsheet has rounded numbers of more than 15 digits" | Export the table again, and choose that file without opening it first. |
| "This is neither a CSV nor an Excel file" | Save it as `.csv` or `.xlsx`. |
| "This Excel file has a password" | Open it in Excel, take the password out (**File**, **Info**, **Protect Workbook**), save it and choose it again. |
| "The column … tells the rows of this table apart, but it is not in this file" | Export it with that column. To choose other columns, remove the table and import it anew. |
| "This project has a table of this name from this system already" | Open it and press **Import again** there. |
| "The project's agent is asleep" | Press **Start the agent**. Importing works without it. |

## In a repository

An export to a repository leaves these sources out ([repository.md](repository.md)): others may read the repository, and the
values stay in Nexgile.

## API

| Route | |
| --- | --- |
| `GET /api/v1/orgs/:orgId/spec-projects/:projectId/config-tables` | the tables, each with its day, its rows and how many requirements rest on it; `allowed` (`import`, `remove`) |
| `POST …/config-tables/check` | `{ file: { name, content }, sheet?, tableId? }` with the file as base64: what it holds and what would be left out. Stores nothing |
| `POST …/config-tables` | `{ file, sheet?, name, system?, key, leaveOut, keepReason?, takenOn }`; `Idempotency-Key` |
| `GET …/config-tables/:tableId` | 100 rows from `offset`, those with `search`, and the imports with the rows they changed |
| `POST …/config-tables/:tableId/imports` | the same without `name`, `system` and `key`, and with the `version` that was seen; 409 `conflict`, `changed_meanwhile`, when there is a newer one |
| `DELETE …/config-tables/:tableId` | removes it |
| `GET …/config-tables/candidates?repository=…` | the tables that the code reads like settings, or why there is no answer |
| `GET …/config-tables/:tableId/flags`, `…/reads` | of a list of feature flags ([feature-flags.md](feature-flags.md#api)) |
| `GET …/config-tables/:tableId/jobs`, `…/jobs/code`, `POST …/jobs/document`, `…/jobs/measurements` | of a plan of batch jobs ([batch-jobs.md](batch-jobs.md#api)) |

These take a session, not an API token. A refused file is 422 `config_table_refused` with `details.reason`: `unreadable`, `old_excel`,
`no_sheet`, `empty`, `no_rows`, `one_column`, `too_many_rows`, `too_many_columns`, `too_large`, `cell_too_long`, `column_twice`,
`column_unknown`, `nothing_left`, `key_missing`, `key_empty`, `key_not_unique`, `must_leave_out`, `reason_missing`, `reason_personal`, `older`, `future`.

A cell becomes a source with `POST /api/v1/orgs/:orgId/documents/:documentId/sources` and the target `{ "kind": "config_row",
"tableId": "…", "key": ["NEW", "DE"], "column": "LIMIT_VALUE" }`. A refused one is 422 `source_refused` with
`details.problem`: `config_table_not_found`, `config_row_not_found`, `config_column_not_found`, `config_value_differs`.

## For operators

- **What is stored**: `config_tables`, `config_table_versions`, `config_table_rows` and `requirement_source_config_rows`
  ([database.md](../cloud/database.md), migration `0289_config_tables.sql`). Only the rows of the last import are kept; which rows
  an import changed, of the last ten; when each import was, of the last 100.
- **Values are never logged**, and no audit entry has one. An entry says the table's id, the number of rows, of columns left out and of sources
  that changed.
- **The kill switch** is `specs.config_tables` ([kill-switches.md](../runbooks/kill-switches.md#specsconfig_tables)). While it is off the pages say so, nothing is imported, the
  agent's tool is gone, and the sources stay as they are.
