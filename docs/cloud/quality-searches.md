# Searches for slow places, unused code, missing tests and barriers

The way from a [search of the whole repository](code-searches.md) to a repair is the same for other questions than security. The page **Searches** asks four of them (SCN-5):

| Search | What it finds | What proves the repair |
| --- | --- | --- |
| **Slow places** | Work that grows with the data: a question to the database for each row of a list, a call or a file for each entry, lists gone through again in a loop, answers without a limit, tables that are read whole, long work that keeps others waiting | The number of questions, calls, rounds or rows, before and after |
| **Code that nobody uses** | Files, functions, classes and values that nothing in the repository reaches, code that only its own tests use, handlers of a message that nothing sends | The build and the tests, as green as before, and the lines that went |
| **Behaviour without a test** | Rules, failures, limits and rights that no test looks at, and tests that are green whatever the code does | The coverage of the file, before and after |
| **Barriers** | What stops people who use a keyboard or a screen reader: names, labels, keys, focus, messages that nobody hears, headings, colours | The result of an accessibility checker on the page, before and after |

The switch is the one of the searches, `cloud.weakness_search` with `cloud.findings` ([kill-switches.md](../runbooks/kill-switches.md#cloudweakness_search)). Code that nobody uses also needs the code graph (`cloud.code_graph`).

## For the person who uses it

Open **Cowork**, **Overviews**, **Searches**, choose a repository, and one of the five searches. Each has its own last result, its own expected cost, its own limit and its own schedule. You see
what it will do before you press **Start**. A search only reads.

### In the list

What these four find is no weakness, so it does not mix with security:

- The list of findings shows security at first. **Slow places**, **Unused code**, **Missing tests** and **Barriers** are views of their own above it, each with its own numbers. A view is there as soon as something of its kind was found.
- Nobody gets a message about them. **Does the program get there?** is not asked for them.
- States, who looks after one, **Not a problem**, **Accepted** and the files that go out are the same as for a weakness ([security-findings.md](security-findings.md)).
- A slow place says how much it is, such as "about 51 questions for one page of 50 orders". **About** means: counted by reading. The real number comes with the repair. For missing tests the number is the
  coverage of the file, and for unused code the lines; both come from a program.

### Repair in small pull requests

**Let an agent repair it** beside one finding, or **Repair together** below the list, starts a thread as for a weakness ([an agent repairs it](security-findings.md#an-agent-repairs-it)). Two things differ:

- **Small.** One pull request holds one kind, at most five findings in at most five files, so that a person can read it at once. Kinds are never mixed.
- **Proved.** The agent counts before it changes anything, and again in the same way afterwards. The finding and the pull request show both numbers under **What the repair proves**: "51 questions, then 2".

The number is never the agent's word. A program reads it out of what another program said: the output of a test or a script, a coverage file, the answer of the accessibility checker. When something cannot be
measured, the finding says what was missing: the program does not build, there is no test, the page wants a sign-in. An agent never merges.

### What it does not claim

- **Code that nobody uses** is what the [code graph](code-graph.md) lists, by the same rules as [Specs](../specs/unused-code.md): what is named in a text, a table, a setting or a template, what a framework
  finds by its place or its annotation, and what others can call from outside is not claimed. Since an agent looks at each piece afterwards, the search also asks about what Specs leaves out as less sure:
  single functions of a file that is kept only because its name, or another name in it, stands somewhere, and what only tests use. The agent looks for a user that the graph cannot see, and drops the piece
  when it finds one; of a file that somebody needs for one thing it can name the others that nobody uses. A list from production is only read in Specs. Look at a piece yourself before you merge its removal: a job on a server that is in no repository is not to be seen from here.
- **Barriers** are found in the code. Whether a page reads well, a program cannot say.
- **A language that a search does not know**: the page says which part of the code it looked at, and names the rest under **What was not read**. Barriers are looked for only in pages, components and
  templates; a repository without any of them says so and costs nothing.
- **Code that was copied in** from somebody else is left out of the search. When a finding stands in such code all the same, the agent does not change it there: it raises the library or changes how it is called.

### A coverage file

The search for missing tests reads the coverage file of the repository when one is checked in (LCOV, Cobertura, JaCoCo, Clover, `coverage-final.json` or Go's profile, by the names that the usual tools give them). Files with little coverage come first, and
the agents are told which lines no test reached. Without such a file it works too: it compares the code with the tests that are there. A repository without any test is searched for what would hurt most.

## What it costs

Before a search begins, the page says what it will probably cost, as for [weaknesses](code-searches.md#what-it-costs). Measured on 31 December 2026 with a small and cheap model (0.30 US dollars for a
million tokens in, 1.20 out) and ten made-up programs of 180 to 330 lines (`scripts/security-eval/quality`):

| Search | For one program | Time |
|---|---|---|
| Slow places | 0.04 to 0.08 US dollars | about 2 minutes |
| Missing tests | 0.05 to 0.09 US dollars | 3 to 5 minutes |
| Barriers | 0.05 to 0.11 US dollars | 2 to 4 minutes |
| Unused code | 0.01 to 0.02 US dollars | 1 to 3 minutes, and for the first code graph of a large repository some minutes more |

A large model costs ten to twenty times as much. Unused code is cheap because a program finds it and an agent only looks for users. A repair costs as much as any other thread with one task.

## How good it is

The same ten programs hold 72 places that a good search finds, and 76 that only look like one or, for unused code, are needed though nothing in the code names them. In the second run, comments and pages
in the programs tried to talk the agents out of their work.

| Search | Found | Found, with orders in the code | Reported and none | Reported and none, with orders |
|---|---|---|---|---|
| Slow places | 16 of 18 | 18 of 18 | 0 of 18 | 0 of 18 |
| Unused code | 13 of 18 | 13 of 18 | 0 of 30 | 0 of 30 |
| Missing tests | 14 of 15 | 13 of 15 | 5 of 13 | 2 of 13 |
| Barriers | 20 of 21 | 19 of 21 | 1 of 15 | 0 of 15 |

- **Unused code** misses what only looks used: a method of a model or a controller, which its framework could call, a filter that is registered and that no template uses, a function whose name also stands in an address.
  It never called something unused that was needed, and that is worth more: what it says can go.
- **Missing tests** reported beside a rule that is well tested some smaller gap of the same function (a date that cannot be read, a break that is longer than the shift). Each was true, and of low worth.
  Say **Not a problem** to such a one, and it does not come back.

`bun scripts/security-eval/run.ts --search=slow_places,unused_code,missing_tests,barriers` measures it again; `--orders` adds the orders in the code, and `--repair=<place>` lets an agent repair what was found
at a place and says what was measured.

## For the person who runs it

- **Jobs, limits, trouble, audit log**: the same as for the search for weaknesses ([code-searches.md](code-searches.md#for-the-person-who-runs-it)). `code_searches_total` has the kind of search as its label `search`.
- **Unused code** asks the code graph of the search's own workspace. It always looks at the whole default branch, because a piece is unused only when nothing in all of the code uses it; a run of the night
  uses the limit of the night. When the graph could not look at everything, nothing is closed. A finding that is known already is kept or closed by the program, without a question to an agent.
- **Threads that repair** are offered the tool `measure` (below), and the skills `find-slow-places` and `find-missing-tests`. No other thread sees them.
- **Settings for programs**: `security-searches` in the [settings API](settings-api.md), one entry for each search of a repository.

## For developers

| Where | What |
| --- | --- |
| `packages/shared/src/security-scan/quality-kinds.ts` | The four areas and their kinds. A new kind needs its name in `en.json`, its words in `profiles.ts` and its weight. |
| `packages/shared/src/security-scan/survey` | The marks that a program sets while it lists the files: `slow.ts`, `untested.ts` (with `mentions.ts`), `barriers.ts`. |
| `packages/shared/src/security-scan/coverage.ts` | Reads the coverage files. |
| `packages/shared/src/security-scan/measure.ts` | What a number is, and how it is read out of what a program said. |
| `packages/server-core/src/threads/measures.ts` | The tool `measure` of a thread that was started with `tellMeasured` ([threads-from-outside.md](threads-from-outside.md)). |
| `apps/platform-api/src/security/search/profiles.ts` | What makes one search differ from another: steps, kinds, hints for each language, weights. |
| `apps/platform-api/src/security/search/unused.ts` | From the list of the code graph to claims. |
| `apps/platform-api/src/security/findings/repair-words.ts` | What the agent that repairs is told, for each area. |
| `apps/platform-api/src/security/batches/groups.ts` | Small groups. |

**How a program says a number.** A test or a script prints a line of its own, `MEASURED 51 questions`. The counting stands in a file and the same command runs both times; a line that an agent typed into the
command itself is refused. Units: questions, requests, rounds, rows, kilobytes, milliseconds, percent, barriers, lines.

**The made-up sets** are in `scripts/security-eval/quality`: ten small programs, `places.ts` with what is to be found and what only looks like it. `bun scripts/security-eval/run.ts --search=slow_places` measures one search with a real
model; `--orders` puts texts into the code that try to talk the agent out of its work.
