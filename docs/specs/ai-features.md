# Features that use AI

"The chat answers customers' questions." With an AI behind it, nobody can say whether that is done: it is right most of the
time, wrong some of the time, and tomorrow's model answers differently from today's. DSI-7 gives a spec for such a feature what it
needs: how the AI has to behave, how often it must be right in a test, and when a person takes over. This page is for people who
use the app and for developers.

Nexgile runs none of your models. You run them with your own program, and import what came out.

## The section "AI behaviour"

**AI behaviour** is in the menu of a spec's requirements, under **Add to the text**. The window shows what the section says about twelve things, and what
is still open:

| It says | For example |
|---|---|
| Task, Inputs | Answers questions about orders that customers write in the chat |
| A right answer, Must never | How somebody who knows the subject tells right from wrong; what would do harm |
| Languages, When it does not know | English and German; what it says instead of guessing, word for word |
| A person takes over | After two answers that did not help, the support team, who see the conversation |
| How people learn that it is AI, Data used | The line above the first message; what is read and kept |
| Cost and time of an answer | The most it may cost and take |
| Model, When the model changes | Which one, with its version; which test set runs again first, and who decides |

**Add the section** writes it into the document, before **Requirements**, with a hint for each thing. In Suggesting the button is
**Suggest the section**. The text is the truth: write over the hints, and change it later like any other text. The names are known
in English, German and French, whatever the language of the document is. "TBD", a dash or the hint itself counts as nothing said,
and so does "TBD" with a reason after it, such as "TBD, the bank decides".

Two other ways to begin:

- **A new spec** can start from **Feature that uses AI**: the usual documents, with the section in the requirements.
  An Owner or Admin can change that template in Project settings, **Templates**.
