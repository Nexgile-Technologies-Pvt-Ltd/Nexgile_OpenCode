# Rules sent to the people who know

"400 rules were read out of the old system. Who says which of them are right?" An editor sends the rules of some
features to the people who know them, and each of them says of one rule after the other whether it is right (RUL-3). An
answer confirms the rule, or corrects it with a suggestion in the document.

How far a rule can be relied on before anybody was asked: [read, concluded or
confirmed](rule-evidence.md#read-concluded-or-confirmed).

## Sending

Who may edit the project's documents sends rules: for each **feature** (an area) one to ten people, or one person for a
branch of the feature tree. By default these are the rules that were only concluded and those without evidence; the
rules that were read in the code can be added, or single rules be named.

- **People** can be asked who may suggest in the project's documents: a Commenter and above. For each feature up to three
  people are proposed who may know it: they answered or confirmed rules of it before, approved or reviewed a spec that
  changed it, or decided its suggestions.
- **A confirmed rule is never sent**, and one that is confirmed meanwhile waits for nobody any more.
- **The same rule and person again adds nothing.** A person is asked once more only when the rule has other words since
  their answer, or when the confirmation was taken back.
- **Two people** can be asked to confirm a rule before it counts as confirmed (`needed`).
- At most 2,000 rules wait for one person, in all projects of the organisation together. A send that goes above that is
  refused as a whole and names who has how many.

Each person gets one notice for a send, whatever the number of rules, and a reminder after 5 and after 10 working days
while rules wait.

## Answering

A rule waits only for the person who was asked. Nobody else reads or answers in their place, the sender neither.

| Answer | What becomes of it |
| --- | --- |
| **Right** | The rule is confirmed in the person's name, with the date, as if they had confirmed it in the **Rules** tab |
| **Not right**, with what is right | A suggestion in their name on the words of the rule that differ. Once somebody who decides suggestions accepts it, the new wording is confirmed in the name of the person who wrote it. The rule's id stays |
| **Not right**, without it | The sender sees it. The rule is not confirmed |
| **I do not know** | The same |
| **Not my area** | With "Who knows?" the rule goes to that person, who sees who passed it on. Without it the sender sees that nobody has it |

- With "Not right" a person can say that **the code does it wrong too**.
- **An answer is about words.** It names the rule's words that the person saw; when somebody changed them meanwhile,
  nothing is stored and the person reads the new ones first. Spaces and capital letters do not count.
- **An answer can be changed.** The newest one counts, the earlier ones stay in the history. A correction that still
  waits is withdrawn with it; one that was accepted is not undone.
- **A correction is a suggestion like any other** ([suggestions.md](suggestions.md)): the document's rights and limits
  apply, and it stands beside the text. When the document takes no more suggestions, or another one is on the same words,
  the answer is stored all the same, says so, and the sender finds the correct wording in it.

### When people contradict each other

One says a rule is right and another that it is not, or two say different things are right: the rule is not confirmed, and
the project gets an [open point](open-points.md) with each wording as a side and who said what in the note. The person who
sent the rule owns it. A rule has one such point at a time, and none is added for the same answers after it was
decided.

## Who is asked and no longer there

A rule nobody can answer is listed as such: everybody who was asked does not know, or said that it is not their area. So
are rules that wait for somebody who left the project, may not suggest there any more, or whose account is gone. The
sender passes them on to somebody else, or takes them back. Passing on moves what waits; what a person answered stays
theirs, and who has a rule already is not asked twice.

When somebody leaves the organisation, the rules that wait for them are in the list of what they looked after:
[handover.md](handover.md).

## What is kept

Each answer with the words it is about, the person and the time. The project's activity and the audit log say that rules
were sent, answered, passed on or taken back, with numbers and never with a rule's words. Everything goes with its rule: a
feature that is deleted takes its checks along. An export to a repository has the confirmations ([rule-evidence.md](rule-evidence.md#in-a-repository)),
not who was asked; a copy of a project has neither.

Guests of a project are not asked.

## API

A person's browser session only: no agent, automation or API token sends or answers.

| Route | Needs | |
| --- | --- | --- |
| `GET /api/v1/orgs/:orgId/spec-projects/:projectId/rule-checks` | `document.edit` | the progress of what one sent (`by=me`) or anybody (`by=everyone`): by person, by feature, and what needs attention |
| `POST …/rule-checks` | `document.edit` | sends: `{ areas: [{ documentId, personIds, ruleIds? }], states, needed }`. The answer says how many are new, and how many were there |
| `GET …/rule-checks/areas` | `document.edit` | the features with their number of rules in each state, the people proposed for each, and everybody who can be asked |
| `GET …/rule-checks/rules` | `document.edit` | the rules behind a number, each with everybody's answers |
| `POST …/rule-checks/pass-on` | `document.edit` | `{ from, to, documentId? }`: what waits for `from` (null: accounts that are gone) waits for `to`, or for nobody (null) |
| `GET …/rule-checks/mine` | `project.view` | one's own rules that wait, in the order of the Features page, each with its neighbours; `show=answered` has the answers |
| `PUT …/rule-checks/:checkId/answer` | `document.suggest` | `{ answer: right, text }`, `{ answer: wrong, text, right?, codeWrong? }`, `{ answer: unknown }` or `{ answer: not_mine, passTo? }` |

409 `conflict` with `details.reason` `reworded` when the rule has other words by now, `not_in_text` when its line is gone;
404 for a check of somebody else; 422 `limit_reached` (`rule_checks_waiting` with `details.people`, `rule_checks_send`).

## For developers

- Code: `apps/platform-api/src/specs/rule-checks/`. `store.ts` has the rows and their locks, `service.ts` sending, passing on
  and answering, `correction.ts` the suggestion, `settle.ts` what the answers mean together, `read.ts` the lists,
  `reminders.ts` the job `specs.rule_checks.remind`. Tables `rule_checks` and `rule_check_answers`
  ([database.md](../cloud/database.md)).
- Whether a rule is confirmed is stored in one place only, the rule (RUL-2): `settleRule` writes it there and takes back
  only what somebody who was asked had confirmed.
- The kill switch is `specs.rule_checks` ([kill-switches.md](../runbooks/kill-switches.md#specsrule_checks)); the limits are
  in [limits.md](../cloud/limits.md).
