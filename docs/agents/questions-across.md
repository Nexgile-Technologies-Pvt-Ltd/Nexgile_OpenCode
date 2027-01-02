# Questions across sources: how the parts are put together

"Which customers of the CRM have open invoices in the ERP?" No single database can answer that. A **plan** says which source is asked for which part and in which order, and the parts meet in one place: the **closed process**. This page says how a plan is made, what the closed process does, what holds it back, what the limits are and what somebody reads when there is no answer. It is for the people who run a Runtime or the platform, and for developers who use it.

Both sides ask in this way: the agents of a [Runtime](#in-a-runtime) in an area that has the part `across`, and Cowork ([one question over several sources](../cloud/questions-over-several-sources.md)) behind the switch `cloud.company_map`. Questions about one source are on [their own page](questions.md) and stay as they are.

## The plan

A question is one SELECT over the names of the map, as for one source. It can name a [thing](package-format.md#things) too: `customer`, and not the account of the CRM and the debtor of the ERP. Before anything is asked, a program makes a plan of it. No model has a say in it, and the same question always gives the same plan.

"Which region has the most open complaints?" goes like this:

| | Who is asked | For what |
| --- | --- | --- |
| 1 | Support | the open complaints: how many for each number of a customer |
| 2 | ERP, which leads | of these numbers, the ones that are customers |
| 3 | CRM | the region of these customers |
| | here | the three parts are put together, added up by region, and forgotten |

**What a source does itself.** Everything that leaves the answer the same, so that few rows travel:

| Of the question | Where it is done |
| --- | --- |
| Which rows the person may see | in the source, for each part, always |
| A condition about one source | in this source. With LEFT JOIN only when a line without a partner would go anyway: `state = 'open'` goes down, `state <> 'open'` and `is null` stay |
| A condition that compares two sources | at the end |
| Two tables of one source | put together in this source, as today |
| Sums, counts, the smallest and the largest | added up in one of the sources, by everything that the end still needs of it, and added up again at the end. An average travels as a sum and a count |
| Counting different things | each of them once from the source, counted at the end |
| Order and limit | at the end. Only the first lines of a list that no other source can make shorter are chosen in the source |

**Who is asked first.** The part with the fewest rows, as far as anybody knows how many there are. Its keys choose the rows of the next part: 200 customers have 200 numbers, and the ERP is asked for the invoices of these. Are there more keys than a quarter of the rows of the next part, it is asked for all of them in one go: that is less work for its database than looking for so many. So it is too when its key is made by a rule, which no index knows, and more than four portions of keys would read the same table again and again, as long as it has at most 500,000 rows. Parts that do not wait for each other are asked at the same time. Are there no keys, the next source is not asked at all, and the answer is "none".

**Rows that only say which ones are meant.** "What did customers with an open complaint buy?" asks for invoices, and the complaints only choose the customers. Brought together with JOIN, a customer with three complaints would have bought everything three times, so the check refuses it. A question over several sources has a form for it:

```sql
SELECT c.name, turnover FROM customer c JOIN invoice i ON i.customer = c.number
WHERE EXISTS (SELECT 1 FROM complaint t WHERE t.customer = c.number AND t.state = 'open') GROUP BY c.name
```

`NOT EXISTS` takes those that have none, and `c.number IN (SELECT t.customer FROM complaint t WHERE …)` says the same as `EXISTS`. Inside there are FROM, JOIN and WHERE, a link of the map between the two, and conditions about the tables inside. It stands in WHERE alone or with AND. The numbers of these customers go to the next source as keys, as those of every part do, and with `NOT EXISTS` the next source is asked which of them has one. Lie both tables in one source, it does all of it itself.

**A thing is there once.** The source that leads says which customers there are. What another one says about them comes along, and a customer that only the CRM knows is none. Has a source two rows for one customer, the one that says more counts, and the answer says so. So "how many customers do we have" goes through the closed process too, unless the key of the thing is that of its table without a rule, or somebody knows that no two rows have the same one.

**Every number of a thing names it.** The customer is `C-004711` in the CRM, `0000004711` in the ERP and the client 318 in Support. A link of the map to any of them leads to the whole customer, and behind ON or in `IN` each of these numbers can stand: `i.customer = c.customer_no` and `i.customer = c.number` are the same. A complaint names a client of Support, and Support may have two clients for one customer: the complaints of both are those of this customer. That holds in a list, in `EXISTS` and in the sum of a number, and also when the complaint itself is a thing that lies in several sources.

**One customer out of millions.** A source whose numbers are read by a rule has no index for them, so it would work out the key of each row: 5 million customers take seven seconds. Is it asked for at most 20 keys, a cheap condition stands in front: the column has the longest piece of the key in it, letter by letter, or a sign that no keyboard has, which the rule may read as another one. What passes it goes through the whole rule as before, so no row is lost and none is there too much, and the key is worked out for one row and not for 5 million. PostgreSQL, MySQL, MariaDB, SQL Server and Oracle do so. In the other systems, and where the rule has `only` or `values`, or a key has no piece of at least three signs that stands in the column as it is, each key is worked out as before.

Where the map says which of several rows counts (`moved_to`, `first_by`), a condition is looked at only when all rows of a thing are there. Of a table with more than 100,000 rows its source is therefore asked twice: first for the keys of the rows that fit, and then for every row of these things, with the same cheap condition for the old and for the new number. A table that is too large to come as a whole was refused before, and now only when more than 50,000 of its rows fit. A row without a number stands for itself and no key finds it, so such rows are asked for once more by what they fit.

"Whose name is Miller" fits one row of five million, "is in Germany" a quarter of them, and both read the same before anybody has looked. So of a table with more than 500,000 rows a condition that can be about a few is tried: the next source waits for its keys, and it is asked for all of its rows only when more than 50,000 keys come.

With 5 million customers in each of two PostgreSQL databases, one customer by the number takes 1.1 seconds and by the name 1.4, and where numbers were put together 2.1 and 2.4 (19 of 20 questions are faster, on one machine with 4 cores). In that time the other system is asked too whether it says the same.

**Without a number in common.** Every fourth client of Support has no customer number. Where the map has an approved [match](matching.md) between the clients and the accounts of the CRM, each pair of it that is surely the same gives the client the number of its account, whatever stands in the field of its own number: so an empty one and a wrong one do no harm. The pairs are found before the sources of the question are asked: the kept ones, those that were found for a question of the same person in the last ten minutes, or the two lists are matched for this question. When Cowork has read both lists for somebody and they are, letter by letter, the ones that it has compared for somebody else in the last ten minutes, they are not compared once more: fifty people who ask on a Monday at eight wait for one comparison. Then one source more can be asked, for the accounts that got another number. The answer says for how many records the match was needed. Where it can give no pairs, such as for lists that are too long to be matched for one question, the answer is the one that the numbers alone give, and it says that too. When it gives none only at this moment, because a source broke while its list was read or the machine has no room, there is no answer, and the sentence says why: a minute later the number would be another one. A record that somebody still has to look at counts as one without a partner, and keeps its own number.

Which records of a source are in none of the others is asked from that source: `select count(*) from client c where not exists (select 1 from customer k where k.number = c.ref)`. Nobody has to write down this link between a part and its thing, because it is the rule of the key. The one that leads has none: it says which ones there are.

A part of a thing can also name the match in place of a rule (`{ object: client, key: id, match: clients-of-support }`), when its source has no number of the others at all. The match goes from this object to that of another part, and the one that leads cannot be found by one. The agents of a [Runtime](#in-a-runtime) go over a match in the same way, when their package has it ([what is different there](matching.md#in-a-runtime)).

**What is refused before anybody is asked**, always with what to ask in its place:

| Limit | Value | What somebody reads |
| --- | --- | --- |
| Keys from one source to the next | 50,000. With more of them the next source is asked for all of its rows, when somebody knows that these are not too many | "… gives more than 50,000 keys, and … is too large to be asked for everything." |
| Rows of a large thing that fit, where the map says which of several rows counts | 50,000. With more of them all of its rows come, when these are not too many | "More than 50,000 rows of … fit, and it is too large to be asked for everything. Ask for fewer of them, such as one customer or one product." |
| Rows that are put together | 5 million | "… has about 6.2 million rows, and nothing in this question chooses among them. … Ask for a part of "Invoice", such as the last month by "booked", or for totals." |
| Rights | | "Nobody knows which rows of … the one who asks may see, so the question has no answer." |

With 5 million invoices in one PostgreSQL and 200,000 customers in each of two others, the turnover of a quarter by the region of the CRM takes about 4 seconds, that of one customer 0.7 seconds, and making a plan 1.3 ms (p95 of 111 queries). Most of the 4 seconds are the 580,000 rows on their way into the closed process.

300 questions put together by chance over two and three sources, every other one with `EXISTS`, have the same answer with a plan as in one database that holds all tables, line by line, for a person who sees everything and for one who does not. So have those in which numbers changed, and those in which a match knows the partner. The same is tried with the parts asked in a real PostgreSQL, MySQL, MariaDB, SQL Server and Oracle.

The [made-up company](../../infra/dev/company/asked.ts) has 100 questions with a known answer, over a CRM, an ERP, Support, a warehouse and Salesforce. Written over the names of its map, they are 111 queries, and all of them have the answer of one database. Half of the questions have the known answer with one query. For the others the file names what keeps them from it: customers of Support without a number (they are found by name, which is the work of a `match`, and these queries are tried without one), a claim with several letters, or two numbers for one customer.


## Who has no partner in the other source

Whoever plans with `partners: { extraParts }` gets beside the answer how many rows find nobody in another source (`packages/data-across/src/plan/partners.ts`, `src/run/partners.ts`). Cowork and the Runtime both do.

- **Counted are the rows that are in the question whatever the partner says**: of "claims about lamps, by region" the claims about lamps. Mostly the parts have all that it takes. Where they do not, at most a few parts more are asked, for keys and counts alone. They are marked `isExtra`, they are waited for at most 5 seconds after the others, and an answer never fails because of them: then it says that nobody counted.
- **Where the question chooses by what another source knows** ("turnover of customers with an open complaint"), those that were chosen are looked for in the source of the rows, and not the other way round: that most customers have no complaint is nothing that is missing. Only those that were chosen are counted, also where nobody but the program knows which row of a customer counts. More of them than fit into one question to a source are looked for in several.
- **When many of those that were chosen have no partner either**, such as customers with a contract who never had a claim, the rows are counted from their own side too (`Plan.instead`, parts with `isIfNeeded`). What is missing has no partner on both sides, so it is never more than the fewer of the two.
- **What another system keeps of a thing** and the leading one does not know is counted too, when the number is made of it. "How many partners are in the billing?" goes over the customers, and the CRM says which ones there are: 25 of 1,225 partners are no customers there, so they are not in the number, and the answer says it beside it. The number is given however many they are, because who leads is right about which ones there are: a CRM full of leads takes no turnover away.
- **Each link and each part of a thing can have its own borders** (`missing: { beside, no_number }` in the [map](package-format.md)). Without them it is said below the answer up to 2 %, beside the number above that, and above 20 % there is no number. A list is given in any case, because it shows who is there.
- **Who may see only some of the partners** hears that nobody counted, and not how many. Who gets every row of a table whose rules give others less is no such person. The number stays. Where many of those that were chosen have no partner, they stand beside it, and only when not one of more than 20 has one is there no number.
- **Who may see only some rows of one table and all of another one** hears what that does to the answer (`packages/data-across/src/plan/rights.ts`): that two numbers in it do not count the same rows, that one number looks for each row of a table which they see whole into one which they see in part, and where a row without a partner can have one that they may not see. Cowork and the Runtime both say it.
- **Rows that a join inside one source leaves out are not counted.** That source joins them itself, as in each question to it alone.

## What happens

1. A process has begun already and waits. It holds DuckDB, a library that works with tables in memory, and nothing else: no address, no password, no variable of the service that started it.
2. The walls go up (below), before the first row comes.
3. The rows of each source go in, piece by piece, as they come. While a source is slow, the time of the question stands still.
4. Our program writes the last step as SQL. It is made from the plan of the question, never by a model, and with the same rules as a question to one database, so groups, sums, periods and "without a partner" mean the same. Names of tables and columns in it are our own (`p0`, `c1`), and every text goes beside it as a value.
5. The answer comes back, and the process ends. The next question gets another one.

**Nothing of it is kept.** No row stands on a disk, in a log or in a process that lives on.

## Who asks

Who asks, and which rows of each source this person may see, comes with every question. Is one of the two missing, the question is refused: nobody is asked about "everything" because somebody forgot to say who asks.

## Numbers, days and texts

| What | How |
| --- | --- |
| Numbers | Exact, with up to 38 digits. 0.1 and 0.2 are 0.3. A number that would need more gives a refusal, and never one that is nearly right |
| Division | Exact to 15 digits behind the point, then rounded. Divided by zero it is nothing |
| Days and times | From the year 1 to 9999. A day begins at midnight of the zone that the map names, also when the clock changes. Of a [system that is no database](app-sources.md), it is the zone of the connection |
| Texts | Any sign. Without a word in the map, each letter counts as it is and the order is that of the signs. A question can name a language for the order (`de`), and say that capitals do not count: then `ac100` and `AC100` are one key |
| A row with a new number | Where the map says it (`moved_to`), the row counts under its new number and is nothing of its own. A link that names the row by its own key, such as an order of the same system, leads to the new number. A table of another system that still has the old number finds nothing, and `map check` says how many |
| Several rows for one thing | Where the map says which one is the first (`first_by`), only that one counts, and nothing of the others stands in an answer. Without it two rows with one key are two lines, and the answer says so |
| Keys written in two ways | A [key rule](package-format.md#key-rules) of the map makes the common key here when the source cannot do it, the same one sign by sign as where the map is checked and as in each database. A text of more than 200 characters is no key |

**Capital letters.** Whether `Open` and `open` are one state is a matter of each source: for most databases on MySQL, MariaDB and SQL Server they are, and for Salesforce, ServiceNow and Microsoft Dynamics. For the others, SAP too, they are not. A condition has the same answer wherever it is looked at, in the source or in the last step. What links two sources is a key, and there each letter counts, unless the [key rule](package-format.md#key-rules) says `capitals`.

200 questions put together by chance have the same answer here and in PostgreSQL, line by line, over rows with empty keys, blanks, 34 digits, the years 1900 and 9999 and the days on which a clock changes.

## What holds it back

| Wall | On |
| --- | --- |
| No file, no address, no extension, no other database, no setting that can be changed. Closed in DuckDB before the first row, and locked | every system |
| Only questions: the tables cannot be changed once the last step begins | every system |
| The system itself lets it open nothing: no file, no connection, no program, no library | Linux |
| Not one byte of it can be written to a file, and no image of its memory when it breaks | Linux, macOS |
| No other program of the same user can read its memory | Linux |
| It starts without the variables of the service, and no value stands where a list of programs shows it | every system |
| What DuckDB says about a mistake can hold a value, so only the kind of the mistake comes out | every system |

On Windows the walls of DuckDB stand alone. Who wants both runs the Runtime in its Linux image, as [Install](install.md) says.

The tests try 47 ways out with SQL and 17 with a program behind the same walls (`packages/data-across/src/join/__tests__/walls.test.ts`).

## Limits of one question

| Limit | Value | What somebody reads |
| --- | --- | --- |
| Rows of all sources together | 6 million | "The sources gave more rows than one question may put together." |
| Memory of the process | 1 GB | "Putting the rows of the sources together needed more memory than one question may have." |
| Its own time, without waiting for a source | 20 seconds | "… took longer than one question may." |
| With all waiting | 10 minutes | the same |
| The answer | 32 MB | "The answer is too large." |
| At the same time in one service | 8. The others wait in their order. Salesforce, SAP, ServiceNow and Dynamics know no SQL, so a process of the same kind works out what one of them is asked. For those there are 2 more, so that a question never waits for a source that waits for it | |

Each sentence ends with what to do: a shorter time, fewer customers or products, or totals. When the machine has no memory left, the service is stopped for an update or the process ends by itself, the sentence says to ask again in a moment. Other questions do not notice any of it.

When a source fails in the middle, its own sentence comes out and there is no half answer. When a field holds something that is not what its entry says, the field is named, and never the value.

## How long it takes

Measured with `bun packages/data-across/bench/join/speed.ts` on a machine with 4 cores:

| What | Time | Memory |
| --- | --- | --- |
| 1,000 and 1,000 rows, asked now and then | 30 ms, 19 of 20 under 40 ms | |
| The same, each directly after the one before, so that it waits until a process has begun | 125 ms, 19 of 20 under 150 ms | |
| 50 such questions at once | all after about 2.5 seconds | |
| 5 million and 500,000 rows | about 2 seconds, 0.3 of it for the last step | 340 MB |

One process waits for the next question for 5 minutes. It holds about 90 MB. When the machine is short of memory, it is ended first.

What a machine carries when many people ask all the time, and how much memory to give it: [the company map](sizing.md#the-company-map).

## Numbers that are made of several sources

"Claims for each 1,000 orders" is a [number of the company map](questions.md#a-number-over-several-sources). A question about it has no single plan: each of its sums is a question of its own, with its own table, its own day and its own way to what the lines are split by. So no row of one sum meets a row of another one before both are added up. Amounts in several currencies need a second look: first which currencies and months there are, then the rates for just these. The one in the middle of such amounts is found after each of them has been changed. The first look goes to the rows of the amounts alone, without what other tables say about them: a currency too many does no harm, and no other source has to give a row for each amount.

**Rows that only another source takes out are counted apart.** "Turnover without the orders of test customers": the orders lie in the ERP, and only the CRM knows who is a test. Asked in one go, the ERP would give its sums for each customer, so that a few of them can be taken out. So the CRM is first asked how many of its rows take something out, and how many it has. Up to a quarter of them, the ERP is asked for the sum of all orders, and then for that of the orders of these customers, by their keys. The first less the second is the number, to the last digit. It is done only where it gives the same: for sums and counts, for the one in the middle, because there each source says how often every value is there, and for a table that does nothing else in the question and whose missing row takes nothing out. In all other cases, and with more rows, everything is asked in one go.

`EXISTS` beside a number chooses which rows count, and adds none: "turnover of the customers with an open complaint" counts an order once, also when its customer has five complaints. It stands in `WHERE` for the whole question, and in `FILTER` for one of its numbers. Each sum of the number is asked with it, each on its own way through the map. Is one of them without such a way, there is no number, and the sentence names the sum.

```sql
SELECT turnover FROM customer c
WHERE during('2026') AND EXISTS (SELECT 1 FROM complaint t WHERE t.customer = c.number AND t.state = 'open')
```

A number that [looks back](questions.md#a-number-over-several-sources) 90 days or 12 months is asked with days that the program worked out from the end of the time in the question. By months or quarters the times of two lines overlap, and a row that counts in both cannot be in one sum with groups. So each line is asked by itself, and a question that would have more than 12 of them is refused.

What the answer says by itself, without a word of a model: that amounts were changed and with which table of rates, since when a source has something, and for how many lines there is no number, and why.

## In a Runtime

**Turn it on.** The part `across` ("Questions across sources") is off in every area, as every [new part](new-parts.md). It stands on `connections` and `questions`. A release with a read that asks several sources cannot be activated in an area without it, and the refusal names the part. When an administrator turns it off later, a question over one source is still answered, and one over several is refused with the same words.

**In the package** a read names its first connection, the others under `across`, and the things under `things` ([package format](package-format.md)):

```yaml
id: ask-sales
title: Ask about customers, orders and tickets
connection: shop
call:
  question: [order, order-line, product]
  across: [crm, support]
  things: [customer]
  limit: 200
```

An agent with this read needs the right to each of these connections, and the check of a package warns about one from which nothing can be asked.

**One source alone.** A number of the map often stands over a thing (`thing: order`), also where the thing lies in one system. An agent has such a number when its read names the thing: `things: [order]`, without `across`. The part `across` is then needed too. Without `things` the agent can read the tables and does not know the number, so it would work it out itself. The check of a package warns about that (`NUMBER_NOT_ASKED`).

**How each source is asked.** As in any other question, over the connection of the area and with its account, or with the one of the person where the connection says `access: person`. So the database sees a login that it knows, the rules of a database about rows hold, and the limits of each connection count for each part. What holds for a read holds for every source of it, before the first one hears of the question: a stop of the area or of one connection, the rights of the agent, the classes of information, the access of the person, and the rows that the roles of this person may see. Is one of them missing, no source is asked.

**What the record says.** Each query that a source got, as for one source ([record](record.md)), with its part of the question, and at the end how many rows and bytes came from each, how long each took, and how long it took to put them together. No row is in it, and of the keys that went from one source to the next only how many there were. The Console and **Try it** show the sources of an answer one by one.

**Rows that find no partner.** An order whose customer the CRM does not have is not in a turnover by customer, and nobody would see it. So the Runtime counts for each link that goes from one source to another how many rows have nothing on the other side, and the agent reads it in the notes of the answer, with what became of them: "190 of 8,200 rows of "Order" in the connection "warehouse" (2.3 %) have no "Customer" in the connection "crm", so they are not in this answer." Above 2 % it is told to say this beside the number. Above 20 % there is no number: the question is refused with `no_partner`, and the message says what can be asked in its place. A list is given however many they are, and so is an answer in which these rows stand with an empty place. So is a number that only leaves out what was found on the other side, such as a turnover without test customers: an order of somebody whom the CRM does not know is in it, and the answer says that too. A link says with [`missing`](package-format.md) where its two borders are. Sometimes a source is asked once or a few times more for this alone: these parts have the names `x2`, `x3` in the record. When such a part gets no answer within five seconds, the answer stays, and it says that nobody counted.

Nobody counts them where a person may see only some rows of the partner, or where each person has an account of their own there (`access: person`): that one is missing would tell them of a row that is not for them. The answer says that too.

**Two lists without a number in common.** When a thing of the package names a [match](matching.md#in-a-runtime), or its package has one for two of its parts, the question reads both lists as a whole and finds the same customers by name, address and phone. Each list is one more query to its source, which counts against its limits and stands in the record.

**Numbers that are made of several sources** work in the same way ([Numbers that are made of several sources](#numbers-that-are-made-of-several-sources)). Each of their sums is asked where it lies. The sums have one time limit together and stand as one question in the record, with each query that a source got.

**What it costs in time.** Over the five systems of the made-up company, each with a login of its own, 98 questions took 137 ms beside the time of the sources in the middle, and 19 of 20 of them less than 232 ms.

**Which sources.** Any that an agent can ask about tables: PostgreSQL, MySQL, MariaDB, SQL Server, Oracle, MongoDB, Snowflake, Databricks, BigQuery, Redshift, and the tables that lie in the package. Each of them was tried beside a PostgreSQL, with the same rows and the same answer. The warehouses were made-up ones that speak as the real ones do.

**What the page of an agent says.** Under what an agent may do, a read over several sources is listed with each of its connections, and a stop can be put on any of them.

**Nothing of it goes to our cloud.** The plan is made in the Runtime, the sources are asked from there, and the closed process runs on the same machine. A Runtime without the internet answers in the same way.

**When the closed process does not start.** It comes with the Runtime. It needs the library of DuckDB for the processor of the machine, and a system that lets a program give up its files and connections ([What holds it back](#what-holds-it-back)). The image of the Runtime has both. Where it does not start, the part cannot be turned on, and the page **New parts** says why.

## For developers

**`answerNumbers`** of `@nexgile/data-across/numbers` answers a question about such numbers. `checkQuestion` says with `across` that it is one, and `planQuestion` refuses it. `run` answers each of the questions that it takes, and may be asked several at the same time. All of them together are one question of the person: one time, one line in the record, and the same rights.

```ts
if (isAcross(checked.question)) {
  const { columns, rows, more, notes } = await answerNumbers(checked.question, askable, (question, tables) => planAndRun(question, tables), { letters: 'de' })
}                                                // it fails with a NoNumber whose words are for whoever asked, and never gives a part of a number
```

**`planQuestion`** of `@nexgile/data-across/plan` makes a plan out of a `CheckedQuestion` and the tables that it was held against. A plan is plain data: its parts, the `steps` in which they are asked, and `last`, the question that is asked about the parts at the end. `tellPlan` says it in sentences. What the one who asks knows about the sources makes a plan faster, and never changes an answer: `rowsOf` (about how many rows an object has), `isOnce` (no two rows of it have the same key as a part of its thing) and `canChoose` (the database can do `EXISTS`; one of documents cannot).

```ts
const askable = askableOf(map, objects, today, roles, { things: ['customer'], connections: ['crm', 'erp'] })
const checked = checkQuestion(text, askable, { today, limit: 200 })
const made = planQuestion({ question: checked.question, tables: askable.tables, rowsOf })
if (!made.ok) return made.message                  // why, and what would work
if (made.plan.last === null) …                     // one source: it is asked as it always was, with made.plan.parts[0].asks
```

**`runPlan`** of `@nexgile/data-across/run` asks the sources and puts the rows together. Who runs it brings the way to a source, with its rights, its check of the statement, its limits and its record:

```ts
const answer = await runPlan(made.plan, {
  mostKeys: (connection) => 1_000,                 // in one statement. With more keys it is asked several times
  anyCapitals: (connection) => isMySql,            // `Open` and `open` are one text there, so they are in the last step
  async *ask(part, among, signal) { … },           // part.asks is a question to one source: writeQuestion(sql, part.asks, tables, { …, among })
}, { asker, signal })
```

**`inPortions`** is for a source that gives only so many rows for one question, as every connection of Cowork does. It asks for the rows of a part in portions, one after the other, and each of them is a question with the limits of its source. A portion begins behind the last line of the one before and not behind a number of lines, so a row that stays as it is comes exactly once, whatever is written into the source in between. Rows that are the same come once, with how many there are of them.

```ts
ask: (part, among) => inPortions(part, 1_000, async (asks, portion) => {
  const written = writeQuestion(sql, asks, tables, { …, among, portion })  // asks: what has to be asked, not always part.asks
  return { written, cells, isCut }                                         // what the database gave, at most 1,000 lines
})
```

The code is in `packages/data-across/src/join`, and `@nexgile/data-across/join` gives two layers.

**`putTogether`** is the last step of a plan. What is asked is a `CheckedQuestion` of `@nexgile/agent-spec/asked`, whose tables are the parts:

```ts
const answer = await putTogether({
  parts: [
    { id: 'order', name: 'the orders of the ERP', fields, zone: 'Europe/Berlin', seen: rowsFor(order, roles).where, rows },
    { id: 'customer', name: 'the customers of the CRM', fields, zone: 'Europe/Berlin', seen: null, rows },
  ],
  asks: [question],                                  // several questions about the same rows, if you like
  asker: { id: person.id, email: person.email },
}, { signal })
if (!answer.ok) return answer.message                // one sentence for whoever asked
```

- `rows` is a list or an async iterable of pieces of rows. Each value is a text, as the connectors give it, or null.
- `seen` is a condition of the map, or `null` for all rows. It has no default.
- `timesBy` names the clock of the times when it is not `zone`.
- `keys: [{ field: 'customer_key', of: ['kunnr'], rule }]` makes a key out of fields of the part (texts, numbers and days), with a key rule of the map (`KeyReading` of `@nexgile/agent-spec/schema`). `field` is one of `fields`, and the rows have no value for it. For a source that gives the common key by itself, leave it out.
- It rejects when the signal ends it, and with the error of a source whose rows do not come.

**`askClosed`** is the process alone, for a program that has SQL of its own, such as one that works out a statement over the rows of a system that knows no SQL. It takes tables with any names, types out of a closed list, and statements in the SQL of DuckDB. Values go beside them (`$1`). `closedProcess({ … })` makes one with other limits, and its `problem()` says in a sentence why it cannot work on a machine, for example because there is no library for its processor.

DuckDB is there in one fixed version (`@duckdb/node-api`, MIT licence). Before you take a newer one, run `bun test ./packages/data-across` and `bun run test:platform ontology-checks/__tests__/across`.
