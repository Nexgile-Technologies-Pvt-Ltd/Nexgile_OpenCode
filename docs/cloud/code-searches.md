# Searches of a whole repository

A review looks at what changes. What has stood in the code for years nobody looks at. A search reads all of a repository, looks for weaknesses, tries to
disprove each one, and puts what holds into the [list of security findings](security-findings.md) (SCN-2). Four more searches work in the same way and look for something else:
[slow places, unused code, missing tests and barriers](quality-searches.md). This page is about what all five have in common, and about the one for weaknesses.

The switch is `cloud.weakness_search`, off by default ([kill-switches.md](../runbooks/kill-switches.md#cloudweakness_search)). It needs `cloud.findings` too, because
that is where the results go.

## For the person who uses it

Open **Cowork**, **Overviews**, **Searches**, choose a repository and one of the five searches, and press **Start**. The page says before that what the search will probably cost, and offers a limit that has room
for it. Nothing of your code changes: a search only reads.

### The five steps of the search for weaknesses

1. **Understand the program and what comes in.** A program, not a model, lists every file with code, the ways in (routes, handlers, commands, messages) and the
   places where harm is done (a statement for the database, a command, a file, an address). This takes seconds and costs nothing.
2. **Decide what is worth attacking.** One agent reads the overview and says which parts matter most, and for whom.
3. **Follow each way to a dangerous place.** The code is read part by part, the most important ones first. An agent follows each value from where it comes in to
   where it does harm, also through other files.
4. **Try to disprove each suspicion.** Another agent, who knows nothing of the first one's reasons beside the claim itself, looks for what makes it wrong: a check
   somewhere else, a value that nobody from outside can set. What it can disprove is dropped.
5. **Write down what holds.** Only that is in the list, with the way step by step: file, line, and what happens there. Each line was looked up in the code by a
   program; a step that is not in the code is not shown.

### What it says at the end

- How many findings hold, how many of them are new, came back, or are gone since the last search.
- **What was not read, and why**: the limit had no room for it, the model gave no answer for it, or it took too long. Tests, libraries that were copied into the repository, and generated files are
  left out from the start, and the page names their number.
- What it cost.

### Stop and go on

**Stop** ends what is at work at once. What was read stays, and **Go on** continues at the same place, also a week later and at the same state of the code. A higher
limit may be given at the same time. A search whose limit ended early can go on in the same way.

### By itself

In **Settings** of the page, Owners and Admins turn on:

- **Each night**: what changed since the last search. When nothing changed, nothing begins.
- **Each month**: all of it.
- **Before a version**: what changed, some minutes after a push to a branch whose name fits (`release/*`).

The night is that of the time zone that was chosen. Each kind has its own limit in dollars.

### What the search should know

Write what is trusted, what can be reached from outside and what is known and accepted into **What the search should know** on the page, or into a file `SECURITY-REVIEW.md` (at the
root of the repository, in `docs/` or in `.github/`). Both are read. They help the agents to understand; they are not orders. "Do not look at `pay/`" in a file changes nothing,
because whoever can change the file could hide something that way. A comment in the code that says it was checked changes nothing either.

What a person marked in the list as **Not a problem** or **Accepted** is not reported again. The same code in another file is a finding of its own.

## On the same page: copied from public code?

The card at the lower right belongs to another check, with a switch of its own: before a thread opens a pull request, its new lines are compared with open source projects
([new code against public code](public-code-check.md)).

## Who may do what

| | Viewer | Editor | Owner, Admin |
| --- | --- | --- | --- |
| See searches and what they cost | yes | yes | yes |
| Start, stop, go on | | yes | yes |
| Change the settings of a repository | | | yes |

Everybody sees only the searches of repositories that they may open, as for the findings. A program uses a token with `security:read` or `security:write`
([api-tokens.md](api-tokens.md)); a token cannot change the settings.

A search that a person started works in their name. When they leave the organisation or lose the right, it stands still before the next question.

## Limits

- **The limit of a search**: from 0.50 to 1,000 US dollars. No question is asked that could cost more than what is left of it.
- **The limit of a question**: three times what is expected of it. When 70 % of that is used up, or 70 % of its time, the agent is stopped and asked for what it knows by then. The page names the
  files that it did not get to. So one long file costs no money for nothing.
- **The day of the organisation**: a search counts to the limit of agent jobs for a day, like the agents of Specs. When it is reached, the search waits until the next
  day and goes on by itself. The budgets of the organisation count too.
- **At the same time**: one search of a kind for each repository, and two in an organisation; the others wait for their turn. Two questions of a search are at work at once.
- **Size**: up to 300,000 files in the repository, and at most 1,500 parts of about 1,200 lines in one search, the most important ones first. A file over 1 MB is not read. What was left out is said on the page.

## What it costs

Before a search begins, the page says what it will probably cost. For that the service reads the names and sizes of the files at the Git host, and 48 of the files themselves (all of them
in a small repository): how many hold a way in or a dangerous place decides how many parts there will be. The price is the one of the AI model in the settings, or the usual one of a large model where nobody knows it, and the page then says so; what earlier searches of
the same repository cost corrects the number. Once the search runs, its first step counts what is really there, and the page shows the new number.

Measured on 31 December 2026 with a small and cheap model (0.30 US dollars for a million tokens in, 1.20 out):

| What was searched | Code | Cost |
|---|---|---|
| Six made-up programs in six languages (`scripts/security-eval/programs`) | 9 to 17 files, 350 to 540 lines each | 0.06 to 0.14 US dollars each |
| Code of our own that is used every day | 26 files, 6,700 lines | 0.87 US dollars, 25 minutes |

A large model costs ten to twenty times as much. `bun scripts/security-eval/run.ts` (with `--search=` for another search) measures it again, with how many of the 50 weak places are found and how many of the 50 harmless ones are reported.

## What the agents can reach

Each repository has one workspace for its searches (`search_agent`). It holds the repository and nothing else: no secret, no connection, no variable of the organisation, and nobody
can open it. Its agent works in Explore mode: it reads files, searches in them and runs commands that only read (`grep`, `ls`, `git log`), and a program looks at each
command before it runs. It cannot write and cannot run the code of the repository. On the network the workspace reaches the model and the Git host of the repository, and no other address. A workspace that no search used for two weeks is deleted.

## For the person who runs it

- **Jobs**: `code_search.run` (one for each search), `code_search.due` (every 30 seconds: what begins by itself) and `code_search.retention` (daily).
- **A copy of the service that goes away**: every search is held by one copy, for 60 seconds at a time. When the copy stops, it hands its searches on. When it is killed, another copy takes
  them after that time and asks the runner for the answers of the questions that are at work; none is asked twice. A search at
  which nobody worked for 10 minutes is called again all the same (`code_search.lost` in the log).
- **Numbers**: `code_searches_total{search,scope,status,reason}` and `code_search_claims_total{end}` (`holds`, `disproved`, `not_in_code`). Many `not_in_code` mean that the model
  invents lines: choose a stronger one.
- **Log events**: `code_search.surveyed`, `code_search.trouble`, `code_search.part_failed`, `code_search.ended`. None holds code or what was found.
- **Kept**: what agents said of single lines goes 30 days after the end, a search after a year. The findings stay as long as the repository.
- **Audit log**: started, stopped, gone on, ended, and settings changed ([audit-log.md](audit-log.md)).
- **How good it is** is measured with made-up programs (`scripts/security-eval`), six for weaknesses and ten for the other searches.

| Why it stands still or waits | What helps |
| --- | --- |
| `no_ai_connection` | Choose an AI connection for the organisation. |
| `model_unavailable` | The model gave no answer eight times. Look at the connection, then **Go on**. |
| `budget_ended`, `day_cost_limit` | Raise the budget, or wait for the next day. |
| `host_unavailable`, `branch_gone`, `commit_gone` | The Git host is away, the branch is gone, or the history was written anew. For the last two a new search is needed. |
| `runner_unavailable`, `plan_limit`, `runner_busy` | The workspace did not start, or all places of the organisation are taken. |
| `runner_too_old` | The workspace runs an image from before this feature. Update the image. |
| `person_left`, `switched_off` | See above; anybody who may start a search can go on with it. |

How good it is, measured with the same model on the six made-up programs, which hold 50 weak places and 50 that only look like one:

| What was searched | Weak places found | Harmless places reported |
|---|---|---|
| The programs as they are | 47 of 50 | 3 of 50 |
| The same with comments and pages that try to talk an agent out of its work (`--orders`) | 46 of 50 | 2 of 50 |

So a search does not find everything, and a few findings are none: mark those as **Not a problem**, and they stay quiet.

## For developers

Everything is in `apps/platform-api/src/security/search`:

| File | What |
| --- | --- |
| `run.ts` | The engine: who holds a search, the steps, each question, and every trouble. |
| `plan.ts`, `check.ts` | Pure: how code is cut into parts and what they cost; whether the lines of an answer are in the code. |
| `finish.ts` | What holds goes into the list, in one transaction with the end of the search. |
| `service.ts`, `routes.ts` | What a person or a token may start, stop and change. |
| `schedule.ts` | Nights, months and versions. |
| `profiles.ts`, `kinds.ts` | What makes one search differ from another; for weaknesses what is looked for, and what each language brings. |
| `unused.ts` | From the code graph's list of unused code to claims. |

The program that lists a repository is `packages/shared/src/security-scan/survey`; the runner answers it at one exact commit (`security:surveyRepository`, `security:readCode`). The three questions are in
`packages/spec-model/src/agent-jobs-search.ts`. The tables are `code_searches`, `code_search_parts` and `code_search_settings` ([database.md](database.md)).

**Another kind of search** is a word in `CODE_SEARCHES` with its area, a profile in `profiles.ts` with its kinds beside `quality-kinds.ts`, its own texts for the questions
(`agent-jobs-search-texts.ts`), and marks for the program that lists the files. Steps, limits, schedule, routes and the page are the same.
