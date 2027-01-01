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
5. **The parts are put together in a closed process**, which keeps nothing.
6. **Before the answer is given, everything is looked at once more**: the right to each source, the rules for its rows, and whether the map still says what it said. When something changed
   in the meantime, there is no answer, and the sentence says so.

## All or nothing

One part without an answer, and there is no number. The sentence names the source and its reason: "ERP" gave no answer, so there is none to the whole question. What the other sources gave
is gone. There is never a part of a sum, and never a 0 in place of a reason.

## Limits

| Limit | Value |
| --- | --- |
| Letters of a question | 6,000 |
| Parts of a question | 20 |
| Questions to one source for one part | 60. A source gives so many rows at once as its connection says, and a part that needs more comes in portions |
| Keys in one question to a source | 2,000, or fewer when they are long |
| At the same time | Those of each connection: three questions of one person. A part waits up to a minute for its turn |
| Everything else | [Those of putting together](../agents/questions-across.md#limits-of-one-question), and those of each connection: bytes of a question, bytes of a day, seconds, rows |

## What is kept

One line for the whole question: who asked, from which chat, its title, the question in the names of the map, which entries of the map it rests on and in which version, what each source was
asked about with the number of its rows, its questions, bytes and time, and what became of it. Each question to a source stands in the record of its database as every other one, and
says to which question it belongs.

Never kept: a row, a number of the answer, and the keys that went from one source to the next. Where the statement of a part held keys, the record says how many there were in place of them.
Neither the question nor a key stands in a log line or in the audit log. The record is kept for 180 days and is in the exports ([data inventory](../privacy/data-inventory.md)).

Somebody else who looks at the record sees of it what they may see: nothing of a source that is not open for them, and no numbers of a source in which each person gets their own rows.

## A question that is sent twice

Whoever asks gives it an id. The same id is asked once: the second one gets the record without the rows. When the service is stopped in the middle, the question is marked as lost after a
few minutes, and the sentence says to ask once more.