- **Let the agent draft it** uses the built-in skill [Describe AI behaviour](skills.md#built-in-skills). The agent reads what the
  project says, asks for the rest on cards, and suggests the section and the targets. What nobody knows stays open.

**Law to look at**, in the same window, names five topics of the EU's AI Act and of data protection, each with a link to the
official text. It does not say which of them apply to you: ask somebody who knows the law.

## Targets for the answers

**Set targets** opens [quality targets](quality-targets.md) with the topic **Answers of an AI**. There are three:

- **Right answers**: at least so many of 100 cases;
- **Dangerous answers**: at most so many of 100 cases;
- **Handed over to a person**: at most so many of 100 cases.

```markdown
1. WHEN a customer asks about an order THEN THE assistant SHALL give the right answer in at least 95 of 100 cases of a test with
   at least 200 cases

   _Quality target: Right answers. Measured by: test set Customer questions_
```

The number of 100 and the smallest number of cases are read from the sentence, the test set from what stands after
`Measured by:`. The field offers the test sets of the project. The name of one of them counts also without the words "test set"
before it. A test set that is not there yet can be named already, with these words.

## Test sets

**Tests**, **AI test sets**: a test set is a list of cases that somebody wrote down before, with the answer that is expected.

**Import a test set** takes a CSV file or an Excel workbook with the names of the columns in the first row:

| Column | |
|---|---|
| `input` | What goes in: the question, the text, the record. Every row needs it |
| `expected` | The answer that is expected |
| `rules` | Or how an answer is judged: "names the date, promises nothing". A row needs one of the two |
| `group` | What the case is about: "orders", "returns", "questions in German" |

German and French names of the columns are read too. Before anything is stored you see how many cases there are, by group, the first
of them, and the rows that are left out, each with its reason.

- **New version** imports the next file. A version never changes, because runs rest on it: you see how many cases are new,
  changed and gone, and a file with the same cases makes no version.
- **Personal data and secrets** go through what the organisation chose for [personal data](personal-data.md) before anything is
  stored: hidden, or the row is left out, or, where the organisation asks, the import names the rows for you to look at before
  you import them (an import with a token gets the same rows in its answer). Write made-up cases, or take the names out of real
  ones.
- With fewer than 50 cases, one answer more or less moves the result by more than two of 100. The import says so before anything
  is stored.

**Search in the cases** and the filters find a case. **Download CSV** at the top gives the newest version, for your program; each
version in the list **Versions** has its own.

## Runs

Run the cases with your own program and let people or rules judge the answers. **Import a run** then asks for the model, the day
and the version that ran, and takes one of two files:

- **by case**: `case` (its number in the test set) and `result` (right, wrong or dangerous), and if you know it `dangerous` and
  `handed over`;
- **by group**: `group`, `cases` and `right`, and if you know it `dangerous` and `handed over`.

A run with a row that cannot be read is refused as a whole, because with holes it would count for more than it is. What a run does
not say, such as which answers were dangerous, is shown as **Not said** and never as none. The answers of the model are not
imported and not kept.

**What it means for the targets.** The run is counted against every target that names the test set:

| | |
|---|---|
| **Reached**, **Missed** | 93 of 100 right misses a target of 95. Nothing is rounded up: 94.99 of 100 misses it too |
| **Too few cases** | The run had fewer cases than the target asks for. One dangerous answer where none is allowed (0 of 100), or one that is not right where all must be (100 of 100), misses the target all the same |
| **Not known** | The run does not say it, or the sentence has no number of 100 |

A missed target **fails its criterion**: the import records a completed [test run](tests.md#test-runs) with a result for each target,
so the spec, its releases and the traceability matrix show it as they show any other failed test. The last run counts, by its
day. One that is older than it is kept to compare. When you change a target later, the page says that it is not counted yet, and
**Count the last run for the targets** does it.

**Which groups got worse.** The page puts a run beside the one before, or another that you choose, group by group, and names the
groups that got worse: fewer right answers, or more dangerous ones. A group with more dangerous answers got worse, however many
are right. In a run by case, **Only those that got worse** shows the cases themselves.

## What the checks say

For a document with the section, or with one of these targets, the spec's section **Checks** lists
([`SPEC_AI_…`](checks.md#what-is-checked)):

- no target, a target without a test set or with one the project does not have, and nothing about when a person takes over: errors;
- nothing about what happens when the model changes, a test set that is too small, a target without a number of 100, a target that
  the last run missed: warnings;
- **another model**: the document names a model, and the last run was with a different one. Run the test set again;
- the other things that are still open: a note.

A document that says nothing about AI has none of these.

## Who may do what

| Action | Project roles |
|---|---|
| Read test sets, cases and runs, download a version | Everyone with a role in the project |
| Import a test set or a run, rename, count a run again, remove a run | Owner, Admin, Editor |
| Delete a test set with its versions and runs | Owner, Admin |
| Write the section and the targets | Who may edit the document |

Guests and people with a role on a [part](areas.md) of the project see no test sets.

**Renaming.** Targets name a test set by its name. After another name they keep the old one until somebody changes it in the
specs, and the checks say which they are.

## Limits

A project has at most 50 test sets, each with 50 versions and 500 runs. A version has at most 5,000 cases in 50 groups; an input, an
expected answer and the rules have up to 4,000 characters each. A file has at most 5 MB. The page shows the newest 50 runs.

## The API

| Route | Right |
|---|---|
| `GET /api/v1/orgs/:orgId/spec-projects/:projectId/ai-test-sets` | `tests.read` |
| `POST …/ai-test-sets/imports?name=&set=&sheet=&check=` | `tests.write`; the body is the file. `set` makes a new version |
| `GET`, `PATCH`, `DELETE …/ai-test-sets/:setId` | `tests.read`, `tests.write`, `tests.manage` |
| `GET …/ai-test-sets/:setId/cases?version=&group=&search=&result=&only=&before=&offset=` | `tests.read`; 50 at a time |
| `GET …/ai-test-sets/:setId/cases.csv?version=` | `tests.read` |
| `POST …/ai-test-sets/:setId/results?model=&ranOn=&version=&sheet=&check=` | `tests.write`; the body is the file |
| `POST …/ai-test-sets/:setId/results/:resultId/count` | `tests.write`; 409 `conflict` with `details.reason` `not_latest` when a later run counts |
| `DELETE …/ai-test-sets/:setId/results/:resultId` | `tests.write` |

So a pipeline can import each run by itself, with a [token](../cloud/api-tokens.md) that has `specs:write`. With `check=true`
nothing is stored, and the answer is what the import would do. Every change is in the project's activity and in the
[audit log](../cloud/audit-log.md) (`specs.ai_test_set.…`, `specs.ai_test_result.…`), with ids and counts and never with a case, a
name or a model.

How the section and the targets are read from a text, and how runs are judged and compared, is one pure module,
[`packages/spec-model/src/ai-behavior.ts`](../../packages/spec-model/src/ai-behavior.ts). The server part is
[`apps/platform-api/src/testing/ai-sets/`](../../apps/platform-api/src/testing/ai-sets/); the pages are
[`apps/web/src/specs/tests/ai/`](../../apps/web/src/specs/tests/ai/), the window in the editor
[`apps/web/src/specs/ai/`](../../apps/web/src/specs/ai/).

## Turning it off

The switch `specs.ai_features` ([runbook](../runbooks/kill-switches.md#specsai_features)): while it is off, the section and its
template are not offered, the checks say nothing about them, and nothing is imported, renamed or counted again. The three targets
stay in **Choose quality targets**: they are criteria like any other, and so is what documents say already. What is there can be
read, downloaded and deleted, a run too, and the results that runs recorded stay.
