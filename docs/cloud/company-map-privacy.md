# What the company map keeps, and who sees it

This page is for whoever decides if the company map may be asked about the company's systems: owners, data protection, the works council. It says what stays with Nexgile, what never does, who sees what, and what goes to a model. The words stand in [the words of the company map](company-map-words.md).

**Each line here was tried.** The sign at its end, such as S3, names a rule in [the threat model of the company map](../security/company-map.md), with its test, or it leads to the test itself. Somebody tried more than 300 ways around these rules. They stand in [the list of tries](../security/company-map-tries.md), and each one is a test that runs again with every change of the program. What could not be stopped stands [at the end](#what-nobody-can-promise).

## In short

- Your data stays in your systems. A question goes there, its rows come back for the time of the answer, and then they are gone.
- Nobody sees more through the map than they may ask for without it.
- A program or an agent proposes. Only a person approves.

## What is kept

| What | For how long | Who sees it | Rules |
| --- | --- | --- | --- |
| The entries of the map: names of tables and columns, what they mean, rules, shares such as "98 of 100", who wrote and who approved it | as long as the organisation is there, also in older versions | who may ask the sources that the entry is about | S1, S2, D3, K4 |
| Names and types of tables and columns, as they were read last | as long as the source is connected | who may ask the source, without the tables and columns that are hidden | S1, S4 |
| Which records are the same one, such as a customer in two systems: the two keys of a pair, encrypted. Only where a person switched it on for this match | until it is switched off, or one of the sources, the match or the person who switched it on goes | who may ask both sources | K2 |
| What a source was asked: the statement, who asked, how many rows came. Never the rows. A statement can hold a name that somebody looked for | 180 days | the person, and whoever looks after the source | K1, K5 |
| What somebody asked on the page Ask, in their words, without the answer | 90 days, or until they take it out of their list | that person alone | K5 |
| Who changed, approved or stopped what, and when, in the audit log. Without a value of a source | as the [audit log](audit-log.md) | who may read the audit log | C1, K1 |
| How a source is reached: the address and the account, with its password encrypted | until the source is taken away | the address: whoever looks after the source. The password: nobody | K3 |

**Numbers that a person keeps.** Three things hold numbers of a source because somebody pressed a button for it: an answer that is [kept as a page](data-questions.md#kept-pages) with its numbers (at most 500 rows), the right answer of a question under [Quality](company-map-quality.md), and whatever somebody copies into a chat, a file or a message. The first two are shown only to people who may ask the same sources (S1, S8).

## What is never kept

| What | Where we looked | Rules |
| --- | --- | --- |
| A row that came from a source for an answer, and the keys that went from one source to the next | every table of the database, the jobs, the audit log, the log, the traces and the files, after the tests asked made-up sources with names that stand nowhere else | K1, K2, P1 |
| An answer for the next person. Each question of each person goes to the sources anew | two people who ask the same at the same moment, and one after the other | S8 |
| A password or a key of a source, in an answer, a log or an error | the same places | K3 |
| The address of a source, in the map or in its files | every answer of every address of the map | K3 |

## Who can see what

- **The source decides.** Who may not ask a source does not find it in the map: no entry, no name, no count, no gap in a list, no error that gives it away (S1, S2, S6).
- **Rows too.** Where a person gets [only some rows](data-rows.md) of a source, they get the same ones through the map, in each step of a question over several sources (S3, S5).
- **No half sum.** When one of the sources refuses, there is no number. The answer names what is missing if the person may know of it (S3, P3).
- **Together as alone.** A chat, a channel or an agent in which several people read gets only what each of them may see (S9).
- **A right that is taken away** holds from the next step on, also in the middle of a question (D3, D4).
- **Another organisation** gets the answer for something that does not exist, for each address of the map (S1).
- **Whoever looks after the databases** sees what a source was asked and by whom. They do not see the rows that came back, and not the list of questions of others on the page Ask (K5).
- **To try it as somebody** shows how many rows a person would get, never the rows. Who looked at whom stands in the audit log ([test](../../apps/platform-api/src/data-connections/__tests__/rows.integration.ts)).

## What goes to a model

- The question, the entries and the names of tables and columns that fit it and that the person may see. In a chat also the rows of an answer, because the agent works with them (S1, S2).
- On the page **Ask**, rows that the model itself has to look at. Your [rules for messages](message-rules.md) hold for them: an address or a name can be hidden before a model sees it ([test](../../apps/platform-api/src/company-map/ask/__tests__/asking-again.integration.ts)).
- When an agent [drafts the map](company-map-drafts.md): names, types, comments and counts, and the documents that you chose. No value of a row (K1, O1).
- Which model that is, and where it runs, is [your choice](ai-connections.md).

**A text that gives orders** in a row, a comment, a name or a document changes no right, no limit and no approval. The model may believe it; the program around it does not (O1, O2, O3, C1).

## What is changed in your systems

Nothing by a question. Each statement is checked before it goes, and the account should only be able to read (C5, C6, P5). [Actions](../agents/approvals.md) are another thing: each one says what it writes, and a person approves it (C1).

## When you end it

- **The switch goes off:** every page, address, tool and program of the map is closed at once, also for work that has begun (K4).
- **A source is taken away:** its account, its tables and the pairs with it go. Entries about it stay, and only people who look after the databases still see them (K2, [test](../../apps/platform-api/src/company-map/__tests__/privacy.integration.ts)).
- **The organisation goes:** everything in the first table goes with it (K4).
- **The account of a person goes:** what they wrote stays without their name. Their own questions go with them (K5, [test](../../apps/platform-api/src/company-map/__tests__/privacy.integration.ts)).
- **Before that** an owner can take out everything of the first table, but the secrets, as files ([test](../../apps/platform-api/src/company-map/__tests__/privacy.integration.ts)).

## What nobody can promise

- **What somebody has read, they have read.** An answer in a chat, a file or a mail stays where it is when the right is taken away later.
- **A number tells something.** Who may ask for the sum of everybody, and for the sum of everybody but one, knows the one. Give such a source [rules for its rows](data-rows.md), or let few people ask it.
- **Backups** hold what the database held until they are over ([how long](backups.md)).
- **Time.** A question that is refused can take a few milliseconds longer or shorter than one about something that does not exist.
