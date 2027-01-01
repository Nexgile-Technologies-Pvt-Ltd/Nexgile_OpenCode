# A very large product, with forty people at work

What happens to Specs when a product has 1,000 features and forty people come in at ten in the morning (issue #2286, plan #2219).
A program plays the people, so anybody can walk it again:

```sh
export TEST_DATABASE_URL=postgres://<admin>@127.0.0.1:5432/postgres
bun run load:run --scenario S1 --env local --scale 1 --duration 1h
```

[How it works](../../../../infra/load/README.md#a-very-large-product), and what it holds against which limit, stands beside the program.

## What is in it

| | |
| --- | --- |
| The product | 1,000 features with 12,000 requirements, 1,000 designs, 100 changes, 1,000 files in Knowledge, 20,000 messages with the agent, 5,000 work items. All of it is made up |
| The people | One owner, two admins, 31 who write and 6 who read. Each one does something every 10 to 30 seconds: opens a page, searches, comments, changes an item, moves a feature, writes in a document with others, asks the agent |
| The runs | Three long runs at the same time, one of them in the product, with up to six branches each. Together they write 160 pages |
| Beside them | Three people of another organisation in a small product, and a fourth who tries every address of the large one |
| The kills | The API, the worker, and the database for 30 seconds, while everybody goes on |

The API, the worker and PostgreSQL run on one machine with four cores (Linux, PostgreSQL 16). The API and the worker have one of the cores each,
PostgreSQL has two, and the people stay away from the core of the API.

## The hour

31 December 2026, 19:19 to 20:57 UTC, commit `653f742d77`, on a machine with four cores (Intel Xeon, 2.10 GHz) and 16 GB, with nothing
beside it. The whole result is kept in [2026-12-31-S1-local](../../../../infra/load/results/2026-12-31-S1-local.json).

| Measured | Result | Target |
| --- | --- | --- |
| Pages opened, and the time until all of a page is there | p50 179 ms, p95 650 ms, p99 1,115 ms | p95 under 1 s |
| Pages and routes over their limit | 5 pages, 2 routes | 0 |
| The slowest page, the slowest route | p95 1,852 ms, 1,518 ms | 1 s, 1.5 s |
| Requests, and those that failed without a reason | 308,070, 0.0003 % | under 0.1 % |
| Memory of the API from minute 10 to minute 60 | +3.9 % | under 5 % |
| Connections to the database | 73, -3 since minute 10 | as at minute 10 |
| Lost, doubled, wrong in the tree | 0, 0, 0 | 0 |
| Answers of the agent | 382, 0 missing | 0 missing |
| Runs | 3 of 3 ended, 160 pages, 0 wrong | 3, 160, 0 |
| The people of another organisation | p95 422 ms, alone 466 ms; 0 things of the large product | p95 under 1 s, 0 |
| All forty open one page at once | the last one has it after 8,613 ms | 5 s |
| Export of everything in the busiest minutes | 757 ms |  |

**The four hours of this day**, with the repairs below coming in between them:

| Began (UTC) | Commit | Half of the pages | 95 of 100 | 99 of 100 | Pages over one second |
| --- | --- | --- | --- | --- | --- |
| 07:34 | `ca78dc4694` and `ebf9978c74` | 332 ms | 1,923 ms | 4,900 ms | 77 |
| 11:36 | `3d84a96d0a` and `ebf9978c74` | 230 ms | 839 ms | 1,379 ms | 8 |
| 16:42 | `31e68833e5` | 202 ms | 735 ms | 1,337 ms | 4 |
| 19:19 | `653f742d77` | 179 ms | 650 ms | 1,115 ms | 5 |

The moment in which all forty open one page, and the pages of the other organisation, are counted among the pages over one second.

**What misses its target.** Of the 95 pages three were over one second, by 3 to 17 percent, and all three hold for this
hour only: the design of a change (p95 1,026 ms of 180 openings), a change by its short address (1,116 ms of 32) and the settings of urgent fixes
(1,172 ms of 29, half of them in 93 ms). In [the hour before](../../../../infra/load/results/2026-12-31-S1-local-before.json), three hours earlier, these three
were below it (the design with 899 ms), and three others were just over it, which are below it now: the requirements of a change, a feature, and
the home of the product. **No page was over one second in both hours.** With 30 openings the p95 is the second slowest of them, and two that fall into
the seconds in which all forty open one page, or a program starts again, are enough: in a walk of 18 minutes the list of the bugs opened in 68 ms, and once in
7.8 s, in those seconds. The people of the other organisation wait longer in them too: one of their pages took 1.9 s, once. A page of a change is the most
expensive one that there is: 65 questions to the server.

The two routes are single questions. The result of the hour does not say which; it does since then, and the walk of 18 minutes names them: moving a feature
(p95 1.5 s), because 34 people move something in one family at the same moment and each waits for the one before, and questions that were asked between one and
thirteen times, once of them in those seconds.

**The kills.** The API, the worker and the database were killed or away for 30 seconds each while everybody went on, and 3,339 requests found
nobody in that time. The pages opened in those minutes count like all others.

**The forty at once.** All forty open the same feature in the same second, and the last one has all of it after 8.6 s. Each of these openings
takes a fifth of a second of the API's one core, so 40 of them take eight, whatever the size of the product. A second machine for the API halves
it. Before the repairs below it was 12 s. In the hour itself nobody does that: people come one after the other.

What a product of this size needs in machine, memory and money: [capacity and cost](../../../cloud/capacity-and-cost.md#one-very-large-product-with-forty-people).

## What it found, and what was done

| Found | Done |
| --- | --- |
| PostgreSQL planned longer than it answered: it plans a statement anew for each of its first five runs on a connection, and with our row policies that costs more than most answers | A connection keeps one plan for each statement of Specs ([database.md](../../../cloud/database.md)). Under a load of twelve times that of an hour the slowest page went from 10.8 s to 3.1 s and the first page of a project from 5.5 s to 1.5 s (p95) |
| A plan that was kept from the minute after a large import stayed: PostgreSQL had counted the rows of one table and not yet those of the other, so it went through all sources again for each line of code. The rules of a project of 2,000 took 9.5 s in place of 0.2 s, and one request of a test gave up after 30 s | That statement looks the code up for the sources of a rule and never the other way round, and after a statement of 5 s or more all of them are planned anew for three minutes (`db_plans_anew`) |
| All connections ended at the same half hour, and twenty new ones had to learn some 900 statements each at the same time | Each connection lives for a time of its own, between 15 and 30 minutes |
| The tree of the product compared 2,300 documents with a list of 2,300 digests one by one: 99 ms | It asks for them as rows: 17 ms |
| A change woke the event streams of all forty pages at once, and took every connection of the API for it | Four of them read at the same moment, in turn, and what comes meanwhile is read with it |
| Each of the forty pages looked for news every 5 seconds although it is told of them | In a crowd every 30 seconds |
| Every page asked for the first steps of the project again after each change, also with the list closed | Only while it is open |
| What somebody typed in the seconds before the API was killed was stored, but stayed out of the readable copy that search, export and the agents use, until somebody opened the page again | The worker looks every minute for such pages and writes the copy (`specs.collab.copies`) |
| Two tests failed on a busy computer | They no longer rest on how fast it is |
| One long run wrote 80 pages, and a person could take over only 60 of them in an hour, one by one | 300 an hour ([limits.md](../../../cloud/limits.md)). The walk presses the one button that takes over every page nobody marked, as a person would: 160 pages in 0.3 s |
| The home of the product looked up for each of its criteria whether its requirement was put off: 138,000 blocks of the database for one number, 236 ms with everybody at work | It asks once which are put off, and leaves them out: 2,900 blocks |
| Once a run stood still for minutes after the worker was killed: its agent had written the last design and could not say so any more. The run asked again, with a list of nothing, paid for the answer, took it for a failure and waited | It looks whether all is there, and goes on at once |
| Seven of ten questions to the server came from pages that were open already: with forty people somebody changes something every second, and every open page asked again for its numbers, its lists and what it shows, 64 questions for each page that somebody opened, 18 of them for the opening | In a crowd a page follows at once what its own person does, and within seconds what others do to the thing that it shows. What changed elsewhere, and numbers over the whole product, follow within half a minute ([editing.md](../../../specs/editing.md#when-many-people-are-at-work)) |
| The line that says what an automation would have cost in the last month compared each edit of the month with each of the 2,400 pages: 0.4 s after the first 150 edits, and more with each one. At the end of the hour it took a fifth of all that the database did | It looks up the pages by their ids: 14 ms |
| The page of the reasons looked up the feature of each of the 48,000 rules, and sorted all of them, for five numbers: 0.4 s | It looks up each feature once, and sorts nothing: 0.07 s |
| The lists of the designs and of the skills read the first lines of every text again at each question, 60 ms in which nobody else was answered, and the tree wrote each of its 14,000 parts anew | Each text is read once, and a part goes out as it is kept |
| Every request went to the database four times to learn whose session it is, four times to count itself against its limit, and once only to say for whom it asks: 16 ways there and back for a small request, 2.3 ms of the API's computing | Two single questions, and the settings go out with the first real one: 9 ways, 1.7 ms |
| The page of one feature, of a design and of a skill read the list of all 1,000 to find the one that its address names, and read it again after each change | It asks for that one: 4 ms of the API's computing in place of 15 |
| The tree beside each document wrote its 14,000 parts as JSON anew for each person, and got its 2,300 documents as as many rows: 43 ms of the API's computing and 48 ms of the database's | The JSON of a text is kept with its parts, and the documents come as one answer: 30 ms and 31 ms |
| The first steps of the project read all 1,000 features three times | Once |
| While nobody was there for a day, for example because the worker stood still, the search index missed what was written, and the hourly check looked only at the last hours | It goes on from where the last good check ended, and one text that cannot be read holds up no other |
| In the first hour after a day of 23 hours, when the clocks had changed, two pages did not call yesterday "yesterday" | They count days of the calendar, not 24 hours |
| A page of a spec asked for nine things a second time as soon as it was there, because it had been read before it could listen for changes | It says when it was read, and hears what came since then. It reads again only when that cannot be told |
| The program made the pages look twice as slow as they are: every question to the database went through the door with which it plays the outage, and that door took 2.4 ms for each, one in ten 7 ms | A thinner door: 0.1 ms. The numbers below are measured with it |
| The program asked for most of the home page and of the requirements twice, where a browser asks once: they had been recorded with the very first listener of a server, who is told that everything may have changed | The recorder opens one page before it writes, and all 95 pages are recorded again |
| A line that somebody typed was missing once: the server was killed after it took the last letters and before it stored them, a fraction of a second later, and the played person closed the page in that moment | Nothing to repair in the product: an open page sends them again, and a closed one keeps them in the browser for the next time. The program has no such store, so its people now look at what they wrote for three seconds before they go on |

And by hand, page by page as each of the four roles, with the same product:

| Found | Done |
| --- | --- |
| In the narrow list beside a document "960 features" took the room of the list's name: it read "R…" | The name is read whole. The number stands beside it where the list is wide enough, and is its hint where it is not |
| "960 requirements, 3,840 criteria" broke into two lines in the list of the features, and no two rows were level | The column is as wide as the numbers of such a product |
| A result of the search showed what Markdown writes beside the words: `# Loyalty points`, `[Loyalty points](design-loyalty-points.md)` | It shows the words alone, also when the piece of text begins or ends inside a link |
| The made-up requirements had no numbers, so home said that no requirement was written yet, and its files were from a "Deleted user" | Each has its number, user story and criteria, as the agent writes them, and each file has somebody who added it |
| Right after a product was taken in, before PostgreSQL counted its rows, three pages compared every row with every other one: what is connected with a feature took 2.3 s, and the list of the designs 2.8 s | They look each one up by its id, whatever PostgreSQL knows of the tables |
