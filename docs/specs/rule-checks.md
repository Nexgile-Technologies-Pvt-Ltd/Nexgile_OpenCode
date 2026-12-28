# Rules sent to the people who know

"400 rules were read out of the old system. Who says which of them are right?" An editor sends the rules of some
features to the people who know them, and each of them says of one rule after the other whether it is right (RUL-3). An
answer confirms the rule, or corrects it with a suggestion in the document.

What nobody has written down cannot be sent for a check. The agent asks a person about it: [expert-interviews.md](expert-interviews.md).

How far a rule can be relied on before anybody was asked: [read, concluded or
confirmed](rule-evidence.md#read-concluded-or-confirmed).

## Sending

Who may edit the project's documents sends rules: for each **feature** (an area) one to ten people, or one person for a
branch of the feature tree. By default these are the rules that were only concluded and those without evidence; the
rules that were read in the code can be added, or single rules be named.

- **People** can be asked who may suggest in the project's documents: a Commenter and above. For each feature up to three
  people are proposed who may know it: they answered or confirmed rules of it before, approved or reviewed a spec that
  changed it, or decided its suggestions. Whoever owns code that the feature links to counts as well
  ([code-owners.md](code-owners.md)), and comes before somebody who only accepted the suggestions, however many there were.
- **A confirmed rule is never sent** (it comes back only [when the software has changed](#when-the-software-has-changed)), and one that is confirmed meanwhile waits for nobody any more.
- **The same rule and person again adds nothing.** A person is asked once more only when the rule has other words since
  their answer, or when the confirmation was taken back.
- **Two people** can be asked to confirm a rule before it counts as confirmed (`needed`).
- At most 2,000 rules wait for one person, in all projects of the organisation together. A send that goes above that is
  refused as a whole and names who has how many.

**Send rules for checking** is on the page [Progress of the checks](#progress-of-the-checks), and **Send for checking** in
the **Rules** tab of a feature, for that feature alone, where single rules can be left out. The dialog asks two things:
which rules, by how far they can be relied on, and who knows them. A person chosen at **All features**, or at a feature
with others under it, gets everything below that has no choice of its own; so 400 rules go to six people with six choices.
**Take the people who may know** fills in those who are proposed. The button says how many rules go to how many people.

Each person gets one notice for a send, whatever the number of rules, and a reminder after 5 and after 10 working days
while rules wait.

## Answering

The page **Rules to check** (`/specs/<project>/checks`) is for people who know the work and may never have seen Specs. The
notification leads there, the project's home has an entry under **Waits for you** (**Needs attention** without the new screens) with the number of rules that wait, and
the **Features** page a link.

- **One rule at a time**, in large letters, between the rule before it and the one after it, in the order of the features.
  Above it: how many are to go. If the rule was changed since it was sent, the page says what it was; if it was only
  concluded, it says why.
- **The code is hidden** until somebody asks for it with **Show the code**: the lines, the file's name, the commit.
- **Four buttons**, also the keys 1 to 4. A key works only while nobody types and no form is open, and not in the first
  0.3 seconds after a rule appeared, so that a key pressed twice is not an answer to the next rule. The checkbox below
  turns the keys off for this browser.
- **The next rule is there at once**, while the answer is stored. It is counted once the server has it; one that was not
  stored comes back with what the person wrote and the reason. Who closes the page before that is warned.
- **The place is kept by the server**: the queue is what is not answered yet, so a person goes on another day, on a phone,
  or on two devices at the same time.
- **Your answers** lists what the person said, with what became of each correction. Each can be changed.

A rule waits only for the person who was asked. Nobody else reads or answers in their place, the sender neither.

| Answer | What becomes of it |
| --- | --- |
| **Right** | The rule is confirmed in the person's name, with the date, as if they had confirmed it in the **Rules** tab |
| **Not right**, with what is right | A suggestion in their name on the words of the rule that differ. Once somebody who decides suggestions accepts it, the new wording is confirmed in the name of the person who wrote it. The rule's id stays |
| **Not right**, without it | The sender sees it. The rule is not confirmed |
| **I do not know** | The same |
| **Not my area** | With "Who knows?" the rule goes to that person, who sees who passed it on. Without it the sender sees that nobody has it |

- With "Not right" a person can say that **the code does it wrong too**. Then the document is right about what the product
  does, so the rule gets no suggestion: it becomes a [rule that looks wrong](open-points.md#a-rule-that-looks-wrong), with
  the answer beside the rule, and whoever may edit the documents decides whether the code is fixed. When the rule has such a
  point already, the answer is a comment on it. Without open points (`specs.open_points` or `specs.rule_decisions` off) the
  answer is a suggestion as before.
- **An answer is about words.** It names the rule's words that the person saw; when somebody changed them meanwhile,
  nothing is stored and the person reads the new ones first. Spaces and capital letters do not count.
- **An answer can be changed.** The newest one counts, the earlier ones stay in the history. A correction that still
  waits is withdrawn with it; one that was accepted is not undone.
- **A correction is a suggestion like any other** ([suggestions.md](suggestions.md)): the document's rights and limits
  apply, and it stands beside the text. When the document takes no more suggestions, or another one is on the same words,
  the answer is stored all the same, says so, and the sender finds the correct wording in it.

### When the software has changed

A rule that somebody confirmed comes back into their queue when the agent finds that the code does something else by now
([feature-rechecks.md](feature-rechecks.md#rules-that-people-confirmed), RUL-7). The page asks **The software has changed.
Which is right now?** and shows the words they confirmed, with the date, and what the agent reads in the code, with the
reason. The words that differ are marked in both. This also reaches people nobody ever sent the rule to: whoever confirmed it is asked.

| Answer | What becomes of it |
| --- | --- |
| **The new words are right** | The person stands behind the agent's suggestion. Once it is accepted, the new words are confirmed in their name |
| **The old words are right** | The rule stays confirmed. The agent's suggestion is rejected when the person may decide suggestions, else it waits for somebody who may |
| **I do not know**, **Not my area** | As for any other rule: it is not confirmed any more by this person, and can be passed on |
| **Neither: say what is right** | A suggestion in their name, as with "Not right" |

When the agent says that the rule is **gone** from the software, "The new words are right" says that it does not hold any
more. As soon as somebody decides the suggestion, the rule waits for nobody. Nothing is confirmed or changed until then: a
rule a person confirmed is changed by a person's decision only.

### When people contradict each other

One says a rule is right and another that it is not, or two say different things are right: the rule is not confirmed, and
the project gets an [open point](open-points.md) with each wording as a side and who said what in the note. The person who
sent the rule owns it. A rule has one such point at a time, and none is added for the same answers after it was
decided.

## Progress of the checks

Who may edit the project's documents sees at `/specs/<project>/checks/progress` how far everybody is, for all rules that
were sent or only for their own: how many rules are confirmed, how many answers are still to come, by person and by
feature. The numbers change while people answer.

**Needs you** lists what does not go on by itself: rules that need somebody else to answer, rules that are not right and no
correction of them waits in the document (nobody wrote what is right, it could not be suggested, or an open point asks whether the code is wrong), rules on which people disagree, and rules that wait for somebody who can no longer answer. Each leads to
its rules, with every answer, its date and the words it was about. A rule whose open point is decided or dismissed
needs nothing more: it leaves the list, and leads to the decision. An answer given after that brings it back.

## Who is asked and no longer there

A rule that needs somebody else to answer is listed as such: everybody who was asked does not know, or said that it is not
their area, only one of the two people it needs said that it is right, or somebody changed the rule after they answered: send it
to them again, for an answer is about words. So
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
| `GET …/rule-checks/mine` | `project.view` | one's own rules that wait, in the order of the Features page, each with its neighbours (`first`: the check somebody reads, in front while it waits), and with `proposal` what the agent reads in the code now; `show=answered` has the answers |
| `PUT …/rule-checks/:checkId/answer` | `document.suggest` | `{ answer: right, text }`, `{ answer: wrong, text, right?, codeWrong? }`, `{ answer: unknown }` or `{ answer: not_mine, passTo? }` |

409 `conflict` with `details.reason` `reworded` when the rule has other words by now, `not_in_text` when its line is gone;
404 for a check of somebody else; 422 `limit_reached` (`rule_checks_waiting` with `details.people`, `rule_checks_send`).

## For developers

- Screens: `apps/web/src/specs/rule-checks/`. `queue.ts` is the queue without React and requests (what is counted when, what
  comes back, what a read may change), `useRuleQueue.ts` reads and sends, `model.ts` decides who gets which rules of a send,
  `keys.ts` has the keys. Tests: `__tests__/` there and `apps/web/e2e/specs/specs-rule-queue.e2e.ts`.
- Code: `apps/platform-api/src/specs/rule-checks/`. `store.ts` has the rows and their locks, `service.ts` sending, passing on
  and answering, `correction.ts` the suggestion, `settle.ts` what the answers mean together, `read.ts` the lists,
  `reminders.ts` the job `specs.rule_checks.remind`. Tables `rule_checks` and `rule_check_answers`
  ([database.md](../cloud/database.md)).
- Whether a rule is confirmed is stored in one place only, the rule (RUL-2): `settleRule` writes it there and takes back
  only what somebody who was asked had confirmed.
- The kill switch is `specs.rule_checks` ([kill-switches.md](../runbooks/kill-switches.md#specsrule_checks)); the limits are
  in [limits.md](../cloud/limits.md).
