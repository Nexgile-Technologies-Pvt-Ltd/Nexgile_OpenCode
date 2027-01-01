# When a source changes

A column gets another name in the ERP on a Sunday. On Monday no number is wrong: what rests on the column gives no answer, says why, and one press of a person puts it right.

It belongs to [the company map](company-map.md) and stands behind its switch, `cloud.company_map`, which is off. The words of this page are those of [the word list](company-map-words.md).

## What happens by itself

The names and types of the tables of a [source](company-map-sources.md) are read once a day, and when somebody presses **Check**. At that moment they are held against what each approved entry needs. No row is read, and no database is asked for it.

| What happened in the source | What the map does |
| --- | --- |
| A new column, another order, more room for a text or more digits, a new table, a column that no entry names is gone | nothing |
| A column that an entry needs is gone | the entry is outdated at once |
| It holds something else now: a number is a text, a day is a text | the entry is outdated at once |
| A moment has a time zone now and had none before, or the other way round | the entry is outdated at once, because each day begins at another hour |
| A whole table is gone | the source is read again half an hour later, because a new release can take a table away for some minutes. Is it still gone, its entries are outdated |
| A type that the company made itself, which nobody can judge | somebody is asked. The entries stay in use for 7 days, and then they are outdated |
| The source is away, asleep or slow | nothing: that is no change |
| The account lost the right to a table | it looks like a table that is gone, and the sentence says that it can be this. For a single column the sentence says that the account may not read it |

**Nobody has to wait for the next day.** A question whose database does not know a table or a column any more, or whose account lost a right, has the tables read again at once. It waits for that, 20 seconds at most, and says itself what is gone: *The column "LAND1" of the table "dbo.KNA1" is gone. It is probably called "COUNTRY" now.* So it is on the page **Ask**, in a chat, on a kept page and for a question that is asked by the clock. A name that was never there is a mistake in the question, and nothing is read for it. No question is asked again with the other name by itself.

**An outdated entry gives no answer in any part of the product.** All of them read the map through one function, and it gives only what counts. An entry that names an outdated one, such as a number over the table, gives none either, and names what is missing.

All entries that one look stops make one version of the map, however many there are.

**Who hears of it.** Whoever is responsible for an entry gets a message and an email: the source, what it means, the entry and how many others. One look sends each person one message, however many tables changed. The next looks find the same and say nothing. When somebody else has put it right, they hear that too. Where nobody is named, or only a role, it goes to who approved the entry, and without one of them to everybody who may approve. Nobody hears of an entry that they may not see: with a source that is not for them, the message goes to the next one in this order.

## What a person does

On the page **Sources** of the company map, a source that changed says so beside its state, and a box below the list says what: the column or the table, the entries that need it with everything that uses them, and what it means until somebody answers. The same box is on the page of that one source. It comes by itself while the page is open.

Everybody sees the changes of the sources that they may ask, with the entries that they may see. Who may approve in the map can answer:

- **It is the same.** The column or the table has another name now. Where exactly one new column stands at the same place with the same sort of value, it is proposed. Where several fit, a person says which. The new name goes into the entries that name the old one. They are approved by whoever pressed; a number that only uses the field keeps the approval that it had. An entry that needs several people to approve it gets the name as a draft and waits for them.
- **It is right as it is.** The type is another one, and the entries mean the same as before. They keep their approval.
- **Use it again.** The source is as it was. Nothing counts again by itself, and one press brings each entry back with the approval that it had.

**They are all the same** answers in one press every change that has exactly one name that fits, and **Use all of them again** every one whose source is as it was. **Look** opens the entries where no answer is possible from the list, such as a column that is gone without a new one.

When an entry needs two things that changed, it counts again after both were answered. The first answer is kept. What somebody has written beside the approved text stays a draft, with the new name too.

**Look again** has the source read before its turn. Who may write in the map can press it.

A table that was not there before is told for 30 days, until an entry of the map names it. **Draft it** opens the form of a new object with that table and its columns.

Who does not look after the databases does not hear the name of a table that Cowork keeps to itself, also not as the one that could be the new name.

## Through the API

| Route | What it does | Right | Token |
| --- | --- | --- | --- |
| `GET /api/v1/orgs/{orgId}/company-map/source-changes` | what changed in each source, and what it hits | see | `company_map:read` |
| `POST /api/v1/orgs/{orgId}/company-map/source-changes/{source}` | answers one or several changes | approve | no |
| `POST /api/v1/orgs/{orgId}/company-map/source-changes/{source}/look` | has the source read again | write | no |

An answer names the `mark` of the list that the person saw. When something else changed meanwhile, the route says 409 with `details.reason` `changed`, and nothing is decided.

## For developers

Everything is in `apps/platform-api/src/company-map/watch/`.

- **What is compared** is `sourceChanges` of `packages/agent-ontology/src/evidence/source.ts`, which uses the functions with which a Runtime [watches the map of an agent](../agents/map-watch.md). The rules by the clock are the same ones too (`packages/agent-ontology/src/watch`).
- **When.** Each check of a database of Cowork ends with a look at its source (`lookAfterRead`). `company_map.watch_due` runs once a minute in the worker beside that. It looks at each source that was read since the last look, which is how the tables of a Runtime come, and at each one whose entries changed, and has one read again where a second look has to decide. Everything of one look is in one transaction, so a program that is stopped in the middle leaves nothing behind, and two copies of the service do it once.
- **What is kept.** `company_map_looks` is the last look at a source. `company_map_watched` says with which tables an entry was right last, what changed for it, and what somebody has said about it. `company_map_table_prints` has those tables, each once: names and types, never a row.
- **A question that failed.** `whyGone` in `data-connections/ask.ts`, the one way to a database, with the sentences of `data-connections/gone.ts`. The answer has `why: "changed"`.
- **Who is told.** `tell.ts`, with the messages `company_map.source_changed` and `company_map.source_repaired` ([all messages](notifications.md)).
- **Which way.** A source with several ways is always looked at over the same one, as long as it is there: two accounts of one database can see different tables, and that is no change.
- **The page.** `apps/web/src/company-map/sources/ChangesCard.tsx`, and its words in `changes.ts`. It asks again each 20 seconds, and each 3 seconds while a source is read.
- **A list that was cut** because a source has more tables than are kept says nothing about a table that is missing in it.

What is tried: 30 changes of ten kinds and 12 harmless ones on PostgreSQL, SQL Server, MySQL, MariaDB, Oracle and the made-up warehouses (`source-changes-tests.ts` of the Runtime), the rules by the clock (`watch/__tests__/judge.test.ts`), the looks (`watch.integration.ts`), the answers of people with the rights of each of them (`answers.integration.ts`), who is told and who is not (`tell.integration.ts`), and a database that answers, whose columns get other names while people ask (`real-source.integration.ts`).
