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

Open **Searches** in Cowork, choose a repository, and one of the five searches. Each has its own last result, its own expected cost, its own limit and its own schedule. You see
what it will do before you press **Start**. A search only reads.

### In the list

What these four find is no weakness, so it does not mix with security:

- The list of findings shows security at first. **Slow places**, **Unused code**, **Missing tests** and **Barriers** are views of their own above it, each with its own numbers.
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
  finds by its place or its annotation, and what others can call from outside is not claimed. After that an agent looks for a user that the graph cannot see, and drops the piece when it finds one. A list
  from production is only read in Specs. Look at a piece yourself before you merge its removal: a job on a server that is in no repository is not to be seen from here.
- **Barriers** are found in the code. Whether a page reads well, a program cannot say.
- **A language that a search does not know**: the page says which part of the code it looked at, and names the rest under **What was not read**. Barriers are looked for only in pages, components and
  templates; a repository without any of them says so and costs nothing.
- **Code that was copied in** from somebody else is left out of the search. When a finding stands in such code all the same, the agent does not change it there: it raises the library or changes how it is called.

### A coverage file

The search for missing tests reads the coverage file of the repository when one is checked in (LCOV, Cobertura, JaCoCo, Clover, `coverage-final.json` or Go's profile, by the names that the usual tools give them). Files with little coverage come first, and
the agents are told which lines no test reached. Without such a file it works too: it compares the code with the tests that are there. A repository without any test is searched for what would hurt most.

## What it costs

EVALUATION-COSTS

## How good it is

EVALUATION-FOUND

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
