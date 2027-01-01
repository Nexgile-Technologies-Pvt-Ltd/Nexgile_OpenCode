# Keys that are written differently

The CRM calls a customer `C-004711`, the ERP calls the same one `0000004711`, and Support writes `c4711`. Without a rule no row of the one finds its partner in the other: in a try with 5 million rows, not a single one did. With the right [key rule](company-map-words.md#sources-and-keys) all of them do.

Nexgile finds that rule by itself out of the keys, and proves it on both tables before anybody reads it. This page says what it finds, what it refuses, and what it asks the sources for. Which tables are the same thing at all is the page [The same things in several systems](company-map-same-things.md). The code is in `packages/agent-ontology/src/across`.

## What a key rule is

A key rule says what is done with the key of one source until it is the common key. It is the [key rule of the map](../agents/package-format.md#key-rules), so what is found can go into the file of a thing as it is. These are the parts that Nexgile looks for, in the order in which they are done:

| Part | `C-004711/01` becomes |
| --- | --- |
| small letters as capital ones (`capitals`) | the same here, and `C4711` out of `c4711` |
| take a text off in front (`strip: "C-"`) | `004711/01` |
| take a text off at the end (`strip_end: "/01"`) | `C-004711` |
| only what stands behind a sign (`after: "-"`) | `004711/01` |
| only what stands before a sign (`before: "/"`) | `C-004711` |
| only digits, or only letters and digits (`only`) | `00471101` or `C00471101` |
| no zeros in front (`zeros: none`) | the same here, and `4711` out of `004711` |

A key that is made of two columns gets a rule for each of them, and is put together with a sign between them: `1000` and `0000004711` become `1000-4711` (`join: "-"`). Where the other source writes `1000-0000004711`, the column is filled up with zeros instead (`zeros: 10`). A column that says the same in every row, such as the client of an SAP system, is left out.

Each source of a thing has a rule of its own, and all of them come to the same common key: "take "C-" off, no zeros in front" for the CRM, "no zeros in front" for the ERP. A fixed table of values (`values`) is never proposed, because nobody can see in the keys that `HAMBURG` is the plant `1000`. A person writes it.

## On the page of a thing

Open a thing in the map, such as the customer. Below its card, "Where it lies, and how its key is read" has one line for each source: the table and its key, which source leads, and its rule in words. Press **Try the rules** and type a key as it stands in each source: `C-004711` for the CRM, `0000004711` for the ERP. Beside each one stands the key that counts, and below the table whether they are found as one. What you type stays in your browser: nobody asks a source, and nothing is kept. For what the sources really hold, there is [the check](#is-it-still-right).

## What you read about it

> 870 of 900 keys of CRM (97%) find a partner in ERP, 30 find none.
> 870 of 1,000 keys of ERP (87%) find a partner in CRM, 130 find none.
> CRM: 3 rows of 903 have no key.

Three made-up examples stand beside it. They have the shape of the real keys, and none of them is a key of your sources.

These sentences can follow:

- **Not every key was compared, but the same part on both sides.** More than 10,000 keys on one side. The part is the same customers on both sides, so the percentages hold for the whole. When one side is small beside the other, such as 1,800 claims beside 430,000 orders, the part is made for the keys of the small one: about 200 of them, and every order that one of these could mean.
- **ERP is very large.** From 20 million rows on, a part of a million rows is asked. Then only one direction is said: that a customer has no order in a part of the orders says nothing.
- **The numbers of both sides follow one another without gaps.** Both count 1, 2, 3 and so on, so most keys find a partner whatever they mean. Customers and suppliers of two systems can look like this. Other signs have to show that they are the same.
- **CRM writes its keys in 2 ways, and each needs a rule of its own.** Since a certain day the keys look different. The sentence names the day when a column says when each row was made.

## Is it still right?

Once a rule stands in the map, [`nexgile-agents map check`](../agents/map-checks.md#a-thing-in-several-sources) counts again with that rule, and writes "tested" with the day beside the thing, or what is wrong. It looks for no other rule then.

Cowork counts it again each night by itself. When far fewer keys find their partner than before, the map says so: [when keys find no partner any more](company-map-changes.md#when-keys-find-no-partner-any-more).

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
- **Each table is read at most five times**: to count, to see what its keys look like, and for the keys. Where many keys of a large table end alike, up to two times more, each time for fewer of them. Where there are more than 10,000 keys, the database itself then counts for all of its rows whether the rule makes two keys one: first whether all keys look alike, which is quick, and only where they do not, with the rule on each of them. Only the count comes back. Two tables with a million rows each take between 4 and 11 seconds together, on PostgreSQL, MySQL and SQL Server on a laptop. With five million rows each it is 17 seconds on PostgreSQL. On MySQL one question can then take longer than the limit of the connection where the key has no index.
- **The limits of the connection hold**, such as its seconds for one question. What goes over them gets the sentence "could not be looked at", and no half answer. Where a connection gives only 1,000 rows in one answer, fewer keys than that are compared, and the evidence says how many.
- **In the name of one person.** In Cowork somebody has to be named who asks. Each question then goes the way that a typed one goes: their right to the connection, closed tables, hidden columns, the limit of the day and the record of questions. A column that is hidden, or shown in part, can be no key. In the record the question stands without its values, because they can be keys of customers.
- A text with more than 200 letters is no key. It is counted, and stays where it is.
- A day is a key, written as `2026-12-31`, whatever the system calls it. In Oracle a day has an hour too: a row whose day has one counts as a row without a key.

It was tried with PostgreSQL, MySQL, MariaDB, SQL Server and Oracle, and with made-up Snowflake, BigQuery, Databricks and Redshift.

## For whoever changes it

| File | What is in it |
| --- | --- |
| `shape.ts`, `candidates.ts` | What the keys of a column look like, and which rules are worth a try |
| `tried.ts`, `find-rule.ts` | The rule with the most partners that says the least, and why one is refused |
| `keys.ts`, `sql.ts` | The questions to a source, for each kind of database |
| `slice.ts`, `meet.ts` | The same part of two large tables, and the counts for it |
| `apps/platform-api/src/company-map/across/source.ts` | A source as one person may ask it |
| `packages/agent-ontology/src/checks/things.ts` and `links-across.ts` | The check of a thing, and of a link that leads to one, with the rules that the map says |
| `split.ts`, `examples.ts`, `say.ts` | Two rules for two times, made-up examples, sentences |

Tests: 25 pairs of columns and 1,000 made by chance with a known rule (`bun test ./packages/agent-ontology/src/across`), the same on real databases (`packages/agent-runtime/src/ontology-checks/__tests__/key-rules-tests.ts`, [how to start them](../agents/databases.md)), and the statement check (`apps/platform-api/src/data-connections/statement/__tests__/key-rules.test.ts`). The way to a warehouse takes one text and no values beside it: `withValues` in `apps/platform-api/src/data-connections/statement/values.ts` writes them in, and a sign that nobody sees in hexadecimal digits, because the statement check refuses it otherwise.
