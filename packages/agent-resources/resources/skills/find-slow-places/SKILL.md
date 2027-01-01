---
name: find-slow-places
description: "Load this before you repair a slow place, or look for one: work that grows with the data, such as a question to the database for each row, a loop inside a loop, or an answer that holds more than anybody needs. It says how to count what grows with a program, in the usual languages and database libraries, how to repair it, and how to keep it from coming back. Not for a program that was always slow and does not grow (use debugging)."
---

# Find and repair slow places

A page that is fast with ten rows and stands still with ten thousand is slow because of how the work grows. So you do
not look for slow lines. You look for lines that run more often when there is more data, and you count them.

**A count is a proof, a time is not.** A time changes with the machine, the hour and what ran before. The number of
questions to the database for one page of 50 orders is the same on every machine.

## 1. Find out what grows

Ask for each candidate: once for what does it run, and how many of those are there in real use?

| What you see | Why it grows | What helps |
| --- | --- | --- |
| A question to the database, or a call over the network, inside a loop, a `map`, a serializer, a template or a resolver | one for each entry | ask once for all of them (`in (…)`, a join, `any($1)`, a batch call), then put them together by their id |
| A relation of an ORM that is read inside a loop | the same, hidden: the line looks like a field | tell the first question to load it too (`include`, `select_related`, `prefetch_related`, `joinedload`, `includes`, `JOIN FETCH`, `Include`) |
| `find`, `filter`, `includes`, `indexOf`, `in list` inside a loop over the same kind of list | each entry with each other one | build a `Map`, a `Set`, a `dict` once before the loop |
| Text or a list that is copied in each round (`all = all + …`, `[...all, one]`) | each round copies all rounds before | collect in place, join at the end |
| A list without a limit: `select *` without `limit`, `findAll()`, a file read into memory at once | with the whole table | pages, only the fields that are shown, reading in a stream |
| Sorting, parsing, compiling an expression, opening a connection inside a loop | the same work again | do it once before the loop |
| A question that looks at each row: a function around a column, `like '%…'`, no index on what it filters by | with the table | an index that fits the question; look with `explain` whether it is used |

Look above the place before you believe it: often something already loads it at once, keeps it, or the list never has
more than five entries. Then it is no slow place. Say so and stop.

## 2. Count it with a program

Write a test, or a small script in a file, that does this work with made-up data of a size that you name: big enough to
show how it grows (50 entries show it as well as 5,000), and small enough for a second. It counts, and prints one line:

```
MEASURED 51 questions
```

How to count the questions, without a new package:

| Library | How |
| --- | --- |
| Any client in JavaScript | wrap the function before the work: `const ask = db.query.bind(db); db.query = (...a) => { asked++; return ask(...a) }` |
| Prisma, Knex, Sequelize, Drizzle, Mongoose | `log: [{ emit: 'event', level: 'query' }]` with `$on('query', …)`; `knex.on('query', …)`; `logging: () => asked++`; `logger: { logQuery() { asked++ } }`; `mongoose.set('debug', () => asked++)` |
| Django | `with CaptureQueriesContext(connection) as asked:` and `len(asked)`; `assertNumQueries` in the test that stays |
| SQLAlchemy | `event.listen(engine, 'before_cursor_execute', …)` |
| Rails | `ActiveSupport::Notifications.subscribed(->(*) { asked += 1 }, 'sql.active_record') { … }` |
| Hibernate | `hibernate.generate_statistics=true`, then `getStatistics().getPrepareStatementCount()` |
| Entity Framework Core | a `DbCommandInterceptor` that counts |
| Laravel | `DB::listen(function () use (&$asked) { $asked++; })` |
| Go, Rust and others | the code usually takes an interface or a trait for its store: hand it one that counts and passes on |

For work in a loop count the rounds of the inner one. For a large answer count its bytes or its rows. Where a real
database is not there, a made-up one that counts what it is asked shows the same number.

Run it on the code **as it is**, before you change anything. Do you not see it grow? Double the size once: 50 orders ask
51 times and 100 orders ask 101 times. If the number stays, you are at the wrong place.

## 3. Repair the cause

- The smallest change that does, in the way in which this repository does it elsewhere.
- The result stays the same: the same entries in the same order, with nothing for an entry that has none, the same
  answer for an empty list, and the same error when one fails.
- **Whoever calls it goes on as before**: the same address, parameters and shape of the answer. Pages by a cursor in place of
  a number are faster, but a caller that asks for `page=3` still has to get it: add the new way beside the old one.
- **Who may see what stays the same.** A question for one entry often holds a condition about its owner. The question
  for all of them needs it too.
- Mind the longest list: a database takes only so many values at once. Ask in parts where the list has no limit.
- A cache is the last choice. It hides the growth, and somebody has to empty it at the right moment.

## 4. Prove it, and keep it

Run the same command again, without changing the script. Then keep the test, with a limit on **the count** (`at most 3
questions for 50 orders`) and never on the time: a limit on the time is red on a busy machine, and somebody switches it
off.

Say in the pull request what you counted, for how much data, before and after.
