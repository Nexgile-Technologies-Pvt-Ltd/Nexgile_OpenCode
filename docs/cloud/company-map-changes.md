# When a source changes

A column gets another name in the ERP on a Sunday. On Monday no number is wrong: what rests on the column gives no answer, says why, and one press of a person puts it right.

It belongs to [the company map](company-map.md) and stands behind its switch, `cloud.company_map`, which is off. The words of this page are those of [the word list](company-map-words.md).

## What happens by itself

The names and types of the tables of a [source](company-map-sources.md) are read once a day, and when somebody presses **Check now** at the database, under **Settings**, **Databases**. At that moment they are held against what each approved entry needs. No row is read, and no database is asked for it.

| What happened in the source | What the map does |
| --- | --- |
| A new column, another order, more room for a text or more digits, a new table, a column that no entry names is gone | nothing |
| A column that an entry needs is gone | the entry is outdated at once |
| Somebody writes an entry by hand with a column that the last list does not have, and that no list had before | the column can have come today, so the source is read again at once. Does it not have the column either, the entry is outdated, and until then it stays in use |
| It holds something else now: a number is a text, a day is a text | the entry is outdated at once |
| A moment has a time zone now and had none before, or the other way round | the entry is outdated at once, because each day begins at another hour |
| A whole table is gone | the source is read again half an hour later, because a new release can take a table away for some minutes. Is it still gone, its entries are outdated |
| A column that can hold only some words, such as the state of an order, can hold one more | nothing is outdated. Questions know the new word at once, and the page of the entry says that the entry does not name it yet |
| One of these words is gone, or has another name | somebody is asked, because whoever asks for the old word gets 0. The entries stay in use for 7 days, and then they are outdated |
| A type that the company made itself, which nobody can judge | somebody is asked. The entries stay in use for 7 days, and then they are outdated |
| Fewer keys than before find their partner in another source | with 5 to 20 percentage points less somebody is asked, and the entry stays in use for 7 days. With more it is outdated at once ([below](#when-keys-find-no-partner-any-more)) |
| No row has a word any more by which a number chooses its rows, such as `open`, and other words came | somebody is asked, because the number is 0 and looks right. The entries stay in use for 7 days, and then they are outdated ([below](#when-a-source-writes-its-words-in-another-way)) |
| The source is away, asleep or slow | nothing: that is no change |
| The account lost the right to a table | it looks like a table that is gone, and the sentence says that it can be this. For a single column the sentence says that the account may not read it |

**A lookup with a statement of its own** needs the tables that the statement reads and each column that it names, also in a condition and between two tables; of `select *` it needs what the lookup makes of a row. A name counts only when the source had it: `sysdate`, a view of the system or a table of another database says nothing. A statement that Cowork cannot read is not compared, and then the database itself refuses the question.

**Nobody has to wait for the next day.** A question whose database does not know a table or a column any more, or whose account lost a right, has the tables read again at once. It waits for that, 20 seconds at most, and says itself what is gone: *The column "LAND1" of the table "dbo.KNA1" is gone. It is probably called "COUNTRY" now.* So it is on the page **Ask**, in a chat, on a kept page and for a question that is asked by the clock. A name that was never there is a mistake in the question, and nothing is read for it. No question is asked again with the other name by itself.

**An outdated entry gives no answer in any part of the product.** All of them read the map through one function, and it gives only what counts. An entry that names an outdated one, such as a number over the table, gives none either, and names what is missing. Whoever asks for it hears why, in the words of the look or of the person who stopped it, and nobody works the number out in another way:

| Where | What somebody gets |
| --- | --- |
| The page [Ask](company-map-ask.md), also in a chat | A question with the name of the number or of the word is answered at once: *“Turnover”: The column "amount" of the table "sales.invoices" is gone.* No model is paid and no source is asked. A question in other words is told to the model, and no statement of it that goes by the number is asked. Where the same word still has a meaning that counts, that one is used |
| A [question over several sources](questions-over-several-sources.md) | It is refused before anything is asked, with the name and the reason. An agent that looks the map up is told which tables and numbers it cannot ask, and why |
| [A question to one database](data-questions.md) in a chat | The agent reads the reason where the meaning stood, also instead of the note that the entry was made of. It gets no card for it, only one that says that there is no number |
| A page that somebody keeps, in a creation too | It says so as soon as it is opened, and shows the number of then as one of then. It counts no new one |
| A number by the clock | The message says that there is none this time, and why |
| A rule of a table | Whoever asks that table hears that the rule does not hold now, so nobody leaves it out in silence |
| [Quality](company-map-quality.md) | The question counts as one without an answer, and **Why?** says that what it rests on has changed |

Somebody who may not ask the source hears nothing of it: for them there is no such number, as before.

All entries that one look stops make one version of the map, however many there are.

**Who hears of it.** Whoever is responsible for an entry gets a message and an email: the source, what it means, the entry and how many others. One look sends each person one message, however many tables changed. The next looks find the same and say nothing. When somebody else has put it right, they hear that too. Where nobody is named, or only a role, it goes to who approved the entry, and without one of them to everybody who may approve. Nobody hears of an entry that they may not see: with a source that is not for them, the message goes to the next one in this order.

## When keys find no partner any more

An ERP gets a new release, and from then on writes `K-1003` where it wrote `0000001003`. No column is gone and no type is another one. Still a number over the CRM and the ERP leaves out every customer whose key finds nobody, and nothing says so. So the keys are counted again each night:

| Entry | What is counted |
| --- | --- |
| A thing with parts in several sources | for each part, which share of its keys is in the part that leads, by the rule of the map. A key of which the rule leaves nothing finds nobody |
| A link to a thing | which share of the keys on its own side is in the thing |
| A [match](../agents/matching.md) whose pairs are kept | which share of the records has a partner for sure. The match of the night has counted them already, and no source is asked again |

Each share is held against the best one since the entry was right last, so a fall in small steps is seen too. Less than 5 percentage points say nothing: a few new customers are always in one system first. Nor do fewer than 5 keys, unless more than half of them are gone. From 98.9 % to 61 % the entry is outdated the next morning, and the page says: *Only 61% of the keys in dbo.KNA1.KUNNR find a partner in CRM. It was 98.9%.*

- **It is right as it is** makes the share of today the one that later nights are held against.
- **Use it again** is there when the share is as good as before, give or take 2.5 points.
- **Look again** counts before the night: as soon as the tables were read, within a minute or two. So does an answer that brings an object back, because nobody can count over one that is outdated.

**In whose name.** Cowork asks a source only as a person. It is whoever is responsible for the entry, or else somebody who approved it: the first one who may ask its sources and gets every row there. The questions go the way of their own ones and stand in the record of questions as theirs, with the title *The map counts which keys find their partner*, and they count for their limits of the day. May nobody of them ask all sources any more, nothing is counted, and that is no change. Is a source away, it is tried again three times, an hour apart, and then in the next night.

**Who sees the number.** The share is about all rows of both sources. It and the name of the other source are shown to people who may ask both and get every row there. Everybody else who sees the entry reads *Fewer keys in dbo.KNA1.KUNNR find a partner in another source than before*.

Two things are not counted: a source that only a Runtime reaches, whose keys do not leave that network, and a link between two objects that names no thing. Of a table with more keys than a connection gives rows in one answer, a part is counted, the same one each night.

## When a source writes its words in another way

"Open complaints" counts where the state is `open`. The CRM gets a new release, or another CRM takes its place, and from then on it writes `offen`. No column is gone and no type is another one, and the number is 0. A number that leaves out `cancelled` is worse: it is too high, and nothing looks odd. So each night it is counted how many rows have each of these words, and how many other values their column has.

| What the night finds | What the map says |
| --- | --- |
| No row has the word any more, and the column has more other values than when the entry was right | *No row has open in sales.complaints.state any more*. Somebody is asked |
| No row has the word any more, and the object lies in another table or column than before | the same, however many values there are |
| No row has the word any more, and nothing else came: the last complaint was closed | nothing |
| The word is still there, and new ones beside it | nothing. It is said on the day on which the last row with the old word is gone |
| The table is empty | nothing |

It is asked of each number that compares a column with one text or one whole number (`==` and `!=`), in its conditions and in its formula, also of a number over several sources and of the numbers of which another one is made. A word inside of a function, such as `lower(state) == "open"`, is not looked at, and no amount that somebody may add up is: that nothing costs 0 any more says nothing. A column with more than 50 other values holds names or numbers and no states, so nothing is said of it.

- **Write the new word into the number.** Nobody is told which one it is, because it is a value of a row and none of those is kept. The form of the number shows it, and so does a question such as "how many complaints are there for each state?". As soon as it is approved, the question is over within a minute or two, the new word is counted, and each number that is made of this one is right with it.
- **It is right as it is** is the end of it, until rows have the word again and lose it again.
- **Use it again** is there when rows have the word again after the entry was outdated.

Who asks for such a number before the night is over hears it beside the 0: *No row of "Complaint" has "open" as "state", and so this counts to 0.*

One question is asked for all words of an object, in the same way and by the same rules as the keys above: in the name of whoever is responsible for the object, or else of who approved it, and gets every row. It stands in the record of questions with the title *The map counts the words by which numbers choose their rows*. It goes through the whole table, so one with more than 5 million rows is counted once a week.

## When a company replaces one of its systems

**The same database on another server.** Enter the new address at the connection, under **Settings**, **Databases**. Nothing has to be done in the map: every number, page and automation goes on with the next question. Until Cowork has looked at the new server, a question says that the source gave no answer, and why.

**Another system in the place of the old one,** such as another CRM. Enter its address at the connection of the old one too, and do not make a new one: the name of the source stays, and with it every entry that names it. Then the map asks for what it cannot know, in this order:

1. **Under Settings, Databases,** choose what may be asked of the new system. Its tables have other names, and nothing of it is open by itself.
2. **The tables.** They are gone, and half an hour later, after a second look, the entries give no answer. **Ask the agent for a repair** names the new tables, and **They are all the same** takes them.
3. **The columns,** in the same two presses. The fields of the map keep their names, so each number and each question that somebody has kept stays as it is.
4. **The words.** In the minutes after that the map says which words of its numbers the new system does not use. Write the new ones into the numbers.
5. **The numbers of customers and orders.** When the new system gave them new ones, nobody finds a partner in the other sources. A question over both is refused with the count, and never answered with less. Change the rule of the thing (**How the key is written there**), or keep the old number in a column of the new system and choose that one.

Until a step is done, a question that needs it says which table, column or key is missing. Nothing is counted half in the old system and half in the new one.

**Both beside each other for some months.** Make a second connection, and draft the tables of the new system. Where a table of the map is to come out of the new system from a day on, its entry names the other source (the form has no field for it, so through the API or in [the files of the map](company-map-as-code.md)), and the thing has to say it too. Until it does, a question about the thing says *It says that its part "crm" is in the source "crm", and the table of "Account" is in "new-crm"*.

## What a person does

On the page **Sources** of the company map, a source that changed says so beside its state, and a box below the list says what: the column or the table, the entries that need it with everything that uses them, and what it means until somebody answers. The same box is on the page of that one source. It comes by itself while the page is open.

Everybody sees the changes of the sources that they may ask, with the entries that they may see. Who may approve in the map can answer:

- **It is the same.** The column or the table has another name now. Where exactly one new column stands at the same place with the same sort of value, it is proposed. Where several fit, a person says which. The new name goes into the entries that name the old one. They are approved by whoever pressed; a number that only uses the field keeps the approval that it had. An entry that needs several people to approve it gets the name as a draft and waits for them. A lookup with a statement that somebody wrote keeps its words: the page says so, and a person writes the new name into it. What was said once is remembered: when somebody brings an older version of the map back, the entries stop with the next look, and the name that was confirmed is proposed again. Whoever confirms a name says nothing about the rest: what got another name and another type at once is asked about its type next, and the entry waits for that answer too.
- **It is right as it is.** The type is another one, and the entries mean the same as before. They keep their approval.
- **Use it again.** The entries have all that they need again. Mostly the source is as it was: *Table KNA1 is as it was*. Or somebody has written the new name into an object by hand, and the numbers over it wait: *The map names another table now instead of KNA1*. Nothing counts again by itself, and one press brings each entry back with the approval that it had.

An entry that a person has stopped is not asked about, also when somebody stopped it while a question about it was open. What is said about the other entries of the same change does not bring it back: it stays stopped until somebody approves it again.

**Ask the agent for a repair** is there while something is gone and no program is sure of its new name, for whoever may write in the map. The model of the organisation is asked which of the names that are there now holds the same: `LAND1` is `COUNTRY` now, and the table `INVOICE_OLD` is `BILLS`. What it finds stands beside the change for everybody, with its reason (the same in another language, short for the other, the same in other words, a table with the same columns). In the map nothing changes by it. Whoever may approve looks at it and says **It is the same**, or picks another name.

- The model hears the names and types of tables and columns, and the titles and descriptions of the entries that need them, as far as the person who asks may see them. It never gets a row, and no column that Cowork hides.
- It can only choose a name that is there, of the same sort, and that the entry does not use for something else. What else it says counts for nothing.
- One press asks about 60 changes at most, in one question. It counts for the budget of whoever pressed.
- It is no help where somebody wrote the statement of a lookup, where a column has moved into another table, and where only the type is another one.

**They are all the same** answers in one press every change that has exactly one name that fits or one that the agent found, and **Use all of them again** every one that has all that it needs again. **Look** opens the entries where no answer is possible from the list, such as a column that is gone without a new one.

When an entry needs two things that changed, it counts again after both were answered. The first answer is kept. What somebody has written beside the approved text stays a draft, with the new name too.

**Look again** has the source read before its turn. Who may write in the map can press it.

A table that was not there before is told for 30 days, until an entry of the map names it. **Draft it** opens the form of a new object with that table and its columns.

Who does not look after the databases does not hear the name of a table that Cowork keeps to itself, also not as the one that could be the new name.

## Through the API

| Route | What it does | Right | Token |
| --- | --- | --- | --- |
| `GET /api/v1/orgs/{orgId}/company-map/source-changes` | what changed in each source, and what it hits | see | `company_map:read` |
| `POST /api/v1/orgs/{orgId}/company-map/source-changes/{source}` | answers one or several changes | approve | no |
| `POST /api/v1/orgs/{orgId}/company-map/source-changes/{source}/look` | has the source read again, and its keys and words counted | write | no |
| `POST /api/v1/orgs/{orgId}/company-map/source-changes/{source}/repair` | asks the agent for the new names of what is gone. It can take a minute | write | no |

An answer names the `mark` of the list that the person saw. When something else changed meanwhile, the route says 409 with `details.reason` `changed`, and nothing is decided. Where the agent cannot be asked, `details.reason` is `no_model`, `credentials`, `balance` or `budget` (409), or `busy` or `model` (503, try again).

## For developers

Everything is in `apps/platform-api/src/company-map/watch/`.

- **What is compared** is `sourceChanges` of `packages/agent-ontology/src/evidence/source.ts`, which uses the functions with which a Runtime [watches the map of an agent](../agents/map-watch.md). The rules by the clock are the same ones too (`packages/agent-ontology/src/watch`).
- **When.** Each check of a database of Cowork ends with a look at its source (`lookAfterRead`). `company_map.watch_due` runs once a minute in the worker beside that. It looks at each source that was read since the last look, which is how the tables of a Runtime come, and at each one whose entries changed, and has one read again where a second look has to decide. Everything of one look is in one transaction, so a program that is stopped in the middle leaves nothing behind, and two copies of the service do it once.
- **What is kept.** `company_map_looks` is the last look at a source. `company_map_watched` says with which tables an entry was right last, what changed for it, and what somebody has said about it, with the names that were confirmed (at most 50 for each entry). `company_map_table_prints` has those tables, each once: names and types, never a row.
- **Statements.** `readsOf` in `data-connections/statement/reads.ts` takes the tables and columns out of a statement, with the names as that kind of database takes them, and knows nothing of the source. `query.ts` holds them against the list: a column that stands alone beside several tables belongs to the one that had it.
- **The agent.** `new-names.ts` has the question and what of the answer counts, without a database; `repair.ts` collects what the person may see, asks between two transactions (`wiki/model.ts`, with the budgets and the rules for messages) and keeps what was found in `company_map_watched.answers` (`found`), until the column is there again, the name is gone too, or somebody has answered. In the local stack `infra/dev/made-up-namer.ts` answers.
- **Keys.** `partners.ts` has the lines between no change, a question and a stop, without a database. `company_map.watch_due` orders what is due, and `company_map.count_keys` counts one entry (`count.ts`) with the check that the page shows beside it (`checkMap`), between one and five at night where the organisation is, each entry at a minute of its own. What came out and the look at the source are one transaction. `company_map_key_counts` holds the last numbers, and `company_map_watched.partners` the shares that later ones are held against. No key is kept, and none stands in the record of questions.
- **Words.** `evidence/words.ts` takes the words out of the conditions of a number, and `watch/words.ts` has the rule, without a database. `count-words.ts` asks one question for each object, with the same statement as a number (`askRow` of `numbers/value.ts`). How many rows have each word stands in `company_map_key_counts.words`, and what later nights are held against in `company_map_watched.partners`. The word itself is in the number, which is in the map; the other values are counted and never read.
- **A question that failed.** `whyGone` in `data-connections/ask.ts`, the one way to a database, with the sentences of `data-connections/gone.ts`. The answer has `why: "changed"`.
- **Who is told.** `tell.ts`, with the messages `company_map.source_changed` and `company_map.source_repaired` ([all messages](notifications.md)).
- **Which way.** A source with several ways is always looked at over the same one, as long as it is there: two accounts of one database can see different tables, and that is no change.
- **The page.** `apps/web/src/company-map/sources/ChangesCard.tsx`, and its words in `changes.ts`. It asks again each 20 seconds, and each 3 seconds while a source is read.
- **A list that was cut** because a source has more tables than are kept says nothing about a table that is missing in it.

What is tried: 30 changes of ten kinds and 12 harmless ones on PostgreSQL, SQL Server, MySQL, MariaDB, Oracle and the made-up warehouses (`source-changes-tests.ts` of the Runtime), 30 such changes at once through the whole product in each kind of database that chats can ask (`planted.ts`), the rules by the clock (`watch/__tests__/judge.test.ts`), the looks (`watch.integration.ts`), the answers of people with the rights of each of them (`answers.integration.ts`), the question to the agent with a model that is wrong, slow, obeys a text or is not there (`repair.integration.ts`), who is told and who is not (`tell.integration.ts`), keys that find no partner any more in two databases that answer (`partners.integration.ts`), words that no row has any more (`words.integration.ts`), a CRM that is replaced by another one, at its place and beside it, to the last step (`across/__tests__/system-replaced.integration.ts`), what a change meets in the rest of the map, such as a version that is brought back or a decision of two people (`corners.integration.ts`), the service killed in the middle (`watch-killed.integration.ts`), and a database that answers, whose columns get other names while people ask (`real-source.integration.ts`).
