# A second look at the code

Have an agent write the rules of a [feature](features.md) from its code twice, and the two texts are not the same: a rule
is missing in one, a limit is read wrongly in the other. **Second look** makes use of that. An agent that does not see the
document reads the code once more, and the two sets of rules stand beside each other. What only one of them has is what a
person should look at (RUL-6).

It looks for **what is missing altogether**. Whether the rules that are there say what the code does is another question, with
another answer: each one is [checked against its lines of code](rule-verdicts.md), by itself, when an agent wrote it.

| | [Check against the code](rule-verdicts.md) | Second look |
| --- | --- | --- |
| Asks | Is this rule right? | Which rules are missing? |
| Reads | one rule and the lines it rests on | the code of a whole feature, without knowing the rules |
| Runs | by itself after the agent wrote, and for all rules of the project | when you ask for it, for one feature |
| Costs | a cent or so a rule | about as much as writing the feature's rules did |

How far apart several runs are is written in
[reverse-engineering.md](reverse-engineering.md#how-alike-two-runs-are).

## Having the code read again

In the section **Rules** of a feature the link **Second look** opens the page. **Read the code again** starts the agent on the
account of the person who pressed it. It costs about as much as writing the feature's rules the first time did; the page
shows the price afterwards. **Stop** ends it.

- The agent gets the name of the feature, the features around it, and the files and folders to begin with: those the
  document's rules were read from ([evidence](rule-evidence.md)) and those its code links name. It is not told that
  there are rules already. Where the documents lie in the repository, their folder is named as one not to open, and lines from there
  are no evidence.
- It reads **one repository**: the one that holds most of the feature's code. Others with code of it are named on the
  page as not read, and rules whose code is there are listed as **Not looked at**.
- The lines each rule names are compared with the file at that commit, as everywhere
  ([rule-evidence.md](rule-evidence.md#checked-before-it-is-kept)). Lines that hold something else are left out.
- You choose how strong its model is: **Recommended** and **Strong** take the strong one, **Quick** the quick one
  ([which model does what](recovery-runs.md#which-model-does-what)). The page says afterwards which model read the code.
- Everyone on the project reads the page, so a weakness in the code (anyone can change a price) is not written there: it
  goes to the project's [security contacts](security-findings.md), and the page does not say that there was one.

## What the page shows

| | What it means | What you can do |
| --- | --- | --- |
| **They do not say the same** | Both read the same rule. Another number, a "not" on one side, another word in the same sentence or its opposite ("at least" and "at most", "before" and "after"), or the same lines of code in quite other words | **Take over these words**: a suggestion on the rule. **Ask which is right**: an open point |
| **Only in the second look** | May be missing in the document | **Take over**, one or all: suggestions with a new id and the lines of code |
| **Only in the document** | The second look did not write it. It can be right all the same | Look at the code when you are not sure |
| **Not looked at** | Its code is in a repository that was not read | |
| **In both** (closed) | The second look has the rule too, and no number, "not" or single word speaks against it. Where its words are others, they stand below the rule: two that come from the same lines can still mean something else | Read both when the rule matters |

**Nothing in the document changes by itself.** What you take over is a [suggestion](suggestions.md) that somebody accepts or
rejects. A new rule goes after the last one of its section. In a document that has only one of the two sections of rules, it goes there. Once it is accepted, the lines of code the second look named are the evidence of the new words. An approved document takes none until it is opened for changes. The page shows what became of each: accepted,
rejected, or that the rule has other words since. A suggestion that still waits is not made again by the next look. Words that another
suggestion wants to change already get no second one: the page says that the rule was left; decide on the other one first.

### Rules that people confirmed

A rule that somebody [confirmed](rule-evidence.md#read-concluded-or-confirmed) keeps its words, whatever a second look
finds: it takes no suggestion from here. When the second look contradicts it (another number, a "not", another word), an
[open point](open-points.md#a-rule-that-looks-wrong) about the rule is proposed at once, with both wordings and the lines.
There a person decides: keep the rule, or fix the code.

### How two rules are found to be one

By the lines of code first: both were read from the same ones, or from the same words of code in the same file. Then by
what they say: the words they share, where a rare word and a number count more than others, in whatever order and form. 24 hours
are one day, and "no more than 5" is "at most 5".
Of 20 made-up pairs of wordings 18 are found, and none is paired with a wrong partner. It compares words and not
meaning: two that say the same in quite other words are listed as one missing and one too many, and a pair can be marked
as different that means the same. Read both.

## Limits

- One agent job at a time works on a document (409 `job_running`).
- At most 500 rules of each side are compared; what does not fit into the result (256 KB) is counted on the page.
- One press takes at most 50 rules over.
- The result is kept for **90 days**, with its agent job. Only the newest one is shown. While another look reads, or
  after one failed, the one before stays on the page.

## Who may do what

Everyone with a role on the project who reads the document sees the page. Who may suggest in it starts a look and takes
rules over; the person who started it, and an Admin of the project, stop it. An organisation can limit the agent to
repositories that the person can open at the Git host ([agent-jobs.md](agent-jobs.md)): then a look at another repository
is neither started nor shown. Guests do not see the page. No API token, agent or automation starts one.

## API

A person's browser session only, below `/api/v1/orgs/:orgId/documents/:documentId/second-look`:

| Route | Needs | |
| --- | --- | --- |
| `GET` | `document.read` and a role on the project | the newest one: `state` (`none`, `reading`, `done`, `failed`), `result` with its `pairs`, and what the person may do |
| `POST` | `document.suggest` | the agent reads the code again (202) |
| `POST /take` | `document.suggest` | `{ jobId, as: "suggestion" or "point", rules: [n] }` answers `{ taken, left, look }` |

409 `conflict` with `details.reason`: `no_repository`, `repository_not_read`, `about_release` (the feature is
[about the code of a release](design-documents.md#a-document-about-a-release), and a second look reads the code as it is now),
`looked_again` (somebody had the code read again since), `approved`. 409 `agent_not_ready` without an AI connection.

## For developers

- Server: `apps/platform-api/src/specs/second-look/`. `places.ts` says which repository and files, `kind.ts` is the agent job
  of the kind `feature_second_look`, `store.ts` its report, which holds the result (no table of its own), `points.ts` the open
  points, `service.ts` reading, starting and taking over. Suggestions are written by `feature-rechecks/findings.ts`, as
  those of [What changed?](feature-rechecks.md).
- Shared: `@nexgile/spec-model/rule-comparison` pairs the rules (pure), `@nexgile/spec-model/second-look` is the prompt and
  the answer.
- Page: `apps/web/src/specs/second-look/`.
- Tests: `rule-comparison.test.ts` with the made-up pairs, `second-look/__tests__/second-look.integration.ts` (a second run with
  one rule more, one missing and one with another number), and `apps/web/e2e/specs/specs-second-look.e2e.ts`.
- The kill switch is `specs.second_look` ([kill-switches.md](../runbooks/kill-switches.md#specssecond_look)); the limits are
  in [limits.md](../cloud/limits.md).
