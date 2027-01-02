# How large

This page helps you to choose the size of an installation: how many programs of the Runtime, how many processors and how much memory they need, and how large the database gets. Every number was measured with the real program on a real PostgreSQL. Only the two columns for [2,000 and 20,000 people](#for-100-2000-and-20000-people) are computed, and they say so. What we did not measure stands [at the end](#what-was-not-measured).

- [Choose a size](#choose-a-size)
- [What a case was](#what-a-case-was)
- [The company map](#the-company-map)
- [Everything at once](#everything-at-once)
- [For 100, 2,000 and 20,000 people](#for-100-2000-and-20000-people)
- [What takes the time](#what-takes-the-time)
- [The database](#the-database)
- [How far away the database is](#how-far-away-the-database-is)
- [Many cases that wait](#many-cases-that-wait)
- [Bad days](#bad-days)
- [Weeks](#weeks)
- [Measure it yourself](#measure-it-yourself)
- [How it was measured](#how-it-was-measured)
- [What was not measured](#what-was-not-measured)

## Choose a size

| | Small | Medium | Large |
| --- | --- | --- | --- |
| Programs of the Runtime | 1 | 1 | 2 |
| Processors for the programs | 1, together with PostgreSQL | 1 | 2, one for each program |
| Processors for PostgreSQL | the same one | 1 | 2 |
| **Cases in an hour** | **33,750** | **60,750** | **121,500** |
| Most memory of one program | 343 MiB | 356 MiB | 345 MiB |
| What the gateway adds to a read, for 95 of 100 | 31 ms | 14 ms | 18 ms |
| What the gateway adds to an action, for 95 of 100 | 80 ms | 34 ms | 40 ms |
| Cases of the day that were right | 10,000 of 10,000 | 10,000 of 10,000 | 10,000 of 10,000 |

**Cases in an hour** is the highest rate at which the gateway added at most 100 ms to 95 of 100 calls, and no work piled up. It is where the installation is at its end, not where you should run it. Take a size whose number is at least twice what comes in your busiest hour, because work does not come evenly.

The medium size was measured once more on the next day, with everything that had changed in the Runtime until then: 68,344 cases in an hour, at most 419 MiB, and the gateway added 16 ms to a read and 41 ms to an action. Two measurements of the same version can lie as far apart, so do not plan with the last few percent of a number.

10,000 cases in eight hours are 1,250 an hour, which the small size carries many times over. **Take two programs all the same.** The second one is not for the speed. It goes on when the machine of the first one fails, and while you [update](install.md#updates).

In the values of the chart, the sizes are:

| | `replicas` | `resources.requests` of each | `resources.limits` of each |
| --- | --- | --- | --- |
| Small and medium, with a second program for safety | 2 (as it comes) | `cpu: 250m`, `memory: 512Mi` (as it comes) | `memory: 1Gi` (as it comes) |
| Large | 2 | `cpu: "1"`, `memory: 512Mi` | `memory: 1Gi` |

**The database comes first.** Two programs with only one processor for PostgreSQL carried 67,500 cases in an hour, hardly more than one program, and the gateway added 641 ms to an action in the day before that. So give PostgreSQL a second processor before you give the Runtime a third program.

## What a case was

A refund, as a finance team has it, in 8 steps: 3 calls of a model, 2 reads, 1 action that books money, a rule and a choice. One case in ten waited for a yes of a person. One in twenty was sent twice, and was one case all the same. A model answered after 1 second, and the two business systems after 20 ms.

So a case took 3.2 seconds, and nearly all of it was the model. Your cases have other steps. More calls of a model make a case longer and cost the Runtime little. Reads and actions are what it works for: count yours, and compare them with the 3 of this case.

After each run, a program put what the Runtime said about each case beside the books of the finance system. In all runs on this page, no payment was lost, none was made twice, and no case stayed open.

## The search by meaning

With the [model on this machine](search.md#the-model-on-this-machine), a container needs 3 GiB in place of 1 GiB. Its processes have the lowest priority of the system, so agents do not become slower, and one processor reads about 250 pages of documents in six minutes. With a model of a vendor, a container needs nothing more.

In the database, a part of a document with 200 words takes about 8 kB, with its vector of 384 numbers and all indexes.

## A package or a document that needs much memory

The Runtime reads the text of a [document](knowledge.md) and [checks and reads a package](releases.md#how-long-the-check-may-take) in a process of its own. Such a process lives in the same container and shares its memory. Most need less than 250 MB. A document may take up to 768 MB, and up to three are read at the same time, of those with 25 MB or more two. The size of the file says little about it: [files of 100 MB](files.md#what-it-takes-to-read-one) took between 130 and 280 MB, because only the places that are needed are read. The check of a package may take up to 1 GB: one of 13 MB needs about 550 MB, and the largest that there can be 700 MB. The comparison of two releases for a page of the Console may take up to 1.5 GB, one at a time.

Kubernetes ends all processes of a container together when they have more than `resources.limits.memory`. So each of these processes is watched. When less than 128 MB of the container are left, the one with the most memory is ended, and it begins once more when no other one is at work. If there is no room for it then either, the document counts as too large to be read, and the release or the draft is refused with a sentence that says that the container needs more memory. The Runtime and its runs go on.

A container with 1 GiB, whose Runtime has 350 MB, leaves about 580 MB for them. If people hear that a document is too large which they have to use, or that the Runtime has too little memory for a package, give the container more memory: 1.5 GiB are enough for the largest package. This works on Linux, where the system tells how much memory a container has.

**A package that comes anew every night** stays in memory for a while with what it brought: a price list of 19 MB takes about as much there, and a package can have 20 MB. Each program keeps the last 100 releases that somebody needed. Of those that nobody has asked for in ten minutes it keeps only as many as fit into 64 MB, in each of the three places that need them, and reads an older one again when a case comes back to it. So a program does not grow with the weeks. Only releases in use at the same time add up: with five agents that have 15 MB each, count 75 MB.

## Reads that bring very much

A read may bring up to 10 MB, and a run holds what it has read until it ends. So the runs of one program [hold 150 MB together](engine.md#runs-that-hold-much), only three large answers are looked at, at the same time, and what does not fit waits.

Measured with the real program in a container with 1 GiB (1,074 MB), all runs of a line begun at the same moment:

| Runs | Each of them reads | All were done after | Most memory | Slowest answer to somebody else |
| --- | --- | ---: | ---: | ---: |
| 20, and we ended the program hard twice in the middle | 3 lists of 50,000 rows, 7.8 MB each | 6.7 minutes | 961 MB | 3.0 seconds |
| 10 | 3 lists of 130,000 short rows, 9 MB each | 4.4 minutes | 955 MB | 3.9 seconds |

What the functions of [action workers](workers.md) give comes in by the same rule. 100 answers of 9 MB at the same moment were all taken after 23 seconds, with up to 891 MB, and others had their answer within 0.6 seconds.

No run failed, and the system never had to end the program. So such runs do not need more memory. They need time: one such list takes five to nine seconds of a processor, and everything else is slower meanwhile. A read that asks the system only for the rows and fields that the case needs helps more than a larger machine.

## Sealed boxes

Programs run beside the Runtime, on machines of their own or on the same one ([sealed-box.md](sealed-box.md)). A box may take one processor, and 804 MB of memory with the usual limits: 512 MB for the program, 100 MB for its folder, and 192 MB for the box itself. So ten boxes at the same time (`most: 10`, as it comes) need at most 8 GB. A box that waits or adds up a small table takes far less.

Fifty programs that used all four processors of a machine at once did not hold up a Runtime on the same machine: each request was answered within 10 ms.

## The company map

An agent that asks [several systems for one question](questions-across.md) needs more than one that reads a case: the Runtime asks each system, checks every row, and a [closed process](questions-across.md#what-holds-it-back) puts the rows together. We let people ask the agent of the made-up company, which has five systems: a CRM, an ERP, Support, a warehouse and Salesforce. Each person asked again 3 to 7 seconds after the answer was there, without a break, and every answer was compared with the one that they got alone. The model answered at once, so add the seconds of yours.

| | 1 processor | 2 processors | 2 processors, 1,200,000 orders in the ERP |
| --- | ---: | ---: | ---: |
| 10 people who go on asking: answers in a minute | 85 | 105 | 82 |
| One system, for 95 of 100 | 1.9 s | 0.4 s | 1.6 s |
| Two systems, for 95 of 100 | 3.1 s | 1.1 s | 3.7 s |
| Three systems, for 95 of 100 | 3.8 s | 1.4 s | 4.4 s |
| 50 people who go on asking: answers in a minute | 95 | 251 | 116 |
| Two systems, for 95 of 100 | 30 s | 8.3 s | 25 s |
| 100 people who go on asking: answers in a minute | not tried | 253 | not tried |
| Most memory of the program, and of all closed processes together | 995 and 959 MiB | 1,131 and 957 MiB | 1,501 and 1,090 MiB |
| Wrong answers, and closed processes that were left at the end | 0 and 0 | 0 and 0 | 0 and 0 |

The first two columns are the company with 60,000 orders.

- **One answer costs about half a second of a processor.** So two processors give at most 250 answers in a minute, and then everybody waits. Plan with half of it. Somebody at work reads an answer and asks the next one after a minute or two, so two processors carry about 125 people who have such a conversation at the same moment.
- **Give the Runtime 3 GiB of memory** in place of the 1 GiB of the chart (`resources.limits.memory`) when its area has the part `across`: the closed processes count with it. At most 8 of them work at the same time, or 10 when questions go to [Salesforce, SAP, ServiceNow or Dynamics](app-sources.md), and each may take [1 GB](questions-across.md#limits-of-one-question) for a question over millions of rows. Whoever asks such questions all day needs 10 GiB. When the memory is used up, a closed process is ended first, and its question says so.
- **A large system costs more on both sides.** With 1,200,000 orders one answer took the Runtime nearly a second of a processor, and a question for the turnover of a year reads all orders of the year in the ERP. Take a copy of the database for the questions where you have one.
- **Rules about rows need memory in the database.** A rule such as `region in (select …)` is quick in PostgreSQL as long as the list of the rule fits into `work_mem`, and without that it is read again for each row. 64 MB were enough here, the 4 MB that it comes with were not.
- **The same in Nexgile Cloud** was measured with the platform around it: [limits under load](../cloud/limits-under-load.md#the-company-map).

## Everything at once

An installation does not only work on cases. For five minutes, all of this happened at the same time on **one machine with 4 processors** that also carried PostgreSQL, the boxes and everybody who asked:

- 200 people each had a conversation with an agent, and wrote again 7 to 23 seconds after the answer was there.
- 50 events a second came from another system, and each began a run.
- 20 programs of agents ran in sealed boxes, and 10 reports were written as files.
- One refund a second went through the gateway, and people said yes to one in ten.
- Somebody opened one page of the Console after the other.

| | One program | Two programs |
| --- | ---: | ---: |
| Events taken, lost, and doubled | 15,000, 0, 0 | 15,000, 0, 0 |
| Refunds that were booked right, of 300 | 300 | 300 |
| Messages without an answer, programs without a result, reports not written | 0 | 0 |
| Answers in conversations | 1,457 | 1,894 |
| Programs that ran in a box, and reports | 195 and 104 | 291 and 176 |
| An answer in a conversation, in the middle | 12.1 s | 14.1 s |
| The slowest 5 of 100 answers waited more than | 70 s | 32 s |
| Another system hears that its event was taken, for 95 of 100 | 0.5 s | 0.8 s |
| A page of the Console, for 95 of 100 | 0.39 s | 0.63 s |
| The slowest page of the Console, for 95 of 100 | 0.56 s | 1.05 s |
| What the gateway adds to a read, for 95 of 100 | 0.8 s | 1.1 s |
| What the gateway adds to an action, for 95 of 100 | 2.1 s | 2.5 s |
| Most memory of one program | 713 MiB | 670 MiB |
| Processors: each program, and PostgreSQL | 0.94 and 1.13 | 1.18 and 1.17 |

**This is more than one program carries well.** It has one processor to work with, and that was full. Nothing was lost and the pages stayed quick, but whoever talked to an agent waited 12 seconds where the model alone needs one or a few. The second program answered 30% more messages and halved the longest waits. It did not make the pages quicker, because all 4 processors of the machine were full by then. So with a load like this, take two programs and give each one a processor that nobody else uses, and PostgreSQL two more.

The same was done while things went wrong: at this size with the database away for a minute and a clock that was an hour ahead and then an hour behind, and smaller with a disk that was full for some seconds. Nothing was lost or done twice there either ([`everything-goes-wrong`](../../infra/load/README.md#the-agent-runtime)).

## For 100, 2,000 and 20,000 people

A Monday morning of a whole company, with every part of the area on: people look at pages, talk with agents and search, orders come in from another system and each begins a run, agents write reports, programs run in boxes, judges look at a sample, and large files arrive. We measured it with 100 and with 400 people. **The numbers for 2,000 and 20,000 people are computed from these two**: what an empty installation needs, and what each hundred people add. Take them for a first order of machines, and [measure](#measure-it-yourself) before you rely on them.

| | 100 people | 400 people | 2,000 people | 20,000 people |
| --- | ---: | ---: | ---: | ---: |
| How we know | measured | measured | computed | computed |
| Conversations at the same time | 15 | 60 | 300 | 3,000 |
| Runs in an hour | 20,000 | 49,000 | 200,000 | 1,900,000 |
| Processors for all programs of the Runtime | 1.6 | 1.9 | 3.3 | 19 |
| Programs of the Runtime | 2 | 2 | 5 | 21 |
| Processors for PostgreSQL | 0.5 | 0.9 | 3.5 | 32 |
| Connections that PostgreSQL has to allow | 43 | 43 | 106 | 442 |
| Most memory of one program | 606 MiB | 789 MiB | 1 GiB | 1 GiB |
| What the database grows by in an hour of such a morning | 0.9 GiB | 1.6 GiB | 5.2 GiB | 46 GiB |
| The first word of an agent, beside a quiet minute | 1.1 times | 1.6 times | | |
| The slowest of the ten most used pages, for 95 of 100 | 0.2 s | 1.2 s | | |

- **Give the Runtime processors, and then PostgreSQL.** A program of the Runtime works on one processor for the most part, and on a second one for files, for encryption and for the programs that write reports. So count one program for each processor of the table, and one more, which carries the work while another one is updated or has failed. We had two in both runs, so with 400 people each of them was full.
- **Boxes, the object store and the search by meaning are not in these numbers.** They ran on the same machine: with 400 people, 4 programs in [boxes](sealed-box.md) at a time took up to 4 processors more when they were free. Give the boxes a machine of their own from about 1,000 people on.
- **The database grows with the runs.** One run needs about 34 KB in it, with its record. How long it stays is your [setting](record.md#how-long-it-stays).
- **One limit that all runs of an area share** is one row of the database, and each action that counts against it waits for the one before. That row took at most 1,100 actions a second with the database on the same machine, 247 with 1 ms on the way to it, and 82 with 5 ms. The 2,000 people of the table do 50 a second. With 20,000 people it is 500 a second: then give each action, or each group of agents, a [limit](package-format.md#actions) of its own.

**On the way there, everything broke.** With 400 people we took away, in two hours and one after the other: a program of the Runtime, the database (which changed over to its standby), the object store, the index of the handbook, the service of the boxes, the model and the line to Studio, each twice, and the last ones two at a time. One program stood still, one clock was five minutes wrong, and an operator stopped the area. (The full disk of the database was tried in a smaller run of the same kind.) The Runtime was updated from the version before, went back, and was updated again. 102,000 runs were given. **None was lost, none was done twice**, and after each break all was as before in at most 110 seconds, most of the time within 40. At the end the database went back to a copy that was 44 minutes old, and the [list of what was done outside](restore.md) since then was whole.

The large files of that run had 50 MB each. **[Files of 100 MB](files.md#how-large-files-can-be)** were tried in a short run with 100 people, two at a time, while the object store was away, a program lost its power and the database changed over: each came back byte for byte, one program used at most 615 MiB, and 95 of 100 pages were there within 0.1 s.

## With every new part on

[New parts](new-parts.md) are off until somebody turns them on. This is what all of them cost together, before one of them has anything to do: one copy of the Runtime with none of them and one with all, side by side on the same machine, each for an area with 1,000 employees and 100 agents.

<!-- cost -->
| Measured on 2026-12-31 | No new part | Every part on | Allowed |
| --- | --- | --- | --- |
| Memory of one copy at rest | 289.1 MiB | 299.4 MiB | 439.1 MiB |
| Start until it is ready | 5.41 s | 5.03 s | 7.41 s |
| Connections to the database | 22 | 22 | 40 |
| Questions to the database in a quiet hour | 97,442 | 212,382 | 292,326 |
| Overview of the Console, 95 of 100 opens | 0.07 s | 0.15 s | 1 s |
<!-- end -->

The memory is what the program has for itself after ten minutes at rest. The start is the middle of ten, half of them on an empty database. The questions are those of one hour in which nobody did anything (`pg_stat_statements`). "Allowed" is what a change may not exceed: 150 MiB and 2 seconds more than without new parts, three times the questions, and a page within a second for 95 of 100. [How to measure it](#measure-it-yourself). A second machine, one Runtime after the other, said the same: 19 MB more, no longer start, and twice the questions ([What the parts cost](new-parts.md#what-the-parts-cost)).

## With very many areas

An area is a department, a country or a customer of its own. One Runtime can have hundreds of them. This is what they cost while nobody does anything, each with [every new part](new-parts.md) on and with a signed release of its own, and what people and cases notice of it. The program had one processor, PostgreSQL 16 stood on the same machine:

<!-- areas -->
| Measured on 1 and 2 January 2027 | 1 area | 20 areas | 100 areas | 300 areas |
| --- | --- | --- | --- | --- |
| A first start, with an empty database | 7.6 s | 7.6 s | 8.7 s | 9.3 s |
| Each later start | 5.0 s | 5.2 s | 6.6 s | 7.4 s |
| Questions to the database in an hour in which nobody works | 168,491 | 453,914 | 1,237,342 | 2,149,410 |
| Of that hour, the database works for | 4 s | 8 s | 19 s | 29 s |
| Of one processor, the program needs then | 2 % | 4 % | 9 % | 14 % |
| Connections to the database, at the most | 20 | 21 | 21 | 20 |
| Memory | 374 MiB | 405 MiB | 432 MiB | 607 MiB |
| Who somebody with a role in all of them is (`/me`), the middle and 95 of 100 | 2 ms, 4 ms | 5 ms, 8 ms | 10 ms, 28 ms | 11 ms, 89 ms |
| A page of one area, the middle and 95 of 100 | 3 ms, 5 ms | 3 ms, 4 ms | 4 ms, 12 ms | 5 ms, 11 ms |
| One case alone, from the request to its end | 3.5 s | 3.4 s | 3.5 s | 3.5 s |
| One case in each area at the same moment, the middle and the last one | - | 4.8 s, 4.8 s | 9.1 s, 9.6 s | 15.6 s, 28.8 s |
| Of these, sent away for five seconds because too much came at once | - | 0 | 0 | 149 |
| Until a second program says a changed setting, the middle and the longest | 0.02 s, 0.08 s | 0.04 s, 0.45 s | 0.09 s, 0.95 s | 0.09 s, 2.76 s |
| Until it says new rules of the organisation, the middle and the longest | 0.02 s, 0.04 s | 0.05 s, 0.10 s | 0.25 s, 0.35 s | 0.56 s, 0.76 s |
<!-- end -->

- **What works in the background asks once for all areas** where something waits, and then works there alone (`packages/agent-runtime/src/waiting`). From time to time it looks into each area without that question, with up to 60 areas once a minute and with more of them no more than one in a second, so a mistake in the question leaves nothing undone for ever. Until the end of 2026 each part asked in each area every few seconds: 20 areas made 2.8 million questions in a quiet hour.
- **What an area asks by itself** is four times a minute where it has an [alert](alerts.md), because each alert is asked of the runs, budgets and approvals of its own area.
- **A start** takes six areas at a time: it puts what the settings say into the database, and looks at what each area had open.
- **When a program starts something in every area at the same moment**, all of it asks for the same 20 connections to the database. Nothing is lost: a start that waits for one longer than five seconds is answered with 503 and `Retry-After`, and [our libraries](program-libraries.md) come again by themselves with the same key. With 300 areas on one processor this was every second one. A [larger size](#choose-a-size) makes it shorter.
- **A changed setting** holds at once on a page of every program, because a page looks it up. What works in the background looks every two seconds.
- **People** who have a role in more than twelve areas find one [by its name](console.md#what-it-does-by-itself). Studio hears of the first 200 areas of a Runtime ([what it says about it](connect-studio.md)).

## What takes the time

- **The model.** The Runtime waits for it without using a processor. That is why one processor can have hundreds of cases at work at once.
- **The database.** Every step is written down before the next one begins, so that nothing is lost when the power goes. PostgreSQL used nearly as much of its processor as the Runtime of its own: 0.45 against 0.55 of one in the medium size, with 50,000 cases an hour coming in.
- **The disk.** See below.

## The database

| | |
| --- | --- |
| Space for 1,000 cases | 56 to 58 MiB, with all steps, reads, the record and the indexes |
| Space in the object store for 1,000 cases | 0.16 MiB. Letters and documents that you give to a case come on top of it |
| Space for 1,000 cases that wait | 14 MiB |
| Connections of each program | at most 21: 10 for the program, 10 for its engine, and one to hear signals (`database.connections`, [settings](runtime.md)) |
| Memory for each connection | 9 to 14 MB, beside `shared_buffers`. The connections of the program open only when there is work for them at the same time, and one that nobody needed for 30 seconds ends |

10,000 cases a day are about 0.6 GB a day. The space stays until the time is over for which you [keep the record](record.md). Plan the disk with that time.

**The disk decides how long a step takes.** A case waits about 100 times until something is safely on the disk. The disk of our measurement answered in 0.04 ms, which only a disk inside the machine does. Disks of a cloud or in a network need 0.5 to 2 ms. So we measured the medium size again with a PostgreSQL that waits 1 ms longer each time (`commit_delay`): it carried 40,500 cases in an hour and not 60,750, and the gateway added 13 ms to a read and 36 ms to an action. To see what yours needs, run `pg_test_fsync` on the server of the database and look at the line `fdatasync`.

Our PostgreSQL 16 had its settings as they come: `shared_buffers` 128 MB and 100 connections. Never switch `fsync` or `synchronous_commit` off to make it faster: after a loss of power, the Runtime would no longer know what it has already done.

## How far away the database is

A case asks the database about 380 times, one question after the other, and the Runtime waits for each answer. So the way to the database counts more than its processors. One program with one processor, measured one after the other on the same day:

| A question and its answer take | 0.05 ms, on the same machine | 1.2 ms, as between two zones of a cloud | 5.2 ms, as between two places |
| --- | --- | --- | --- |
| What the gateway adds to a read, for 95 of 100 | 13 ms | 24 ms | 96 ms |
| What the gateway adds to an action, for 95 of 100 | 29 ms | 68 ms | 281 ms |
| Half of the cases were over after | 3.2 s | 3.6 s | 4.9 s |
| **Cases in an hour**, with the gateway under 100 ms | **68,344** | **45,563** | none: it is never under 100 ms |
| Cases of the day that were right | 1,000 of 1,000 | 1,000 of 1,000 | 1,000 of 1,000 |

- **To see yours**, open `psql` on a machine where the Runtime will run, switch on `\timing`, and send `select 1;` ten times. Take the usual number, not the first.
- **Put both into the same region**, and the database into a zone that also has a program of the Runtime. A second zone for safety costs little.
- **If yours is as far away as 5 ms, give the program more connections:** `database.connections: 30`. With the usual 10, work piled up at 28,800 cases in an hour. With 30, 40,320 went through, and on the quiet day of the table an action took 237 ms longer in place of 281. Between two zones, 20 connections were no better than 10. PostgreSQL has to allow them: twice the number for each program, and one more (`max_connections`).

## Many cases that wait

A case that waits for a person can wait for weeks. After a minute it leaves the memory of the program and is only in the database ([engine](engine.md#runs-that-wait)).

100,000 of them beside the normal work, with one program, one processor for it and one for PostgreSQL:

| | Without them | With 100,000 waiting |
| --- | --- | --- |
| What the gateway adds, for 95 of 100 calls | 28 ms | 32 ms |
| Memory of a program right after its start | | 17 MiB more |
| Until a program is ready after a new start | | 1.3 s |
| What the gateway adds in the first minute after a new start | | 43 ms |
| The inbox of a person answers, for 95 of 100 | | 112 ms |
| A yes is taken, for 95 of 100 | | 80 ms |

So waiting cases need space on the disk of the database, and hardly anything else. Do not count them when you choose a size.

## Bad days

Measured with the medium size:

| What happened | What the Runtime did |
| --- | --- |
| 5,000 cases came in one minute, and the model refused every fifth call with "too many" | It took all of them, each in 0.4 s or less for 95 of 100. The last one was done 4 minutes later. The program used 490 MiB, and it answered at all times that it is alive |
| One business system needed 25 seconds for each answer, with 10 cases a second that asked it | Those cases ended with an error after their time was over, as their workflow says. The refunds beside them, which use another system, took 1.05 times as long as before |
| The database moved to a smaller server (32 MB of `shared_buffers`) while cases were open | It was away for 3.2 s. All 18 open cases went on, and none was lost. After it the gateway added 77 ms to 95 of 100 calls, and 33 ms before |
| One department handed in 5,000 cases in 50 seconds, and another one worked on (measured later, with 1 GiB for the container) | For the other department, a case had done its first step after 1.3 s or less for 95 of 100, and 1.1 s before. A start was answered in 53 ms, a page in 63 ms and a yes in 147 ms. All 5,000 were done |
| The same with 4,000 letters of 20 KB each, 150 a second | The first step of the other department's cases was done after 3.6 s or less for 95 of 100, a start was answered in 76 ms and a page in 74 ms. The last letter was done 5 minutes later. The program used 835 MiB at the most |

## Weeks

Memory that grows a little with each case is not seen in a day. We looked for it in two runs of one program with one processor:

| | Cases | Memory in the middle | At the end | Grew by |
| --- | --- | --- | --- | --- |
| A week of 120 cases an hour, pressed into one hour | 20,160 | 319 MiB after 15 minutes | 332 MiB | 4.1% |
| Six hours of 600 cases an hour | 3,600 | 253 MiB after one hour | 269 MiB | 6.4% |

All cases were right, and the numbers of connections and open files stayed as they were. In the last of the six hours other programs used the same processor, so the speed in that file says nothing. A whole week by the clock was not measured. If you want to know it for your machine, the last command of the [next section](#measure-it-yourself) does it.

## Measure it yourself

Your cases, your models and your disk are not ours. The same measurement runs on a machine of yours with a PostgreSQL, and touches nothing else. It makes a database of its own and deletes it at the end:

```sh
git clone https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode.git && cd Nexgile_OpenCode && bun install
export AGENTS_LOAD_DATABASE_URL=postgres://<administrator>@127.0.0.1:5432/postgres

# A day: 10,000 cases, then more and more until it is too much. Medium: the program has processor 0
AGENTS_LOAD_PROCESSORS="0" bun run load:run --scenario A1 --env local --scale 1 --duration 12m
# Two programs
AGENTS_LOAD_PROGRAMS=2 AGENTS_LOAD_PROCESSORS="0;1" bun run load:run --scenario A1 --env local --scale 1 --duration 10m
# The database as far away as yours: each answer comes 1 ms later
AGENTS_LOAD_DATABASE_AWAY_MS=1 bun run load:run --scenario A1 --env local --scale 0.1 --duration 3m
# 100,000 cases that wait, a rush, a slow system, a week
bun run load:run --scenario A4 --env local --scale 1
bun run load:run --scenario A3 --env local --scale 1
bun run load:run --scenario A5 --env local --scale 1
bun run load:run --scenario A2 --env local --scale 1 --duration 168h
# One department hands in 5,000 cases, and another one works on. Then with 4,000 long letters
AGENTS_LOAD_PROCESSORS="0" bun infra/load/agents/beside-many.ts --flood=5000 --rate=100
AGENTS_LOAD_PROCESSORS="0" bun infra/load/agents/beside-many.ts --flood=4000 --rate=150 --letter=20
# Everything at once. It needs the service of the sealed boxes
bun run load:run --scenario A7 --env local --scale 1 --duration 300s
# Questions over several systems: two processors, 10, 50 and 100 people, a minute each
TEST_DATABASE_URL=$AGENTS_LOAD_DATABASE_URL COMPANY_MAP_PROCESSORS=0-1 bun infra/load/company-map/runtime.ts --people=10,50,100 --seconds=60 --size=small --out=runtime.json
# The Monday of a company with 400 people, with the breaks. It needs Docker, 12 GB of memory and 25 GB of disk
bun run load:run --scenario A8 --env local --scale 0.2 --duration 2h
# What all new parts cost together: an hour and twenty minutes. It needs `shared_preload_libraries = 'pg_stat_statements'`
bun infra/load/agents/parts-cost.ts --out=cost.json
# One Runtime with very many areas: half an hour. It needs the same of PostgreSQL
bun infra/load/agents/many-areas.ts --areas=1,20,100,300 --out=areas.json
```

What each scenario does, and how to give PostgreSQL a processor of its own, is in [infra/load/README.md](../../infra/load/README.md#the-agent-runtime).

Every Monday the first scenario runs in our own CI, at a fifth of its size. When the gateway got 20% slower than in the last four weeks, or 20% fewer cases go through, the run fails and opens an issue.

## How it was measured

One machine with 4 processors (Intel Xeon, 2.30 GHz) and 16 GB of memory, Linux 6.18, PostgreSQL 16.16, Bun 1.4.5, on 25 and 26 December 2026. The programs of the Runtime and PostgreSQL each had processors of their own (`taskset`), as the first table says. The made-up company, which is the model, the finance system and the person who says yes, ran on what was left of the same machine. [The company map](#the-company-map) was measured on 1 January 2027 on a machine of this size, at the commit `3076436677`: the Runtime had one or two processors, which the five systems and the people who asked could use too, and each number of people asked for a minute. [Everything at once](#everything-at-once) was measured on 29 December 2026 on another machine of this size (Intel Xeon, 2.10 GHz), and there nothing had a processor of its own. The [Monday of a company](#for-100-2000-and-20000-people) was measured on 31 December 2026 on a machine like the last one.

| Result | Commit | File in [infra/load/results](../../infra/load/results) |
| --- | --- | --- |
| Small | `1c765f3d4d` | `2026-12-25-A1-local-small.json` |
| Medium | `1c765f3d4d` | `2026-12-25-A1-local-medium.json` |
| Medium, a day later | `248d00fd98` | `2026-12-26-A1-local-medium.json` |
| The database on the same machine, in another zone, 5 ms away, and that with 30 connections | `c413c858cc` | `2026-12-26-A1-local-database-….json`, four files |
| Large | `1c765f3d4d` | `2026-12-25-A1-local-large.json` |
| Two programs, one processor for PostgreSQL | `1c765f3d4d` | `2026-12-25-A1-local-two-programs-small-database.json` |
| A slower disk | `e8f481237f` | `2026-12-25-A1-local-slower-disk.json` |
| The cases of a week in an hour | `98daf7dd18` | `2026-12-25-A2-local-week-in-an-hour.json` |
| Six hours | `e8f481237f` | `2026-12-25-A2-local-six-hours.json` |
| 5,000 cases in a minute | `1c765f3d4d` | `2026-12-25-A3-local-medium.json` |
| 100,000 cases that wait | `11875141f1` | `2026-12-25-A4-local-medium.json` |
| A slow business system | `1c765f3d4d` | `2026-12-25-A5-local-medium.json` |
| A smaller database | `1c765f3d4d` | `2026-12-25-A6-local-medium.json` |
| Everything at once, with one program and with two | `93467e1ea4` | `2026-12-29-A7-local-one-program.json`, `2026-12-29-A7-local-two-programs.json` |
| The Monday of a company, with 100 people and with 400, five minutes each | `f57573892f`, `3ac821b669` (on `main`: `4ec1642d13`) | `2026-12-31-A8-local-100-people.json`, `2026-12-31-A8-local-400-people.json` |
| The same with 400 people, for two hours with all breaks, two updates and the way back to a copy | `3ac821b669` (on `main`: `4ec1642d13`) | `2026-12-31-A8-local-400-people-two-hours.json`. It counts ten messages as open at the end that had ended while the model was silent, with "Try again" as the answer. The count was repaired after this run |

Beside each `.json` is a `.log` of the same name. It has the command and the way to the highest rate, step by step.

## What was not measured

- **More than two programs**, and a PostgreSQL with more than two processors. The machine had four.
- **2,000 and 20,000 people.** Those numbers are computed from 100 and 400 people. The machine had four processors, and 20,000 people need many.
- **A real network between the programs and the database.** For [the distances](#how-far-away-the-database-is), a piece between the two held each answer back for the time that it says. It lost nothing and was never full.
- **Seven days.** See [weeks](#weeks) for what was measured, and the command above for the whole week.
- **Real models and real business systems.** The made-up ones answer after a fixed time.
- **The company map with two programs, and with systems on machines of their own.** One program and the five systems shared one machine, so the seconds of the table are those of both.
- **Everything at once on machines of their own.** One machine carried all of it, so the numbers of [that part](#everything-at-once) say what is safe and what is not lost, and less how quick it can be.
- **Large documents.** The letters of the cases had a few lines. A document of many pages is kept in the object store. What it costs in memory while it is read was not measured, only that it [cannot end the Runtime](#a-package-or-a-document-that-needs-much-memory).
- **Cases that ask the customer's own functions**, which run in [action workers](workers.md) beside the Runtime.
