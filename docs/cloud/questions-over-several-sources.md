# One question over several sources

"How much turnover do we make with customers that have an open complaint?" The complaints are in Support, the turnover is in the ERP, and neither knows the other one. With the
[company map](company-map.md) one question gets one answer out of both. This is the part ACR-3 of the plan (#2424). It is behind the switch `cloud.company_map`
([kill switches](../runbooks/kill-switches.md#cloudcompany_map)), and it asks the databases of the organisation, so it needs `cloud.data_agent` too. How parts are planned and put
together is on [its own page](../agents/questions-across.md), which holds for a Runtime too. This page says what Cowork does with it.

## How a question is answered

A question is one SELECT over the names of the map: `customer`, `complaint`, `invoice`. Which source a name lies in, who writes the number of a customer in which way, and which rows a
person may see is not in the question.

1. **What counts in the map for this person today is read.** A draft, an entry that is over, and everything that rests on a source that they may not ask do not exist: the sentence is the
   same as for a name that nobody ever wrote.
2. **A program makes the plan**: who is asked what, in which order, and which numbers of customers go on to the next source. No model has a say in it.
3. **All sources are looked at before the first one is asked.** When one of them says no, such as that the day of this person is used up there, none is asked.
4. **Each part is asked the one way to a database** (`data-connections/ask.ts`), as a question of this person: their right, hidden columns, whose rows they see, the limits, the record
   and the audit log are those of a question that they typed. There is no second way.
5. **Where two lists have no number in common, an approved [match](../agents/matching.md) of the map says which records are the same.** Both lists are read in the name of this person, with
   their rights and limits, and each list is a question in the record. Only pairs that are surely the same count. The answer says for how many records the match was needed. Where there can be
   no pairs, such as for lists that are too long, the answer comes without them and says why. When there are none only at this moment, because a source broke or the machine has no room, there
   is no answer: it would be another number than a minute before.
6. **The parts are put together in a closed process**, which keeps nothing.
7. **Before the answer is given, everything is looked at once more**: the right to each source, the rules for its rows, and whether the map still says what it said. When something changed
   in the meantime, there is no answer, and the sentence says so.

## Numbers that are made of several sources

"Claims for every 1,000 orders", the turnover with the customers of a region that only the CRM knows, or the turnover beside the complaints of each region: a question about such
[numbers of the map](../agents/questions.md#a-number-over-several-sources) is asked like every other one, and everything on this page holds for it. Two things are different inside:

- **Each sum has a plan of its own**, so that no row counts twice, and a program puts the sums together. All of them are one question: one line in the record with the parts of all
  plans, one look at all sources before the first one is asked, and one answer or none.
- **Some parts are known only when others have answered.** An amount in two currencies is asked for once more, by month and currency, together with the rates. Such a part is looked at right
  before it is asked, and then stands in the record like the others.

Whoever may not ask one of the sources gets no number, and the sentence names the number and not the source. The record also names what the number is made of: the other numbers, links and
things behind it. When one of these entries is changed while the question runs, there is no answer.

## All or nothing

One part without an answer, and there is no number. The sentence names the source and its reason: "ERP" gave no answer, so there is none to the whole question. What the other sources gave
is gone. There is never a part of a sum, and never a 0 in place of a reason.

A refusal says what has an answer in its place, and a program finds it, not a model:

- **A source is away, its day is used up or it would be too large**: what each of the other sources holds of the question. "ERP does not answer now. Without it you can ask about Complaint
  (Support) and Account (CRM)."
- **Too many rows have no partner**: how many, and that the same about the one thing alone has a number. "40 of 100 rows of Complaint in Support (40 %) have no Customer in ERP. That is too many for a
  number: it would look right and be wrong. What can be answered is the same about Complaint (Support) alone."
- **Each of them** names up to three pages, words or tables that are closest to the question and have an answer now ([Ask](company-map-ask.md)). Nothing of the source that is away is among them, also
  no number that needs rows of it beside those of another source.

Only somebody who may still ask all of these sources hears their names. In a channel of Slack or Teams the reason stands without the name of a source, because others read it too. A program gets the
same in words in the message of the refusal, and the pages get it as fields (`instead` and `closest`).

## In a chat

An agent of Cowork has three more tools while the person it works for may ask something of the company map, next to those for [single databases](data-connections.md):

| Tool | What it gives |
| --- | --- |
| `company_map_search` | What fits the words of a question: tables, numbers, links and right examples, over all sources that the person may ask, and how a question is written. Those that fit best stand there in full, up to about 16,000 letters, and up to 40 others by their names |
| `company_map_read` | Tables of which the agent saw only the name, in full |
| `data_ask` | The answer to one question with the names of the map: the rows, what follows from them, which sources gave it, which steps it took, which entries it rests on, and what is missing |

- **The agent says what is wanted, never how it is fetched.** It gets one sentence for each step, and not the statements that were sent. It cannot choose the order, and it cannot send a part
  of its own.
- **It works for the person who wrote the message.** When nobody is behind a message, or several people are, nothing is asked. Who else reads the chat, or whether it goes to a channel
  outside of the app, counts as it does for a [question to one database](data-rows.md).
- **When something that it names is [stopped](company-map-changes.md)**, such as a number whose column is gone, the question is refused before anything is asked, and the sentence says the name and the reason.
- **When a source is away, the answer has no number**, and the agent hears that it may not put one together out of the others.
- **It can still write a statement for a single database** when the map does not know something. The card of such an answer says that it is not out of the company map, as long as
  there is one that the person may ask.
- What stands in the map and in the rows was written by people. The agent gets both in marks, as data and not as orders.
- The unit of a number in the card is the one of the map, whatever the agent calls it. The card also says [what of the map counted](data-questions.md#with-the-company-map), and whether the
  number is an approved one.
- In the mode **Data** the agent looks into the map first, and counts the second way with the map too where it knows one.

A card over several sources can be [kept as a page](data-questions.md#a-page-over-the-company-map), asked again by itself, and sent every Monday.

A runner that is older than the platform knows none of these tools and goes on with the single databases, and a newer runner at an older platform has no map. An agent that somebody started
before the switch was turned on gets the tools with its next message.

## In Ask

[Ask](company-map-ask.md#with-the-company-map-over-several-sources) needs no workspace: the page, Home, the chat without a workspace, chat programs, and the questions of the page
[Quality](company-map-quality.md). Its model writes the question with the names of the map, twice where it knows a second way, and everything on this page holds for both. What was counted so is
counted again the same way, without a model, as long as the map says the same and nobody changed a note.

## What stands with each answer

A program counts all of this, and no model has a say in it. It is the same on a card in a chat, in Ask, in Slack and Teams, in an email, in the terminal and in the answer of a tool.

- **Where it comes from**: each source with the time at which it was asked, what it was asked about and how many rows came. A source that was asked several times at the same time is named once, with
  a line for each part. Of a copy, how far it is behind.
- **What found no partner**: "3 of 1,204 rows of Complaint in Support (0.2 %) have no Customer in ERP, so they are not in this answer." Up to 2 % it stands below the answer, above that
  beside the number. Above 20 % there is no number. Each link of the map can have [other borders](../agents/package-format.md).
- **Who was chosen and has no partner.** "Claims of customers with a service contract": most customers with a contract never had a claim, so that Support does not know them says nothing. A claim is
  missing only when its customer has no partner in either of the two lists. So when more than the first border of those that were chosen have none, the claims are counted from their own side too:
  of 366 customers with a contract whom Support does not know, and 12 clients whom the CRM does not know, at most 12 can be missing, and these 12 decide whether there is a number. The card names
  both. That second count is asked only then. Whoever may see only some of these clients gets the number, with the 366 beside it and the sentence that nobody counted the clients. Only when not one
  of more than 20 has a partner is there no number: the two lists do not find each other then. It is the same for a number of the company: "claims" for the customers with a contract.
- **What nobody could count**, and why: whoever may see only some of the partners is not told that one is missing, and not how many.
- **Inside one source nobody counts it.** An order whose customer is missing in the same database is left out in silence, as in every question to one database. To count them, a source would be asked
  once more for each of its own links, and a database that looks after its links has none.
- **Two things that are not about the same.** Somebody sees the shipping costs of all regions and the turnover of the north alone. Then a share of both is the share of nobody, and it stands beside
  the number: "All rows count in Shipping costs, and only those that you may see in Turnover." The number stays, because only the source knows whether its rule leaves out a row at all.
- **A share that looks into a second source for each row.** "Returns that were paid back on time" has every return of the warehouse, and the money of the north alone: nearly all the others look
  as if nobody had paid. So beside the number stands which table was seen whole and which one only in part, and that the number can be wrong.
- **What only looks as if it were not there.** "Customers without an open order", or the day of an order that is empty at a return: where somebody sees only some of the orders, there can be one that
  they may not see, and the card says so. It tells nobody whether there is one.
- **Whether it was counted in two ways, and in which other system.** "Counted in two ways, also in CRM": the customers with an invoice were counted in the ERP and once more in the CRM, and both say
  the same. The model is told to begin in another source that holds the same, where there is one, and a program compares the two. When they differ there is no number. A number that people approved is
  used as it is, and is not counted again.
- **A line without a name.** Customers without a region have a line of their own, called "(empty)" in the table, in the drawing, in a chat program and in the terminal.
- **Up to when a table goes.** Many tables are filled at night, and some nights the filling fails. "How much did we sell today?" then counts to a 0 that is right for the database and wrong for the person.
  So a question for days up to today, or for days of the last twelve months, also asks for the newest rows of its table, and the card says beside the number: "The newest “Sold at” in “Sales” is 28 Dec
  2026, 06:20. What happened after that is not counted here." When it is said, whose rows they are and what counts as missing is
  [the same as in a Runtime](../agents/questions.md#up-to-when-a-table-goes). The small question goes to the source in the name of the person, with the limits of its connection, and stands in the
  record of the source and not among the steps of the plan. It has five seconds. When it gives nothing, the answer stands without the sentence. What it gave is kept: up to an hour for a table that is
  up to date, and a minute for one that is not. Of an app, such as Salesforce, nobody asks it: it is asked as it is at this moment.
- **Which days have no line.** "Claims for each day from 28 November to 2 December", and on the first of December nobody wrote one: four lines come, and a chart puts the second beside the thirtieth. The
  card says "Nothing was found for 2026-12-01." The same holds for weeks, months, quarters and years, between two lines and where the time that was asked for begins and ends. More than twelve of them
  are counted: "From 2026-01-01 to 2026-12-31, 104 of 365 have no line, because nothing was found for them." It is not said of a day that is still to come, of a week or a month of which only a part was asked for, and of an
  answer that leaves lines out on purpose, such as the weekends. Where the card says already up to when the table goes, nothing is said of the days after that
  (`packages/agent-spec/src/asked/no-lines.ts`).
- **What else the program did or left out**: amounts that were changed into another currency and with which rates, a number that is empty and why, a source that begins later than the time in
  the question, a table of which this person sees only a part, which one of two systems a value is taken from. A person reads it in the language of the app, an agent in English
  (`packages/shared/src/databases/answer-notes.ts`). A new sentence of a program without a text there stands on the card as it is, and a test asks for the text.

## How it was worked out

The view **Data** beside a chat shows the plan of the last answer over several sources, and the button **How it was worked out** at a card shows the plan of that answer. The plan has one
step for each source, in the order in which they were asked, and a last step for what was put together here.

- A step names the source and what it was asked about in the words of the map, for how many values of which field when it was asked for those that another step found, how many rows came,
  how long it took, what it read and how it ended. While the question runs, the steps fill up.
- **What was sent to …** opens the statements of that source. Where a statement held keys of another source, their number stands in place of them.
- Below stands the question in the words of the map, with links to the entries that it rests on.
- Each number of the map that the answer uses has a card: its formula, which rows count, and what of it lies in different sources, such as **Customer and Order**. Each row is counted once. Of a
  number that is made of several sums, each sum was worked out where its rows lie. The card shows what the number said when it was asked, and only to whoever may ask all of its sources.
- A number that holds two sums against each other asks each source for its first day too. Such a step says **first day of Complaint**: a source that begins later would give a share of nothing.
- When a source said no, its step has the reason, and the last step says that nothing was put together.

Programs read the same at `GET /api/v1/orgs/:orgId/data-questions-across/:questionId` with the scope `data:read` ([API tokens](api-tokens.md)).

### Who sees it

| Who | What they see |
| --- | --- |
| Whoever asked | Everything. Of a source that was closed for them since, the step says only that there was one |
| Who looks after the databases (`data.manage`) | Everything, also the name of a source that was taken out |
| Others in the workspace of the chat | The same, as long as every source of the question is open for them, and without the numbers of a source in which each person gets their own rows. Of a question in which one source is closed for them, or which was refused before a source was asked, they see nothing |
| Everybody else | The same answer as for an id that nobody has |

## Limits

| Limit | Value |
| --- | --- |
| Letters of a question | 6,000 |
| Parts of a question | 20, and 60 in all for numbers that are made of several sources |
| Words that are looked up in the map at once | 2,000 letters |
| Tables that are read at once | 10 |
| Questions to one source for one part | 60 |
| Lines of one part | 60 times the rows that its connection gives in one answer, so 60,000 at first. They come up to 10,000 at a time: nobody sees them, and a source that adds up reads its whole table for each portion, which counts for the day of the person |
| Keys in one question to a source | 2,000, or fewer when they are long |
| At the same time | Those of each connection: three questions of one person. A part waits up to a minute for its turn |
| Everything else | [Those of putting together](../agents/questions-across.md#limits-of-one-question), and those of each connection: bytes of a question, bytes of a day, seconds, rows |

## What is kept

One line for the whole question: who asked, from which chat, its title, the question in the names of the map, which entries of the map it rests on and in which version, what each source was
asked about with the number of its rows, its questions, bytes and time, and what became of it. Each question to a source stands in the record of its database as every other one, and
says to which question it belongs.

Never kept: a row, a number of the answer, and the keys that went from one source to the next. Where the statement of a part held keys, the record says how many there were in place of them.
Neither the question nor a key stands in a log line or in the audit log. The record is kept for 180 days and is in the exports ([data inventory](../privacy/data-inventory.md)).

In the folder of the chat, in the workspace of the person, stand the rows of an answer as a file, as they do for a question to one database: the card and the table are drawn from it.

## A question that is sent twice

Whoever asks gives it an id. The same id is asked once: the second one gets the record without the rows. When the service is stopped in the middle, the question is marked as lost after a
few minutes, and the sentence says to ask once more.
