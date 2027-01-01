# Keys that are written differently

The CRM calls a customer `C-004711`, the ERP calls the same one `0000004711`, and Support writes `c4711`. Without a rule no row of the one finds its partner in the other: in a try with 5 million rows, not a single one did. With the right [key rule](company-map-words.md#sources-and-keys) all of them do.

Nexgile finds that rule by itself out of the keys, and proves it on both tables before anybody reads it. This page says what it finds, what it refuses, and what it asks the sources for. The code is in `packages/agent-ontology/src/across`.

## What a key rule is

A key rule is a short list of steps that make the common key out of the key of one source:

| Step | `C-004711/01` becomes |
| --- | --- |
| take a text off in front, `C-` | `004711/01` |
| take a text off at the end, `/01` | `C-004711` |
| only what stands before a sign, `/` | `C-004711` |
| only what stands after a sign, `-` | `004711/01` |
| only letters and digits | `C00471101` |
| only digits | `00471101` |
| capitals | the same |
| no zeros in front | the same here, and `4711` out of `004711` |

A key that is made of two columns is put together first, in an order and with a sign between them (`1000` and `4711` become `1000-4711`). A column that says the same in every row, such as the client of an SAP system, is left out.

Each source of a thing has a rule of its own, and all of them come to the same common key: "take "C-" off, no zeros in front" for the CRM, "no zeros in front" for the ERP. There is no other kind of step, and no pattern that somebody writes as a text, because the same rule has to give the same key in every kind of database.

## What you read about it

> 870 of 900 keys of CRM (97%) find a partner in ERP, 30 find none.
> 870 of 1,000 keys of ERP (87%) find a partner in CRM, 130 find none.
> CRM: 3 rows of 903 have no key.

Three made-up examples stand beside it. They have the shape of the real keys, and none of them is a key of your sources.

These sentences can follow:

- **Not every key was compared, but the same part on both sides.** More than 10,000 keys on one side. The part is the same customers on both sides, so the percentages hold for the whole.
- **ERP is very large.** From 20 million rows on, a part of a million rows is asked. Then only one direction is said: that a customer has no order in a part of the orders says nothing.
- **The numbers of both sides follow one another without gaps.** Both count 1, 2, 3 and so on, so most keys find a partner whatever they mean. Customers and suppliers of two systems can look like this. Other signs have to show that they are the same.
- **CRM writes its keys in 2 ways, and each needs a rule of its own.** Since a certain day the keys look different. The sentence names the day when a column says when each row was made.

## When no rule is proposed

| What is said | What it means |
| --- | --- |
| The rule that fits best is refused: it makes 3 keys of CRM the same as another one | `007` and `7` are two customers there, and would become one. Zeros in front mean something in this source |
| The keys have one more digit at their end, which is worked out of the others | A check digit. Take a column without it, if the source has one |
| No key rule makes the keys meet | They are not the same things, or one of the two needs a list that says who is who. Is there none, records are [matched by name and address](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2443) |
| There are too few keys to see a rule in them | Fewer than 5 |
| The tables are large, and their keys have nothing at their end that tells them apart | No part could be taken that is the same on both sides |
| … could not be looked at | The source did not answer, was too slow, or its account may not read the table. The other sources go on |

## What the sources are asked

- **It only reads.** Each statement is one `SELECT`, and an account that may only read is enough. In Cowork each one goes through the same check of statements as a question that somebody types, so a hidden column cannot be a key.
- **At most 10,000 keys of each side** leave their database. They are compared in memory and are gone afterwards: no key stands in the result, in an error or in a log.
- **Each table is read at most three times**: to count, to see what its keys look like, and for the keys. Two tables with a million rows take between 3 and 8 seconds together, on PostgreSQL, MySQL and SQL Server on a laptop.
- **The limits of the connection hold**, such as its seconds for one question. What goes over them gets the sentence "could not be looked at", and no half answer.
- A text with more than 200 letters is no key. It is counted, and stays where it is.

It was tried with PostgreSQL, MySQL, MariaDB, SQL Server and Oracle, and with made-up Snowflake, BigQuery, Databricks and Redshift.

## For whoever changes it

| File | What is in it |
| --- | --- |
| `shape.ts`, `candidates.ts` | What the keys of a column look like, and which rules are worth a try |
| `tried.ts`, `find-rule.ts` | The rule with the most partners for the fewest steps, and why one is refused |
| `keys.ts`, `sql.ts` | The questions to a source, for each kind of database |
| `slice.ts`, `meet.ts` | The same part of two large tables, and the counts for it |
| `split.ts`, `examples.ts`, `say.ts` | Two rules for two times, made-up examples, sentences |

Tests: 25 pairs of columns and 1,000 made by chance with a known rule (`bun test ./packages/agent-ontology/src/across`), the same on real databases (`packages/agent-runtime/src/ontology-checks/__tests__/key-rules-tests.ts`, [how to start them](../agents/databases.md)), and the statement check (`apps/platform-api/src/data-connections/statement/__tests__/key-rules.test.ts`).
