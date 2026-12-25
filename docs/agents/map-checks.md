# The checks of the business map

A person who gets 400 drafts approves them without reading. Before anybody reads them, the checks therefore hold each entry of the [business map](business-map.md) against what is really there: is this field the key, does this link find its other side, does this rule say the same as people did? What is wrong stands beside the entry, with the numbers and the keys of a few rows.

Objects and links are held against the rows of their database, rules against settled cases of the past. [`nexgile-agents map check`](command-line.md#check-the-business-map) does it for a package in a folder.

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
| A rule | `rule` | it cannot be evaluated, because a field, an expression or a row of its table is wrong |
| | `cases` | a past case gets no answer: no row of its table fits, several do, or an expression cannot be worked out |
| | `decisions` | people decided something else in more than 10% of the cases. Only when the file says what they decided |
| | `other rules` | another rule says something else about the same case |

A check that passes can still say something. These are for the person who reads the entry:

- a field that is empty in 90% of the rows or more;
- two fields that say the same in every row;
- the rows of a link that find no partner, when they are 10% or fewer. Then the link is right, and these rows are wrong;
- a table without a new row for more than a year. An archive is old on purpose, so nothing is said about it;
- how often a rule says yes and how often no, or how often each of its few words comes;
- a rule that says the same to every case, and rows of its table that decided none. Then the cases do not show whether they are right.

Three results are possible: `passed`, `failed` and `not_run`. **`not_run` is not a pass.** A table without rows, a table that the account may not read, a database that does not answer, a rule for which no past case has what it needs, a rule that a person decides: nobody knows then, and the note says why.

## The past cases of a rule

One file serves all rules: CSV or JSON, with one case in each row, at most 10,000. It is read like the [past cases for tests](make-tests.md).

- **A column belongs to a field when it has its name**, whatever the capitals, spaces and signs in it are: `Paid by` is `paidBy`. When a field that the rule needs has no column, the rule is `not_run` and the note names the field.
- **A column with the name of a field of the output** holds what a person decided. Yes and no, a few fixed words, whole numbers, amounts and days are compared. A free text is not: two people write one reason in two ways.
- **A column called `date`, `day` or `decided at`** says when. The rule is asked as on that day, and the newest cases are taken. The first day of the rule does not matter here, because a new draft would have no past case.
- **200 cases** are tried for each rule. Without a day they come from the whole file. A row that cannot be read is left out and counted.

**Two rules contradict each other** when both decide a field of the same name, one of them needs nothing that the other does not know, and they give one case two answers: "up to 500 euros" and "up to 300 euros in Germany". A limit and a country alone are two conditions, and both can hold. A draft that is wrong is no news about a rule that somebody has approved, so only the draft gets the note.

## What it means for the state

`recordChecks` writes the results beside the entry, with the digest of the content that was checked.

- A draft becomes `tested` when every check has passed, and stays a draft otherwise.
- An entry that was changed while the checks ran keeps what it had.
- An entry without a source stays a draft, whatever the data says.
- An approved entry stays approved. What the checks say about it is for its owner.

## What leaves the database

Numbers, the names of columns, and of a wrong row its key: `3 of 1,200 rows find no partner, such as id "7"`. For a link, the value that finds no partner is shown too, because it says what is wrong. `examples: false` (`--without-examples`) leaves out both.

Of a file with past cases, the notes name the numbers of rows and what the rule and the person decided. They never name what went in.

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

Reads and actions, the report about a whole process, and the results in Studio come with the next parts of [#1391](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1391).
