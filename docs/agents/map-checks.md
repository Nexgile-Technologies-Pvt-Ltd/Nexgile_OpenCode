# The checks of the business map

A person who gets 400 drafts approves them without reading. Before anybody reads them, the checks therefore hold each entry of the [business map](business-map.md) against the data itself: is this field really the key, does this link find its other side, does anybody still write into this table? What is wrong stands beside the entry, with the numbers and the keys of a few rows.

The code is in `packages/agent-ontology/src/checks`. No model takes part, and no check changes data.

## What is asked

| Entry | Check | It fails when |
| --- | --- | --- |
| An object | `table` | the table or a column is not there, or a column holds something of another sort than the field |
| | `key` | two rows have the same key, a part of the key is empty, or there is no key |
| | `fields` | a field is empty that the entry says always holds something |
| | `age` | never. It says when the newest row is older than a year |
| A link | `partner` | less than 90% of the rows with a value find their other side |
| | `how many` | a row finds several partners, and the entry says that there is one |

A check that passes can still say something. These are for the person who reads the entry:

- a field that is empty in 90% of the rows or more;
- two fields that say the same in every row;
- the rows of a link that find no partner, when they are 10% or fewer. Then the link is right, and these rows are wrong;
- a table without a new row for more than a year. An archive is old on purpose, so nothing is said about it.

Three results are possible: `passed`, `failed` and `not_run`. **`not_run` is not a pass.** A table without rows, a table that the account may not read, a database that does not answer: nobody knows then, and the note says why.

## What it means for the state

`recordChecks` writes the results beside the entry, with the digest of the content that was checked.

- A draft becomes `tested` when every check has passed, and stays a draft otherwise.
- An entry that was changed while the checks ran keeps what it had.
- An entry without a source stays a draft, whatever the data says.
- An approved entry stays approved. What the checks say about it is for its owner.

## What leaves the database

Numbers, the names of columns, and of a wrong row its key: `3 of 1,200 rows find no partner, such as id "7"`. For a link, the value that finds no partner is shown too, because it says what is wrong.

**Personal data stays where it is.** A field is personal when a person has marked it, when its name says so (`email`, `iban`, `birth_date`), or when a link compares it with such a field. `boss` says nothing about a person until a link says that it holds the address of a colleague. A key that is personal is not shown either. Then the note says only how many rows there are.

## What it costs the database

- Of a table with more than 200,000 rows, a sample of its pages is read, and of any table at most 50,001 rows. The note says so. The newest row is looked for in the whole table, because it is seldom in a sample.
- Two entries are checked at the same time.
- The database ends a query after 10 seconds. The check then tries once with 1,000 rows.
- One entry gets 30 seconds. After that it is `not_run`, and the next one is checked.
- After three entries in a row without a connection, the others are `not_run` at once.

## How sure it is

The made-up company Stockly has eight mistakes that another person planted and wrote down before (`STOCKLY_WRONG` in `infra/dev/fake-business/stockly.ts`). All eight are found, with the right numbers, and nothing else is reported. `packages/agent-runtime/src/ontology-checks/__tests__/stockly.integration.ts` holds it. `odd.integration.ts` beside it has the tables that a careless query trips over.

PostgreSQL and SQL Server answer the same questions the same way. `bun run test:sqlserver` asks them on a real SQL Server.

## Not there yet

Rules, reads and actions, the command `nexgile-agents map check`, the report about a whole process, and the results in Studio come with the next parts of [#1391](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1391).
