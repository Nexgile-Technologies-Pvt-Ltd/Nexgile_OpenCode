# The business map

The business map says what an agent may know about a company: its **objects** (an invoice), the **links** between them (an invoice belongs to a customer), its **reads**, **rules** and **actions**, and the **numbers** that mean one thing for everybody, such as turnover ([questions about data](questions.md)). An **example** is a question whose answer was right, with its query. A machine drafts it from databases, service descriptions and documents. A person decides what an agent may use.

An organisation can keep one map for the whole company instead of one for each project: [the company map](../cloud/company-map.md). Its entries have the same kinds, the same four states and the same digest, and it uses the package that this page describes. The [list of words](../cloud/company-map-words.md) says what each word of this page is called on a screen.

This page describes `@nexgile/agent-ontology/entry` (ONT-1, #1387): one entry, its states, and how a new find meets a map that is there. The files of a package are in `packages/agent-spec/src/schema`; a link is a file and an entry of its own, so that approving an object does not approve a guessed link.

## Four states

| State | Meaning | An agent may |
| --- | --- | --- |
| `draft` | A machine or a person wrote it, with its source | do nothing with it |
| `tested` | The automatic checks passed for exactly this content | search and explain with it, marked as not approved |
| `approved` | The owner signed exactly this content | decide and act with it |
| `outdated` | The source changed, or the last day is over | do nothing with it, until the owner confirms |

All 16 ways from one state to another, and who may take each. The table in the code is `STATE_CHANGES`, and a test asks for every one of them.

| From, to | `draft` | `tested` | `approved` | `outdated` |
| --- | --- | --- | --- | --- |
| `draft` | anyone, with a change | the checks | the owner, and the approval says that nothing was checked | no: nobody uses a draft |
| `tested` | anyone, with a change; or a check that does not pass | the checks, again | the owner | the watch |
| `approved` | anyone, with a change; the approved version stays in use | no: a check does not take an approval back | the owner, again | the watch, or the owner |
| `outdated` | anyone, with a change | no: the owner confirms it | the owner | the watch or the owner; the first reason stays |

- **Only a person approves.** `approve` takes who decides, and refuses a program with `not_a_person`, whatever it calls itself. The person has to be the owner of the entry, or to have the owner's role now.
- **An approval holds for one content.** It carries the digest of the content that the person saw. Change one field, and the entry is a draft again; the approved content stays in use beside it (`inUse`) until somebody approves the new one.
- **The digest** (`entryDigest`) is the SHA-256 of `nexgile.agents/v1 <kind>`, a line break, and the content as JSON with sorted keys, without `state` and `approved`, and without the time at which a source was read. It is the same in Bun, in Node.js and in a browser.
- **`usable(entry, 'act', day)`** is the one question that a program asks before it uses an entry. It gives the approved content that holds on this day in the time zone of the area, or null.

## A new find

`mergeDrafts(map, finds, by, at)` joins what a machine found with the map:

| The place of the find | What happens |
| --- | --- |
| is new | a draft |
| belongs to a draft of the machine that nobody touched | the draft is written anew |
| belongs to something that a person wrote or approved | the find waits beside it as a proposal |
| belongs to an entry that a person took out | the entry stays out, and the find is noted |

The place is the kind of the source, which one, and where in it; for a document also the quoted words. The name does not count: "customer" in finance and in service are two entries, and `sameNames` shows them side by side. The same find twice changes nothing, and a proposal that somebody turned down comes back only when the source says something new.

No machine knows who answers for an entry and from when it holds. A person says both once for all finds: `mergeDrafts(map, finds, by, at, { owner, valid })`. They fill what a find does not say itself, in new entries and in drafts that nobody touched. A proposal says only what its source says, and `takeProposal` keeps the owner and the days that the entry has.

The same holds for a table that agents may be [asked about](questions.md): by which clock a day begins is said once for all of them (`time_zone`), and a table that has a clock keeps it. `takeProposal` keeps the rows of each role, the clock, the rights of each column and the words of people (`withKnown`), and what the page shows as the difference is without them.

Within one list, finds name each other by the ids that they wish for: an action its object, its way back and the read that checks it, a link its two ends. When the map gives an entry another id (`customer-2` for the customer of the second system), all of these follow. So a list gives each find of a kind an id of its own.

An id stays when the title changes. An entry that went leaves its id behind, so that an old approval never points to something else.

## What is open

A machine does not know everything. What it guessed, what only a person can answer and what a reviewer has to look at comes with the find as `open`, and stands beside the content in the map:

| Kind | Example |
| --- | --- |
| `guess` | "Cancel a refund" looks like the way back of "Book a refund", with the value and the reason |
| `question` | Who says yes before this happens? The draft leaves the field out, or holds the most careful value |
| `warning` | This `GET` has "cancel" in its path, so it may change something |

Each point has a `code` that stays the same, the `field` that it is about, a `risk` (`high`, `middle`, `low`) and its text. When a person writes the field, its points are answered and go. When the owner approves the entry, all go, because the owner saw them. They are no part of the digest.

## Drafts from a database

One command drafts objects and links from the tables that a person chose (ONT-2, #1388). Put the address of the database into an environment variable, with an account that may only read:

```sh
export ORDERS_DATABASE_URL='postgres://reader:…@db.example.com/orders'
bun run apps/agent-runtime/src/main.ts draft-map --database ORDERS_DATABASE_URL
bun run apps/agent-runtime/src/main.ts draft-map --database ORDERS_DATABASE_URL --tables 'sales.*' --out map.json
bun run apps/agent-runtime/src/main.ts draft-map --database ORDERS_DATABASE_URL --tables 'sales.*' --ask warehouse --out map.json   # people may ask questions about them
```

The first line lists the tables and reads nothing else. The second writes the map as JSON. When the file is there, the drafts join it, and what a person wrote stays. An address as an argument is refused, because it would stay in the history of the shell. It reads these databases:

| Database | From version | Address |
| --- | --- | --- |
| PostgreSQL | 13 | `postgres://reader:…@db.example.com/orders` |
| SQL Server | 2016 | `sqlserver://reader:…@db.example.com/orders`. It may end with `?instance=NAME`, or with `?trustServerCertificate=true` for a server whose certificate nobody signed; without it such a server is refused |
| Oracle | 19c | `oracle://reader:…@db.example.com/ORDERS`, with the name of the service at the end. No program of Oracle is needed |
| MySQL | 8.0 | `mysql://reader:…@db.example.com/orders` |
| MariaDB | 10.6 | `mariadb://reader:…@db.example.com/orders` |
| MongoDB | 4.4 | `mongodb://reader:…@db.example.com/orders`, or `mongodb+srv://…` for a cluster. `?authSource=orders` names the database in which the account was made. Only the program of the Runtime reads it, and `nexgile map draft` does not |

The last four are always asked for an encrypted connection with a certificate that this machine trusts. For the certificate of your company, set `NODE_EXTRA_CA_CERTS` to its PEM file. `?encrypt=false` is only for a database on the same machine. How to make an account that can only read is in [Databases](databases.md).

When the connection breaks, the same command goes on from `map.json.reading`, for 24 hours.

With `--models <file> --area <id>`, a model of the customer's own connection ([models.md](models.md)) gives titles and meanings. The command first says how many tokens and how much money that is about, and sends nothing without `--yes`. `--example-values` lets it read different values of columns that look like a list of choices.

In code, `@nexgile/agent-ontology/from-sql` does the work and imports no driver. `@nexgile/agent-runtime/connectors/sql` opens the connection.

```ts
const { reader, close } = openDatabase({ url, name: 'orders database' })!
const { tooMuch } = await reader.account()          // what this account may do beside reading, in sentences
const tables = await reader.list()                  // with the rows that the database believes they have
const drafts = await draftFromDatabase({ reader, tables: chosen, progress, save })
const { map } = await placeDrafts(before, reader, drafts, { kind: 'program', name: 'from-sql' }, now)
```

**Reading only.** Each query runs alone and is ended after 10 seconds. PostgreSQL, Oracle, MySQL and MariaDB hold its transaction to reading. SQL Server has no such transaction, so there the account decides: what it writes is taken back at the end of each query, no row is locked for others, and nothing more can be promised. For all of them, the reader says in sentences when the account may do more than read. The address of the database stands in no draft and in no message.

**No value of a row leaves the database** unless the area allows example values. To compare two columns, the database counts how many different values of one are in the other, and gives the numbers. With the setting, only columns that look like a list of choices give examples; those that look personal and free texts never do.

**A blank text is no value.** Many systems never write `null`: what nobody has filled in is a text without a letter there. It is not looked for on the other side of a link, it is no example, and a column that has one is no key. So a table gives the same drafts whether nothing or a blank stands in it.

**Objects.** Each table or view becomes one, with the names, types, checks and comments of its columns. A name that a field may not have is turned into one that it may, and `column` keeps the old one. A number with more than six digits behind the point, such as a coordinate, becomes a text with every digit, because an amount cannot hold it. Tables of programs, tables whose name says that nobody keeps them (`tmp_import`) and forgotten copies are named and get no draft. A copy is a table whose name says so and that looks like its original: `orders_bak_2019` has at least half of its columns from `orders`. A table with such a name and no original, such as `reasons_old`, gets a draft and a question. Without a declared key, columns that are different in each row are proposed; when there are none, the draft asks. Of more than 200 columns, the ones of keys and links and those that are always filled are kept, and the draft says what is missing.

**Choices.** When a check names every value that a column may hold (`status in ('open', 'paid')`), the field gets them as its choices, because a rule can then be tried with each. That needs a check that holds for every row and for the value itself. None come from one that compares something made of the column (`lower(status) in (…)`), that names what may not be there, or that was made without a look at the old rows (`not valid`, `with nocheck`), and none for a column of PostgreSQL that takes "Open" and "open" for one value (`citext`). SQL Server, MySQL and MariaDB do so with their usual settings: there the draft has the choices, and [a read gives the value as they write it](databases.md#prepare-a-sql-server-database).

**Tables that the account may not read.** The catalogue still tells their columns, types, keys and foreign keys. When a foreign key ties such a table to one that the account may read, it gets a draft of what the catalogue says, with the question whether agents need it: nobody has looked at a row of it. No link is guessed from its names, because no value can speak for it. The others are named and get no draft. An account that may read fewer tables than it may not was made for a part of the database, and then only those count to which a table of this part points. SQL Server, Oracle, MySQL and MariaDB show a table only to an account that has some right on it or on its schema.

**Links**, in this order:

| Found by | How | In the entry |
| --- | --- | --- |
| a foreign key | the database holds it | `method: key`, nothing open |
| names, then values | `customer_no`, `billing_customer_id`, `cust_id`, `kunden_nr`, the same key in two tables, a comment that names the table. At least half of the values have to be there when the name says it clearly, and 80 in 100 when it does not | `method: match` with the share, and a guess with its reason |
| what a person is to a thing | `lead`, `approver_id`, `second_person`, when another table holds the people who work here: `employees`, `agents`. 80 in 100 values have to be there. In the table of the people it is another one of them | the same |
| the end of the name | `by_login`, when one other table has the key `login`. When the words before name a table, as in `project_slug`, it is the key of that one. 80 in 100 values have to be there | the same |
| the lines of a thing | an order number and a plain `pos`, when they are together the key of the order lines. The same goes for `line`, `seq` and `version`. When several tables have this key, a page of a version belongs to the versions, and a part of a scan to the scan | the same |
| values alone | texts and UUIDs whose values are all keys of one other table: ten of them, or three that cannot be there by accident, such as `WH-01` or an address | the same, with a high risk |
| the links before | two columns that point at the same two tables as the key of a third one: a count of a product in a warehouse belongs to its stock level. At least 95 in 100 pairs have to be there | the same |
| a part of a key | the tax number in the key of a price list, when one other table has a column of that name and nearly every row there has its own | the same; with `many: both` and a question when a number stands there twice |
| a number that one more table points to | `vat`, once the price list points to `vat_number` of the suppliers. The same evidence as for values alone | the same |
| a model | what is left; its answer is looked up in the description and compared in the data like every other guess | `method: model` with its name and the version of the instructions |

Keys of several columns come together. A column that means two things (`partner_id` beside `partner_type`) gives one link for each meaning, with `when`, if a comment or the values say which; otherwise it is a question. When two tables fit equally well, it is a question too, and so is a column with whole numbers whose name does not say that they are numbers of something: `order` can be the number of an order or only count the rows. A name whose values are not there is dropped.

**A database for several clients.** There, nearly every key is the client and a number: `(org_id, project_id)`. When such a key is declared, it says whose number `project_id` is, and no other table with a similar name is offered for it. Two tables are not joined either when declared keys say that their `project_id` are numbers of different things. A client and a plain word such as `version`, which stand together in most tables, make a link only when the values are there.

**What stays out on purpose.** Whole numbers whose name says nothing give no link, however well they fit: the six codes 10, 20, … 60 of an old list of reasons stand in 7 of the 17 whole-number keys of our test company, and only one of these is meant. And where the account sees no rows, a weak name such as `moved_by` is not enough.

PostgreSQL can hide single rows from an account. Then the draft of that table says so, because what was counted is only about the rows that the account sees. So does the draft of a table of Oracle with a policy for its rows (Virtual Private Database). SQL Server does not tell a reader about such rules, and MySQL and MariaDB have none.

Drafts from all these databases have the same links for the same tables. Oracle keeps the names in capital letters when nobody put them into quotes, and so do its drafts. `bun run test:databases` tries it on real servers, in containers or at `TEST_ORACLE_URL`, `TEST_MYSQL_URL`, `TEST_MARIADB_URL` and `TEST_SQLSERVER_URL`.

**Large tables.** A table with more than 200,000 rows gives a sample of its pages (MySQL and MariaDB cannot do so and give the newest rows, those with the last keys), and at most 50,000 rows and 1,000 different values of it are compared. Row counts come from the statistics.

**A broken view.** In old databases a view breaks when a table under it changes. The reader looks at one row of each view first. A view that the database itself cannot read is left out with the reason and the code of the database, without its words, because those can quote a value. All others are drafted. A view that fails only in a later row is drafted, and its links rest on the names alone.

**A broken connection.** `save` gets everything that was read, as plain JSON, after each part. The same call with that `progress` asks only for what is missing, and no answer of a model is paid for twice.

**With a model** (`DraftModel`), the drafts also get titles, a sentence of meaning, and the currency of an amount. It sees names, types and comments, never a value without the setting. What it names and the database does not have is thrown away and counted (`thrown`). `estimateDraft` gives the tokens and the price before anything is read.

**How good it is**, without a model:

- On the made-up company Stockly (22 tables and views, `infra/dev/fake-business/stockly.ts`), whose right links another person wrote down before: all 16 links with a foreign key and 13 of 14 without one, and no wrong draft. The one that is missing begins at a table whose rows the account does not see; an account that sees everything finds all 30. This is after a first run that had found 9 of the 14 with 1 wrong link, so the second number is not one of a database that nobody had looked at. `stockly.integration.ts` holds it.
- On platform-api's own schema (459 tables on 25 December 2026, all 1,428 foreign keys taken away, made-up rows): 1,364 links were found again (95.5 %) in less than 20 seconds. Two were wrong, and one more is right and was never declared.

**With a real model** (`deepseek-flash` and `deepseek-v4-pro` on 26 December 2026, all 20 tables of the schema `public` of Stockly in one question): neither named a table or a column that is not there, no link was wrong, and none was found that was missing before. Each draft had a title and a sentence. A question took about 3,000 tokens in and 2,500 to 3,300 out, less than one US cent. With the first instructions both wrote German titles beside English comments, because two of the tables have German names. Since `from-sql/2` the language of the comments decides, and all titles were English.

How our drafts compare with an open library and with a coding agent, on a company with 40 tables, a service and two procedures, is measured with one command: [Compare ways to draft the business map](compare-drafts.md).

[From a database to typed code](map-to-code.md) is a guide of ten minutes. To have the drafts as files of a package, use [`nexgile-agents map draft`](command-line.md#draft-the-business-map). It reads in the same way and gives the same drafts, but asks no model and does not go on in the middle: when the connection breaks, nothing is written.

## Drafts from a service

The OpenAPI file of a service gives objects, reads and actions, each with its guesses, questions and warnings: [drafts-from-openapi.md](drafts-from-openapi.md). Where the file says too little for an agent to choose by, a model proposes [better texts](tool-texts.md).

## Drafts from written procedures

Handbooks and policies give rules, each with the sentence that it comes from, its gaps and what contradicts it. A model reads them, and code checks every sentence and every number: [drafts-from-documents.md](drafts-from-documents.md).

## The checks against the data

Before a person reads a draft, its objects and links are held against the rows themselves: is the key different in each row, does a link find its other side? A draft that passes everything is `tested`: [map-checks.md](map-checks.md).

## Owners who left

`withoutOwner(map, people)` names the entries that nobody can decide about. What they approved stays in use, because they had the right when they signed. The new owner is a change of the entry, so the new owner approves it again.

## When a source changes

The Runtime looks once a day whether each approved entry is still as its source says. It stops what is not true any more, and asks the owner about the rest: [map-watch.md](map-watch.md).

## The review in Studio

Who decides about an entry, and what a decision is bound to: [map-review.md](map-review.md).
