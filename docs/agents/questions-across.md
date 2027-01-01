# Questions across sources: how the parts are put together

"Which customers of the CRM have open invoices in the ERP?" No single database can answer that. Each source is asked for its own part, and the parts meet in one place: the **closed process**. This page says what it does, what holds it back, what its limits are and what somebody reads when it cannot answer. It is for the people who run a Runtime or the platform, and for developers who use it.

Nothing asks it yet: the questions of an agent and of Cowork over several sources come with the next tasks of the plan (#2424, ACR-3 and ACR-4), behind their switch. Questions about one source are on [their own page](questions.md) and stay as they are.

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
| Keys written in two ways | A [key rule](package-format.md#key-rules) of the map makes the common key here when the source cannot do it, the same one sign by sign as where the map is checked and as in each database. A text of more than 200 characters is no key |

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
| At the same time in one service | 8. The others wait in their order | |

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

## For developers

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
