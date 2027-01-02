# The checks of the business map

A person who gets 400 drafts approves them without reading. Before anybody reads them, the checks therefore hold each entry of the [business map](business-map.md) against what is really there: is this field the key, does this link find its other side, does this rule say the same as people did? What is wrong stands beside the entry, with the numbers and the keys of a few rows.

Objects and links are held against the rows of their database, rules against settled cases of the past, reads and actions against the system that they call. [`nexgile-agents map check`](command-line.md#check-the-business-map) does the first two for a package in a folder. The command [`check-map`](#reads-and-actions) of the Runtime does all of it, because only the Runtime can call a system.

The code is in `packages/agent-ontology/src/checks`, and for reads and actions in `packages/agent-runtime/src/ontology-checks`. No model takes part, and no check changes data.

## What is asked

| Entry | Check | It fails when |
| --- | --- | --- |
| An object | `table` | the table or a column is not there, or a column holds something of another sort than the field. Or the database [hides a value](databases.md#what-the-database-hides-from-the-login) from this login that agents may use: a number, a day, a part of the key, or a text by which they may group |
| | `key` | two rows have the same key, a part of the key is empty, or there is no key |
| | `fields` | a field is empty that the entry says always holds something |
| | `age` | never. It says when the newest row is older than a year |
| | `query` | agents may ask the object, and it lies in DynamoDB, which [takes no questions](questions.md#why-dynamodb-takes-no-questions) |
| A link | `partner` | less than 90% of the rows with a value find their other side |
| | `how many` | a row finds several partners, and the entry says that there is one |
| A [thing](package-format.md#things) | `common key` | a [key rule](package-format.md#key-rules) makes two keys of the leading part the same, such as `007` and `7`, or more than 10% of the keys of another part; it leaves nothing of more than 10% of the keys; or a field of the key is a time, a yes or no, or a document |
| | `partners` | not one key of a part is in the part that leads |
| A [number](questions.md#a-number-with-one-meaning) | `formula` | it cannot be worked out: a column that is not there, a sum of texts, or the database refuses it |
| | `known answer` | the database gives another answer than the entry says for these days |
| | `second way` | it is made of several sources, and the sum of its groups is not the whole |
| An [example](questions.md#examples-of-right-answers) | `query` | it cannot be asked over the tables, links and numbers of the map as they are now. This needs no database |
| A rule | `rule` | it cannot be evaluated, because a field, an expression or a row of its table is wrong |
| | `cases` | a past case gets no answer: no row of its table fits, several do, or an expression cannot be worked out |
| | `decisions` | people decided something else in more than 10% of the cases. Only when the file says what they decided |
| | `other rules` | another rule says something else about the same case |
| A read | `read` | no call can be made of it: a wrong path, a field that its input does not have |
| | `answer` | the system refuses the call, or answers in another shape than the entry says |
| An action | `action` | no call can be made of it, or its check names a read that cannot be used |
| | `check` | it says "done" before anybody has called the action |
| | `call` | never, and it never passes either: [nobody calls it here](#reads-and-actions) |
| An object of a service | `records` | never. It says when no read gave a record of it. Then `key`, `fields` and `age` follow, as for a table |

A check that passes can still say something. These are for the person who reads the entry:

- a field that is empty in 90% of the rows or more;
- rules for the rows of a table, by which the login sees only some of them, a text that the database hides, and a mask of which it does not say whether it hides something from this login;
- two fields that say the same in every row;
- the rows of a link that find no partner, when they are 10% or fewer. Then the link is right, and these rows are wrong;
- the keys of a part that are not in the leading part. The support knows somebody whom the CRM has deleted, and that is no mistake of the map;
- two rows of a part that become one key: `C 4711` and `c4711` in a list that people type are one customer. In the leading part they never are, unless the map says [which of several rows counts](package-format.md#things) (`first_by`);
- rows that got a new number (`moved_to`) which no row has, or whose row got another number itself. Above 10% of the new numbers the check fails;
- the values of a link that are old numbers of rows with a new one. Nothing is found under an old number from another table, so somebody has to write the new one there;
- rows without a key, which belong to nobody in an answer;
- what a number without a known answer comes to over all rows, because nobody notices when that changes;
- a table without a new row for more than a year. An archive is old on purpose, so nothing is said about it;
- how often a rule says yes and how often no, or how often each of its few words comes;
- a rule that says the same to every case, and rows of its table that decided none. Then the cases do not show whether they are right.

**A blank text is nothing.** Many systems never write `null`: what nobody has filled in is a text without a letter there. It has no other side that a link could find, it is no second one of a key, and a key with such a part is empty. The drafts from a database count in the same way. A zero is a value: also the text `0`, which some systems write for "nothing", so a link that holds it fails, and the note shows the zero.

Three results are possible: `passed`, `failed` and `not_run`. **`not_run` is not a pass.** A table without rows, a table that the account may not read, a database that does not answer, a rule for which no past case has what it needs, a rule that a person decides: nobody knows then, and the note says why.

## A thing in several sources

```sh
nexgile-agents map check shop --from-sql crm=CRM_URL --from-sql erp=ERP_URL --entry thing/customer
```

Each part lies in a database of its own, so each one gets its name: the name of the part, or the one that stands there as `source`. The [key rule](package-format.md#key-rules) of each part is tried on the keys that are really there, and then they are held against the ones of the part that leads.

- The databases are never connected with each other. The keys of both come into the memory of this program, are compared there and are forgotten.
- At most 50,000 keys of each part are looked at. Of a leading part with more, 500 keys are looked for, and its database makes the common key of each row by itself. Of every part with more, its database also counts how many rows the rule makes the same as another one, so the two that become one are found wherever they stand.
- A part whose database nobody named, or whose database is away, is not known, and then the whole thing is `not_run`. The other parts are looked at all the same.
- Documents of MongoDB and records of a service cannot be looked at yet.
- **A link that leads to a thing** is checked when the databases of both of its sides are named. The values of its fields are held against the key of the part that leads, or against the `fields` that the link names, by the key rules of both sides. `partner` fails when more than one in ten of them lead to nothing, and `how many` when one of them leads to several rows. A condition (`when`) holds here too.
- **A number over a thing** is checked when the databases of all its tables are named, by the command of the Runtime: [Numbers that are made of several sources](#numbers-that-are-made-of-several-sources).
- `--time-zone erp=Europe/Berlin` is the clock of one of the databases. Without a name it is the clock of all of them.

## A number and its known answer

```sh
nexgile-agents map check shop --from-sql WAREHOUSE_DATABASE_URL --entry number/turnover --time-zone Europe/Berlin
```

A [number with one meaning](questions.md#a-number-with-one-meaning) is worked out as an agent would do it later: the same query, with its conditions, for the days of its known answer. The two have to be equal up to as many digits as the known answer has: `"94.2"` fits 94.18.

When they differ, the formula is wrong, or the system books something in another way than on the day on which somebody wrote the answer down. Both have to be known before an agent says the number, so the page of the next [release](studio-releases.md#what-a-release-needs) names the number, and no release is asked for until it is right.

- `--time-zone` is the clock by which the database writes a time without a zone. The `time_zone` of the table is the clock by which a day begins. Without the first one it is UTC.
- The rows of a role count for a question, and not here: the known answer is one for all rows.
- A number goes through the whole table once. A query that takes longer than the time limit is `not_run`.
- For a number out of [MongoDB](questions.md#documents-of-mongodb) the limit of a question holds too: when it would read more than `most_megabytes` of the connection, it is `not_run` with both numbers.

### Numbers that are made of several sources

```sh
bun run apps/agent-runtime/src/main.ts check-map shop --from-sql crm=CRM_URL --from-sql erp=ERP_URL --entry number/turnover
```

A [number over a thing](questions.md#a-number-over-several-sources) is worked out as Cowork would do it: each of its sums in its own database, and what has to meet, meets in a [closed process](questions-across.md). Only the Runtime brings that process, so `nexgile-agents map check` says `not_run` and names this command.

It is then worked out **a second time, as the sum of its groups**. The turnover of all regions together, and of no region, has to be the turnover. When the groups do not add up to the whole, a row is counted twice or left out on the way from one table to the next, and a number that looks right in total is wrong in each answer that is split.

- It is split by a field that lies as far from its rows as possible, of those by one with few values, and by the next one when there are more than 50,000 groups. At most three are tried.
- An average, a share and a number of different things are not the sum of their groups. In them each sum and each count is added up by itself. A number that has none of both, such as the highest amount, has no `second way`.
- When the two differ, the whole is counted once more. If somebody has written into a source in between, the result is `not_run` and not a mistake.
- A database that is needed for the number, and that nobody named or that is away, is named, and the number is `not_run`. One that is only needed to split it is left out.
- A reason that holds a value of a row, such as a currency without a rate, is only said where examples may stand.
- All questions of one number together get the 30 seconds of an entry. What is known by then stays: when only its groups take too long, the `second way` is `not_run`, and the value and the known answer are there.

## The past cases of a rule

One file serves all rules: CSV or JSON, with one case in each row, at most 10,000. It is read like the [past cases for tests](make-tests.md).

- **A column belongs to a field when it has its name**, whatever the capitals, spaces and signs in it are: `Paid by` is `paidBy`. When a field that the rule needs has no column, the rule is `not_run` and the note names the field.
- **A column with the name of a field of the output** holds what a person decided. Yes and no, a few fixed words, whole numbers, amounts and days are compared. A free text is not: two people write one reason in two ways.
- **A column called `date`, `day` or `decided at`** says when. The rule is asked as on that day, and the newest cases are taken. The first day of the rule does not matter here, because a new draft would have no past case.
- **200 cases** are tried for each rule. Without a day they come from the whole file. A row that cannot be read is left out and counted.

**Two rules contradict each other** when both decide a field of the same name, one of them needs nothing that the other does not know, and they give one case two answers: "up to 500 euros" and "up to 300 euros in Germany". A limit and a country alone are two conditions, and both can hold. A draft that is wrong is no news about a rule that somebody has approved, so only the draft gets the note.

## Reads and actions

```sh
bun run apps/agent-runtime/src/main.ts check-map shop --connection ledgerly=ledgerly.yaml --inputs inputs.yaml
```

`ledgerly` is the name in `connections.yaml` of the package, and `ledgerly.yaml` the file that `try-read` takes too ([a service](http.md#try-a-connection-and-a-read), [an MCP server](mcp.md#find-a-tool-and-its-digest), [a database](databases.md#try-a-connection-and-a-read), [ServiceNow](servicenow.md#try-it), [SharePoint](sharepoint.md#try-it)). `--connection` can stand there several times. All options of `map check` work here too, so one call can check everything.

```yaml
# inputs.yaml: what to ask with
read/list-invoices: [{ customerId: cus-1001 }, { customerId: cus-1002 }]
action/book-refund: { invoiceId: inv-1001, amount: "12.50", reason: broken }
```

The reads go through the code of the gateway, so one that passes here gives an agent the same answer.

- **A read** is called with its inputs of this file, at most 20. Without one, it is called when it needs no input, or when another read has answered the key that it needs: `list-invoices` gives the ids for `get-invoice`. Otherwise it is `not_run`, and so is one whose answer was empty.
- **An action is never called.** It changes something, and only the [gateway](gateway.md) does that, with its ledger, its limits and the approvals of people. So `call` is always `not_run` here, and an action stays a draft until its owner approves it. Try it in an area whose connection leads to a test system.
- **The check of the action is a read, and it is asked before anybody has called.** That needs an input for something that nobody has done yet. When the check says "done" already, a lost answer would later count as a success, so it fails.
- **A refusal is a mistake of the entry**, such as an unknown address or a record that is not there. A sign-in that is not accepted, too many calls and a system that does not answer say nothing about the entry: `not_run`. After three of them in a row nobody asks this system again.
- **The words of the system are not written down**, because they can name a person. The note has the code, such as `not_found`, and `try-read` shows the rest.
- A connection that is used [with the access of a person](person-access.md) is not called: nobody is signed in here.

**An object of a service has no table, so the answers of its reads are looked at in place of rows.** That is a small part, and the note says how many. What a read leaves out of a record says nothing about the object. Whether a link from it finds its other side is not known, because nobody has all records of the other side.

## Is the data of a process ready?

```sh
nexgile-agents map check shop --from-sql ORDERS_DATABASE_URL --report refund
```

`--report` makes one page about a workflow, in place of the list. It is for the person to whom the process belongs, who has never seen a database, so it speaks of records and names no key, no table and no value. For a process that nobody has built yet, name its objects: `--report object/order --report object/customer`.

The page has each object that the workflow uses, also through its agents and through workflows that it starts: the owner, how many records were looked at, the day of the newest one, the share of empty values, and how many ways to other objects lead to nothing. Then come its reads, rules and actions. Behind each stands one of three words, and the word at the top is the worst of them:

| Word | It means |
| --- | --- |
| ready | Nothing was found |
| ready with limits | An agent can work, and somebody should know what stands below: a field that is often empty, no owner, a rule that nobody has tried |
| not ready | An agent would take a wrong record, or find none: two records with the same key, a link that mostly leads nowhere, a read that the system refuses, data that nobody could look at |

It says what the checks of this call have found, so give them everything that the process needs: a database, past cases, connections. The page approves nothing.

## What it means for the state

`recordChecks` writes the results beside the entry, with the digest of the content that was checked.

- A draft becomes `tested` when every check has passed, and stays a draft otherwise.
- An entry that was changed while the checks ran keeps what it had.
- An entry without a source stays a draft, whatever the data says.
- An approved entry stays approved. What the checks say about it is for its owner.

## The results in Studio

Whoever reviews in Studio should see them too. The program that reaches the database does not reach Studio, and does not have to: it writes a file, and a person takes that in.

```sh
nexgile-agents map check shop --from-sql ORDERS_DATABASE_URL --results results.json
```

1. The package in the folder says the same as the project: load it down from there, or draft both from the same source. `draft-map`, whose file goes to Studio, and `map draft`, which writes into the folder, make the same drafts. The owner and the days are a part of an entry: say the same ones in Studio and with `--owner` and `--from-day`.
2. The command writes `results.json`, also when a check has failed. `check-map` of the Runtime does the same.
3. In the project, somebody who may edit it opens the step **Rules**, then **Take in a file**, and chooses `results.json`.

Each result then stands beside its entry, with the time of the check. A draft for which every check has passed is `tested`, as in the package. The files of the package stay as they are, and nothing is approved.

- **A result is only for what was checked.** The file has the digest of each entry. When somebody has changed the entry since, its result is not taken, and the page names it.
- **An older file changes nothing** where a newer result is.
- **No key, no value of a row and nothing that a number came to is in the file**, because it leaves the place where the data is. `--with-examples` puts the examples into it all the same. The names of tables and fields are in it, and how many rows are wrong.
- The command never writes over a file that is not its own, and not into the package.

## What leaves the database

Numbers, the names of columns, and of a wrong row its key: `3 of 1,200 rows find no partner, such as id "7"`. For a link, the value that finds no partner is shown too, because it says what is wrong. `examples: false` (`--without-examples`) leaves out both, and says how old a table is in place of the day of its newest row.

Of the answers of a service, the same is shown as of rows, and never an input.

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

PostgreSQL, SQL Server, Oracle, MySQL and MariaDB answer the same questions the same way. `bun run test:databases` asks them on real servers.
