# Compare ways to draft the business map

There are free libraries that draft a model of a database, there are coding agents that can write a map, and there are [our own drafts](business-map.md#drafts-from-a-database). This page is about the measurement that holds them against each other (ONT-8, #1394): the same made-up company for each way, and code that counts.

## Run it

You need Bun and a PostgreSQL 16 on your machine, with an administrator that may make databases:

```sh
export TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5433/postgres

bun run apps/agent-runtime/scripts/measure-map.ts --way ours       # our drafts, and then map check
bun run apps/agent-runtime/scripts/measure-map.ts --way library    # an open library; it needs uv, which brings Python
bun run apps/agent-runtime/scripts/measure-map.ts --way library-declared   # the same, without its look at the values
bun run apps/agent-runtime/scripts/measure-map.ts --compare        # what was measured so far, in order
```

Each way runs three times (`--runs`), and the result is in `measured-maps/`: a page for people, the numbers as JSON, and the folder of each run with everything that was drafted and said. A run that is not ready after half an hour (`--seconds`) or that breaks off counts as not finished.

**The library** is `schema-automator` 0.5.7 of the LinkML project (BSD-3-Clause), in the state of 25 December 2026 with all that it needs. It is installed once, into `measured-maps/`. It reads tables, keys and declared links from the database, the things of the service from the OpenAPI file, and with `--way library` it also looks in the values for links that nobody has declared.

**With a model.** Our own way needs one to read the written procedures. A coding agent is always one. Both take the name of the variable with your key, never the key:

```sh
bun run apps/agent-runtime/scripts/measure-map.ts --way ours --model claude-haiku-5-5 --model-service https://api.anthropic.com/v1 --model-key ANTHROPIC_API_KEY --price <in>,<out>,USD
bun run apps/agent-runtime/scripts/measure-map.ts --way agent --key ANTHROPIC_API_KEY -- claude -p --output-format json --model claude-haiku-5-5 --permission-mode bypassPermissions
```

`--price` is what a million tokens cost, in and out. The coding agent can be any program that takes its task on the standard input, works in the folder in which it is started, and ends. It gets the database, the two procedures, the description of the service, these guides, and `map check` as its tool. Its task is [`task.md`](../../packages/agent-ontology/bench/company/task.md).

**What a way may see.** Each gets an empty folder, a home of its own and an account that can only read. Of your variables it gets none but the path, the proxy and the one key that you name. There is no option for another database: a library or an agent can send what it reads to somebody, so it only ever sees made-up data. The folder is no prison, though. An agent that may run every command can read your files, so start it in a container or on a machine that holds nothing of value.

## The company

Stockly, with 40 tables: the 20 of the warehouse ([the local stack](local-stack.md)) and 20 of its returns desk, a finance service with an OpenAPI file, and two written procedures. All of it is in `packages/agent-ontology/bench/company/`. Many links are not declared, names differ between the systems, and some values are wrong, as in a real company.

The right map was written by hand, before anything had drafted one: 44 objects, 65 links, 28 rules and 13 reads and actions (`right.yaml`, and the lists of Stockly, which another developer wrote). A test measures each of its keys and links in a real PostgreSQL.

## What is counted

| | Means |
| --- | --- |
| Found | it is there, and nothing has to be changed |
| Incomplete | it is there, and a part is not right: the key, a limit, who decides, the read that shows what happened |
| Missing | nobody drafted it |
| Wrong | it was drafted, and it is not true or of no use |

What is right and not needed, such as a view, is neither found nor wrong.

**The minutes of a person decide**, not the number of finds. Whoever proposes every pair of columns finds each link, and leaves a person with hundreds of wrong ones. So each entry costs minutes: to read it, to repair it, to take it out, or to write it when it is missing. **These minutes are a guess** (`MINUTES` in `bench/count-map.ts`), written down before the first run and the same for every way. The page says whether any one of them, halved or doubled, would give another order.

## The result

Three runs of each way on 25 December 2026, at the commit `13ee417b5`, on Linux with PostgreSQL 16 and Bun 1.4.5. The three runs of a way gave the same draft each time.

| Way | Minutes of a person | Time of a run | Objects (44) | Links (65) | Rules (28) | Reads and actions (13) |
| --- | --- | --- | --- | --- | --- | --- |
| By hand, from nothing | 617 | | | | | |
| Our drafts, without a model | **261** | 2 s | 41 found, 1 incomplete, 2 missing | 54 found, 11 missing | 28 missing | 11 found, 2 incomplete, 1 wrong |
| schema-automator 0.5.7, declared links only | 396 | 22 to 25 s | 31 found, 13 incomplete, 1 wrong | 30 found, 35 missing, 1 wrong | 28 missing | 13 missing |
| schema-automator 0.5.7, with its look at the values | 414 | 26 to 30 s | 31 found, 13 incomplete, 1 wrong | 31 found, 34 missing, 18 wrong | 28 missing | 13 missing |

None of them cost money. No single guess of the minutes decides the order: with any one of them halved or doubled, it stays the same.

**We keep our own drafts, and take nothing of the library.**

- Our drafts take away more than half of the work. Of the 261 minutes that stay, 168 are the rules in the two procedures, which nothing can read without a model.
- The library reads what the database declares, and little more. It leaves out keys of more than one column, the keys of the things of the service, and every read, action and rule.
- With its look at the values the library finds one link more and 17 wrong ones more. It finds more and costs more work.
- Only one thing was better in the library: it names a table that the account may not read, because the catalogue shows it. Our drafts do this too since #1466.

**What changed since.** On the same day #1466 closed most of the gaps that these runs had shown: a table that the account may not read is drafted from the catalogue, a table is a copy only when it looks like its original, the things of the service are linked, and columns such as `lead` and `by_login` find their table. The same command now gives **229 minutes**: 43 objects found and 1 incomplete, 63 links found and 2 missing, and none wrong. This is no fair measurement any more, because these changes were made by people who had seen what was missing. It says that the known gaps are closed, and not how another company would fare. Only a new company can say that.

**With a model for the two procedures.** Measured on 26 December 2026 with `deepseek-flash`, a small and cheap model, and the program of that day. Three runs, 121 to 125 minutes for a person:

| Way | Minutes of a person | Time of a run | Objects (44) | Links (65) | Rules (28) | Reads and actions (13) |
| --- | --- | --- | --- | --- | --- | --- |
| Our drafts, with `deepseek-flash` | **121, 125 and 122** | 224 to 301 s | 43 found, 1 incomplete, 9 to 11 wrong | 63 found, 2 missing | 25 or 26 found, 2 or 3 incomplete, none missing, up to 2 wrong | 11 found, 2 incomplete, 1 wrong |

One run cost 0.05 US dollars. Compare it with the 229 minutes of today's program without a model: the rules cost a person 49 to 55 minutes in place of 168. In return the model drafts things of the procedures that a person has to take out again, such as "claim" or "credit", which another object already stands for. A rule that is incomplete leaves out a role or a limit.

**What is not measured yet:** a coding agent. It may run every command, so it needs a machine that holds nothing of value, and nobody had one with the key of a vendor. It is on the list in #1445. When a coding agent needs fewer minutes than our way with the same model, this result is out of date.

**What to know about these numbers.** The company is made up, and its people know our way: whoever wrote the right map of the returns desk also built the drafts from OpenAPI files, and some faults in the data are of the kind that our checks look for. The right map and the minutes were on `main` before the first run and have not changed since. The code that reads our package was corrected once after the first run: it had not recognised one draft whose name was already taken by another. The library's first three runs ended with an error because we had called it in a wrong way. They are not counted.
