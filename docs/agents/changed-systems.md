# When a system is not as it was

The ERP gets an update over the weekend. A field has another name, a number is a text, a state has one more value, a list comes in an envelope. Nobody tells us. The package is the same and its tests are green, because they play what the system said then. This page says what happens on Monday, who hears of it, and what they do.

The code is in `packages/agent-runtime/src/connectors/output.ts` (the words of one call) and `packages/agent-runtime/src/gateway/answers.ts` (what many answers together show).

## What one call says

An answer has to fit the `output` of its read or action. One that does not is no answer: a read fails with `bad_answer`, and of an action nobody knows whether it was done, so [it is looked up](gateway.md). The message names the place, what the package expects there and what came. It never has the value.

| What has changed over there | What the run says |
| --- | --- |
| A field that has to be there is gone | `"id" is missing.` When the same letters stand there in another form (`ID`, `customer_id` for `customerId`), also that one |
| A field that **may** be missing has other letters | The answer fits and the run goes on. A note stands beside the answer, for the agent and in the record: `"creditLimit" is not in this answer. It has "credit_limit", which the package does not name` |
| A field that may be missing is gone, or has quite another name | Nothing. One answer cannot show it. [Many can](#what-many-answers-show) |
| A number is a text, one record is a list | `"days" is of another kind: the package names a whole number, and it came as a text.` |
| A field is empty (`null`) that always had something | `has nothing in it (null)`. With `nullable: true` the package lets it through |
| A state has one more value, or is written in capitals | `it is none of "open", "paid", which the package names`, or `it is "open" in other letters` |
| Everything lies in an envelope, such as `data` or `items` | `What the package names lies in "data" of the answer.` |
| A field is new | Nothing, and nothing has to be done: what the package does not name is left out |
| The system wants one field more than before | It refuses the call, and the message has its words |
| A column or a table of a database is gone | The database refuses the read. The [watch over the business map](map-watch.md) finds it the same day, mostly before a run does |
| A tool of an MCP server is described in another way | The tool is not used until somebody has agreed: [mcp.md](mcp.md) |

A name that only the system knows is not said, because it can hold anything: some systems keep their lists by the names of people.

## What many answers show

Two things are seen by nobody who looks at one run:

- **A field that always came stays empty.** No run fails. The agent just does not know of a credit limit any more.
- **No run gets an answer any more that it can use.** Each of them fails for itself, or goes on without the system because its `on_failure` says so.

So the Runtime counts. For each read and action of a package over a connection, and for the events of each [start](starts.md) that another system sends, it knows how often there was something in each field that can be empty. Then the operators get an entry on the page **Problems**: `connection.changed` for a read or an action, and `start.changed` for the events of a start. It says since when, how many answers in a row, and how it was before. The log has `system_changed`.

Nothing is stopped because of it. What the package wants can still be right: perhaps nobody fills the field any more.

| | When it is told |
| --- | --- |
| A field stays empty | After at least 30 answers in a row without it, over at least two hours, when it came on three days before |
| A list has no entry any more | The same, when it had some on seven days before, so that a weekend is known |
| No answer fits | After at least 3 runs in a row |
| The system refuses the call itself (no such address, no such table, a wrong request) | After at least 5 runs in a row |

- **Never by chance.** A field that stood in every third answer may be missing thirty times in a row. It is told only when that would happen once in a thousand million times, as often as the field came before. When all of 1,000 calls went well, three that do not are enough. When one of ten never fitted, it takes more than eight.
- **A night is no change.** What is empty has to be empty for twice as long, and in twice as many answers, as ever before.
- **Runs count, not calls.** A run that asks for the same thing twenty times has failed once.
- **Nothing** is a field that is not there, `null`, a text without a letter and an empty list, as in [the checks of the map](map-checks.md). A zero and a "no" are something.
- A system that is away, takes no more calls or does not take the sign-in has not changed. The operators hear of these [in another way](connections.md).

The entry goes away by itself when the field comes again, when an answer fits, or when a version of the package with another `output` has its first good answer.

**What is kept** is in the table `answers_seen`: names of fields as the package writes them, and counts. No value, and no name that only the system knows. Each program writes it every 30 seconds at most. Of a longer answer the first 1,000 entries of a list and the first 100 fields count. What was not used for 180 days is deleted. Not counted are tries of a draft, questions in plain language, searches in knowledge bases and in the web, and the documents and tables of the package itself.

## What to do

1. Open the run that the entry or the alert names, and read what the call said.
2. Compare what the system answers today with the `output` of the read. The button **Test** of the connection says whether it can be reached at all, and [`check-map`](map-checks.md#reads-and-actions) tries each read.
3. When the system is right, change the package: the new name in the `output` and wherever it is used, one more value in the `enum`, or `rows` and `answer` for an envelope. The [check](checks.md) finds each place that still uses the old name. Write the recorded answers of the tests anew too, or they go on to play the old system.
4. When the system is wrong, tell its people. The entry has the time at which it began.

Name in `required` what a decision cannot be without. Then a field that is gone stops the run at once, and nobody decides without it.
