# What changed since the rules were read

"Three months ago the features were written down from the code. Since then 200 files have moved and somebody changed a
limit. Do we have to do all of it again?" No: **What changed?** on the **Features** page compares the code of now with the
code the rules were read from, and only what does something else is read again (RUL-7).

## Looking

**Look what changed** compares each feature's code: the files its [links](design-documents.md) cover and the files its
[evidence](rule-evidence.md) is in. No agent takes part and it costs nothing. Each feature is one of these:

| | When | What is to do |
| --- | --- | --- |
| **Nothing changed** | none of its files is another one | nothing |
| **Only moved or written differently** | the code is in another file or folder, was cut into several files, joined or formatted differently, and says the same | nothing. Its evidence names the new lines |
| **May do something else now** | something in it is different, or a rule's lines are gone | it is read, [by the agent](#reading-what-is-different) or by a person |
| **The code is gone** | it had code, and none of it is left | a person decides. The document stays as it is |
| **Not compared**, **No code to compare**, **Compared from now on** | with the reason: the repository cannot be read, too many files changed, no code is linked | what the reason says |

When nothing changed at all, the page says so, and that this says nothing of the rules themselves: what code and rules said
differently before stands under **Code and documents**, where a link leads. A feature about a [release](design-documents.md#a-document-about-a-release) is
not compared: it says what that release does, whatever the code of today does.

### From where it compares

Every feature remembers, for each repository, the **commit its rules are known to be right at**. The first one is that of
its evidence. It moves on to the commit of now only when

- a look found that nothing changed, or that the code only moved,
- the agent read what changed and what it found stands as suggestions,
- or somebody pressed **The rules are right as they are**.

A push alone never moves it. A run that left the feature out, failed or was stopped does not either: the next look
compares from the same commit as the last one, so nothing falls between two runs. A feature that has code links and no
evidence has no such commit: the first look says that, and the next one compares from there.

### What counts as the same

- Spaces, tabs, line ends, empty lines, comments (also behind the code of a line) and the way lines are broken do not count; in JavaScript and TypeScript
  neither do the kind of quotes and semicolons at the end of a line, in Python neither does the kind of quotes. In COBOL, JCL, PL/I, RPG and assembler neither do the
  numbers beside the lines (columns 1 to 6 and 73 to 80 of a card). In languages where the indentation says what belongs
  together, such as Python and YAML, a line that now stands in another block is a difference; steps of another width are not.
- A block of lines that stands in another file now is found there, also when a file was cut into several ones or two were
  joined. Imports that follow a moved file do not count.
- Everything else is a difference. When in doubt a feature is read once too often, never left out.

A push already carries evidence along ([after a push](rule-evidence.md#after-a-push)); the look does it once more for
lines that were lost meanwhile. A push compares evidence more strictly than the look: there only spaces and line ends do
not count, so tidied lines (other quotes, a line broken differently, a comment behind the code) wait as a source to
check. When the look finds that such lines are only written differently by the rules above, they are no reason to read
the feature; in a feature that only moved or did not change, the evidence then names its new lines and nobody has to
check it. Evidence that was a comment and reads differently now is still looked at.

**Code links are not changed.** When a folder was renamed, a link that names the old folder covers nothing any more. The
feature is then compared by its evidence and by where its files went, and the link has to be updated
([repository.md](repository.md)).

## Reading what is different

Above the features that may do something else stands what reading them costs, beside what reading the code of **all**
features again would. **Let the agent read them** starts the agent, for up to three features at a time, on the account of the person who pressed it.

For each feature the agent gets the feature's rules, the lines each was read from and the lines there now, and what is
different without what only moved. Lines that had changed before the commit the feature is compared from are no part of
it: of them the agent gets the lines of now, which the rule's words of now were written or kept for. It reads nothing
else. It says of each rule that the change can have touched:

| | What becomes of it |
| --- | --- |
| **still right** | Nothing. When its lines are others now, **Name the new lines** makes them the evidence of these rules in one go |
| **changed** | A suggestion on the words of the rule, with the lines that show it. Once it is accepted these lines are the rule's evidence, in place of the ones that the push changed |
| **gone** | A suggestion that puts a line in place of the rule, saying why the software does not do it any more |
| **new** | A suggestion with a new rule in its section, with the next id |
| it cannot tell | The rule is named, and the feature stays open until a person says that the rules are right |

One file often holds code of several features. The agent is told which others are read for the same change, so that a new rule
is suggested in the feature that it is about, and not in each of them.

A weakness in the changed code goes to the project's [security contacts](security-findings.md) and into no suggestion.

Each is a [suggestion](suggestions.md) of its own that a person accepts or rejects. An approved document takes no
suggestions: what was found is listed beside it. The same goes for a rule that somebody decided to be right in a
[difference](drift-checks.md#what-follows-from-an-answer) while the code is still wrong: what the code says is listed with the way to that
decision, and not suggested.

**When the feature is read again** while a suggestion still waits, what the agent says now counts. Newer words for a rule take the place
of the ones that wait, which are withdrawn. When the rule is right again, because the change of the code was taken back, they are withdrawn
too. The same words are not suggested twice: the suggestion stays with its comments, and nobody is asked again.

The page shows each feature with what was found, what it cost (all readings of it together), and why one could not be read. **Stop** ends the reading
after the features it works on, and the page says how many of them it still finishes; what waits goes on with another press.

### Rules that people confirmed

A rule somebody [confirmed](rule-evidence.md#read-concluded-or-confirmed) is changed by a person only. The suggestion says
who confirmed which words and when, and the rule stays confirmed while it waits. It also goes to the queue of the
person who confirmed it, on the page [Rules to check](rule-checks.md#when-the-software-has-changed): both wordings beside
each other, "The software has changed. Which is right now?" The page of what changed says of each person whether they are
still asked, or what they answered.

### The rules are right as they are

Somebody who read the code themselves presses **The rules are right as they are** at a feature. The next look compares from the commit
of this one. It can be pressed for a feature that may do something else, before or after the agent read it, and for one whose
code is gone.

To have an agent look for rules that were missed, in code that did not change, there is the
[second look](second-look.md).

## Limits

- One look or one reading at a time in a project (409 `conflict`, `details.reason` `recheck_active`).
- A feature with more than 300 changed files is not compared; one look compares 2,000 files, and the features after
  that say so: the next look goes on with them.
- The agent gets at most 1,000 rules and 200,000 characters of difference of a feature. When something was cut, the page
  says so and the feature stays open. The same when a file that changed is [hidden from the agent](../cloud/code-index.md#files-that-the-agent-does-not-read):
  a person looks at that one.
- The reading stops, with the reason, when the organisation's limit for the agent is reached, the AI connection fails, or
  the person who started it may not suggest in the project any more. A feature on which another agent job works waits for it.
- Only the newest look of a project is kept, and an older one as long as something that it suggested waits for somebody.

## Who may do what

Everyone who reads the project's documents sees the page. Who may edit them looks, has features read, stops, takes over
lines and says that rules are right. Guests of a project do not see it. No API token, agent or automation starts a run.

## What is kept

The commits, the verdict of each feature, names of the files the agent reads, what it found, and the cost. No code is
kept: it is read from the host again when a feature is read. The project's activity and the audit log say that somebody looked,
started, stopped or settled a feature, never a rule's words. Everything goes with the project, a feature's part with the feature.

## API

A person's browser session only, below `/api/v1/orgs/:orgId/spec-projects/:projectId/feature-rechecks`:

| Route | Needs | |
| --- | --- | --- |
| `GET` | `document.read` | `{ recheck, enabled, mayLook }`: the newest one with its features, or null |
| `POST` | `document.edit` | looks what changed (201, state `looking`) |
| `POST /:recheckId/start` | `document.edit` | the agent reads what waits; 409 `agent_not_ready` without an AI connection |
| `POST /:recheckId/stop` | `document.edit` | nothing more is started |
| `POST /:recheckId/features/:documentId/settle` | `document.edit` | the rules are right as the code is now |
| `POST /:recheckId/features/:documentId/take-lines` | `document.edit` | `{ taken, left }`: the lines of now become the evidence of the rules that are still right |

409 `conflict` with `details.reason` `recheck_state` when the run is not in a state for that. States: `looking`, `ready`
(something waits to be read), `reading`, `stopped`, `done`, `failed`. Open pages follow by the event `feature_recheck.changed`.

## For developers

- Code: `apps/platform-api/src/specs/feature-rechecks/`. `commits.ts` keeps the commits, `feature-files.ts` (pure) says which
  files of the two commits belong together, `differences.ts` (pure) what is left when moved and reformatted lines are taken out,
  `look.ts` the job `specs.recheck.look`, `reading.ts` the job `specs.recheck.read` and the agent job of the kind
  `feature_recheck`, `findings.ts` the suggestions and the queues, `earlier.ts` those that wait from an earlier reading, `service.ts` the changes, `store.ts` the rows.
  Prompt and answer: `@nexgile/spec-model/feature-recheck`. Tables `feature_code_commits`, `feature_rechecks` and
  `feature_recheck_items` ([database.md](../cloud/database.md)).
- Page: `apps/web/src/specs/what-changed/`, tests there and `apps/web/e2e/specs/specs-what-changed.e2e.ts`.
- The example of 200 moved files and two changed rules is `__tests__/rechecks.integration.ts`: it leads to two suggestions,
  and its price is measured against a run over everything.
- The kill switch is `specs.feature_rechecks` ([kill-switches.md](../runbooks/kill-switches.md#specsfeature_rechecks)); the
  limits are in [limits.md](../cloud/limits.md).
