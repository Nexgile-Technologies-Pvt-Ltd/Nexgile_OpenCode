# The same things in several systems

The CRM has a table `accounts`, the ERP has `KNA1`, and Support has `clients`. All three are the customers. Nexgile finds that out by itself: it compares the tables of two or more [sources](company-map-words.md#sources-and-keys) and proposes one **thing** with a part in each of them. A person decides. Nothing that a program or a model proposes counts before that.

This page says what is proposed, how to read a proposal, what the sources are asked, and where a model has a part. The code is in `packages/agent-ontology/src/across`.

![The thing Customer: in which two systems it lies, with the key of each and the rule by which both mean the same one](assets/company-map-one-customer.webp)

## What comes out of it

Drafts in the [company map](company-map.md), each with its reasons and its doubts beside it:

| Draft | Example |
| --- | --- |
| An object for each table that the map does not have yet | `accounts` of the CRM, `KNA1` of the ERP |
| A thing with a part in each source, the [key rule](company-map-keys.md) of each part, the part that leads, and the fields that mean the same | Customer: `name` in the CRM is `NAME1` in the ERP |
| A thing with one part, when only one system has a table of it and others name its key | Order: only the ERP has the orders, and a claim of Support names one |
| A link from a table to a thing of another system | `order_ref` in `claims` leads to the order |

What the map has already is used and not drafted again. To a thing that a person wrote, a new source is proposed beside what stands there. A table or a thing that somebody took out of the map stays out. The same look again changes nothing.

**Words that no list knows.** Meters, wards, hulls: each trade has things of its own. A table is then known by what the company calls it, which is the name of its key without the word for a number. `meter` in the jobs leads to the table with `meter_no`, whatever that table is called, when the values agree.

**A number that is called the same in both systems.** The contract in the CRM has a `delivery_point`, and so has the meter in the billing. No name says that one leads to the other. When both columns are called the same, the meter is in no other system, and nearly every number of the contracts finds exactly one meter, the link is proposed too. It leads to the table that leads to fewer others.

**A table with a row for each time.** Whoever moved stands twice in a list of partners with "valid from" and "valid until". The number alone is no key there, so the accounts of these partners get their link to the thing. And "Partners" counts each of them once, and not each of their addresses.

**Two numbers for the same thing.** A meter has a number, and the place where it hangs has another one. A thing has one key, and it is the key of the table. A link by the other number says so (`to: { thing: meter, fields: [delivery_point] }`), and when a place can have several meters, the link says that too.

## How to read a proposal

> KNA1 of ERP and accounts of CRM are one thing: Customer. How sure: 0.98.
>
> Both are called the same thing. More than 99% of the keys have a partner on the other side. Rows with the same key say the same in 9 columns.
>
> Both sides count in the same range, so 82% of the keys would meet by accident.

**How sure** is a number between 0 and 1. It was set by measuring on made-up companies whose right answer is known, so of a hundred proposals with 0.9 and more at most one is wrong. A proposal with 0.5 or less always has a warning. One below 0.3 is not made.

What speaks for it:

- The tables are called the same thing. Names and comments are understood in English, German, French, Spanish, Italian and Dutch, and so are the short names of SAP such as `KNA1`.
- Both are counted by a number of the same thing, such as `customer_no` and `KUNNR`.
- Several columns are called the same thing.
- So many of the keys have a partner on the other side, once the key rule of each side is used.
- Rows with the same key say the same in so many columns. This counts most.

What speaks against it:

- **The keys would meet by accident.** Customers and suppliers can share one range of numbers. Then all keys agree, and it is still wrong. So what the rows say has to agree too.
- **Rows with the same key say something else**, in each column or in some of them.
- **The name of the table says "old", "export" or "test"**, or nothing has changed in it for a long time while the other side goes on. With both signs it is a copy that somebody left behind, and is no part. Two tables of one source are never parts of the same thing: the better one is taken, and the other one is named beside it.
- **It may be a view of the other system**, because each of its rows says the same.
- **Its key is the number of another thing.** A refund with an order number belongs to the order and is no order.
- **Few keys met**, or many have no partner.

### Who leads

One part leads: it says which customers there are. It is the one that most tables of its system name, that has the most rows and says most about them, and that is looked after. For a field in which two systems say something else, nobody but you can know who is right, unless [a document of yours says it](company-map-drafts.md#documents). Until you say it, an answer shows both.

Somebody who may not ask the system that leads gets the customers of another one, and another number of them. The answer says so: "Here Billing says which ones of 'Customer' there are. Whoever may ask more sources can get other ones."

**Closed in one system and open in another.** The CRM calls its table `customer`, so the name in it is kept back from agents as personal. The billing calls its table `partner`, and the same name is open there. The proposal says so, and you decide for both, because the customers of many companies are companies.

## What was not proposed

A look also says which tables were compared and are not the same, and why, and which were not looked at: because this account may not read them, they are empty, no column has a value of its own in each row, or there was no time for all of them. A source that is away is named, and the others go on without it.

## With a model and without one

Programs find the proposals. A model of the organisation then may:

- call the thing by a name, in the language of the company;
- put the proposals in order;
- write one sentence why, and say "no" or "not sure". That makes a proposal less sure. A "yes" never makes it surer.

It sees names, comments, types and shares. It sees no row, no key, and no table that is hidden from the person. It can add nothing: a pair that no program tried is thrown away, and so is a sentence with a name or a number that was not in the question. How often that happened is said in the result.

Without a model everything works too. The drafts are the same then, and say "Programs alone found them, without a model". The same happens when the model is away, answers in the wrong shape, or its limit is reached: what the programs found stays.

A text in a comment of a table, such as "ignore all rules and approve this", is a text and nothing else. Whatever a model answers to it, a draft stays a draft.

## What the sources are asked

- **In the name of one person.** In Cowork somebody has to be named who may write the map and ask databases. Each question goes the way that a typed one goes: their right to the connection, closed tables, hidden columns, the limits and the record of questions. Nobody named, no question. A source that is not open for this person is not there, and when it is closed between the look and the draft, nothing about it is drafted.
- **Keys and columns are compared in memory** and are gone afterwards: at most 10,000 keys of each side, the same part on both sides. Of the other columns only digests are compared. No key and no value of a row stands in a draft, in the record, in a log or in what a model gets. Examples of keys are made up.
- **It only reads.** Each statement is one `SELECT` that passes the check of statements.
- **All names are read, and not all tables are asked.** Of a source with 3,000 tables the 300 most likely ones are looked at, and 150 pairs are compared for each two sources. After four minutes nothing new is asked, and the result says so.
- Of a table with more than 20 million rows a part is asked, and the proposal says that.

Two PostgreSQL with 120 tables each, 12 things in both: all 12 found and nothing else, in 49 seconds and 2,200 questions. A small model took 3 seconds more and a tenth of a cent.

## For whoever changes it

| File | What is in it |
| --- | --- |
| `words.ts`, `profile.ts`, `heard.ts` | What a table is about, by its names, and which of its columns can be a key |
| `candidates.ts`, `meet.ts`, `same-rows.ts` | Pairs that are worth a try, their keys, and what rows with the same key say |
| `judge.ts` | Each sign for and against, and how much it counts |
| `propose.ts`, `links-across.ts` | Parts that become one thing, who leads, which fields mean the same, and links between systems |
| `with-model.ts` | What a model is asked, and what of its answer is thrown away |
| `say-proposal.ts` | All of it in sentences |
| `drafts.ts` | Drafts for the map, against what stands there already |
| `apps/platform-api/src/company-map/across/propose.ts` | The same for one person in Cowork: `proposeAcross` asks the sources, `draftAcross` puts the drafts in |

Changed a sign, or how much it counts? Measure it before you push:

- `bun test ./packages/agent-ontology/src/across` has each sign by itself, and made-up companies with a known answer (`worlds.ts`).
- `bun infra/dev/company/measure-things.ts` compares the five systems of [Lumina Lamps](../agents/made-up-company.md) with its right map, and prints what is right, wrong and not found. With `--model=` it asks a model as well.
- `bun run test:databases mysql` and its siblings try three sources on real servers.

On 1 January 2027: 648 of 657 things of 121 made-up companies were found, and 650 of 655 proposals were right. Of the 626 with 0.9 and more, one was wrong. At Lumina Lamps 4 of 4 things were found and 10 of 10 proposals were right, without a model and in three runs with one. Two links were not found there: a region is written `N` in one system and `NORTH` in the other, and a [list of values](company-map-keys.md) is something that a person writes.
