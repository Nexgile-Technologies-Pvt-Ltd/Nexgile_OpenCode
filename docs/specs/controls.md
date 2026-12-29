# Controls of a regulation

An auditor asks: "Where is each control of the standard built, and what proves that it works?" The controls of a
**regulation or policy** (SCP-7, issue #1056) are a [list of demands](demands.md) of that kind. Each control has one state,
which Nexgile works out from its requirements, their test cases and the proofs people added. Nobody types it.

Nexgile says **covered** and **proved**, never "compliant": whether a standard is met is the auditor's answer.

## The list

A list is made from a [knowledge file](knowledge.md) as any list of demands: the sections are read, and a person accepts what
was found. A control has the number and the words of the source, and can have a title.

- **A text that nobody may copy.** Many standards are sold and must not be copied. Make an empty list of the kind
  "Regulation or policy" and add its controls by hand with their number, a title and where they stand ("Annex A.8.2"), without the text.
- **The official text of a public law**: the list can hold its https address and the date of the version that is meant.
- **What only explains** has the kind Information. It is in the list and has no state.

## The matrix and the gaps

A regulation opens with two more views than a list of demands:

- **Matrix**: a table with a row for each control: its number and title, its state and why, the requirements it is linked to, how
  many of their tests passed, the proofs with their last good day, and the owner. The numbers above it show how many controls are
  in each state; together they are all controls, and pressing one shows only those.
- **Gaps**: the controls that are relevant and not proved, by the reason, with what closes each: the failed test with its run,
  the proof that ended, the missing requirement. A control with two reasons counts for both. **It still holds** says that
  you looked at a control whose words changed.

Both are found by words and by owner; **Only mine** shows the controls you answer for. The address keeps the view and what is chosen, so it can be shared.
A Viewer sees the same and changes nothing.

Open a control to see its requirements, the tests behind them and its proofs, and to change them.

## The states

| State | When |
| --- | --- |
| Covered and proved | Each requirement of it passed its tests, or a person added a proof that is good today |
| Covered without proof | Something covers it, and nothing proves that at the moment |
| Proof too old | A proof ended, and there is no other one that is good |
| Not covered | No requirement and no proof |
| Not relevant | A person said so, with a reason. Their name and the time are shown |

The state is worked out each time it is asked, so a failed test run shows at once. Beside it stand the reasons, the worst first:

- **The words of the control changed.** A newer version of the source has other words, and a person accepted them. What covers the
  control was chosen for the old words, so it is "Covered without proof" until a person looks at it and says that it still
  holds, or until everything that covers it is newer than the change. This holds for each project that uses the list.
- **A test failed.** The last result of a test case of one of its requirements is Fail. A proof that somebody added does not
  outweigh it.
- **A proof ended.** Renew it with a new day, or delete it. This holds also when the tests pass: somebody promised that proof.
- **Not tested.** A part of a requirement has no Active test case, or a case has no result yet or is Blocked.
- **A requirement was deleted.** It covers nothing. It covers again when it comes back.
- **No requirement and no proof.**
- **The organisation said that it is not relevant**, for all of its projects.

### Requirements the agent proposes

The agent looks for the requirements that answer a control, as for [any demand](demands.md#requirements-that-answer-a-demand). When it proposes a whole
requirement or a section, the page shows the sentence of it that led to the control. The sentence is looked up in the document,
so it is never invented; a proposal without one is refused. A proposal counts for nothing until a person accepts it.

Asked how far a regulation is, the agent answers with the states of this page: it is told the state of each control and the
reasons for it, how many controls are in each state, and the reason a person typed for "not relevant". It says "covered" and
"proved"; whether the regulation is met is the auditor's answer, not the agent's.

### Which tests count

A control is linked to requirements as any demand is ([demands.md](demands.md#requirements-that-answer-a-demand)). A test
case counts when it is Active and not deleted, and checks one of them:

| The control is linked to | The test cases |
| --- | --- |
| An acceptance criterion | The cases linked to it |
| A requirement | The cases of its criteria. Each criterion needs one, so a criterion that is added later has no proof until it is tested |
| A rule of a [feature](features.md) | The cases that a person linked to the rule itself ([tests.md](tests.md#cases-and-rules)), and those of the criteria with which specs changed the rule, except specs that were canceled or deleted. Each such criterion still needs one |
| A heading, or a rule that no case is linked to and no spec changed | None. Only a proof that a person adds can prove it |

Of each case the last result counts that is Pass, Fail or Blocked. A result that was skipped or is invalid says nothing, and a deleted run
does not count: the result before it does.

## Proofs that people add

A certificate, a report of a penetration test or a signed policy cannot be tested. A control takes up to 20 proofs in each project:

| Proof | What it is |
| --- | --- |
| Link | An https address |
| Document | A document of the project. While it is deleted, it proves nothing |
| File | A picture, a PDF, a table or another file that a work item takes too ([attachments.md](attachments.md)), one for each proof. It counts once it was checked |

Each proof has a title and the last day it is **good until** (in UTC): today at the earliest, ten years ahead at the most. The day after,
the control says "Proof too old". A proof is renewed with a new day; a new report is a new proof.

A file is stored with the rights of the project: who reads the project reads it, and nobody else. When a proof is deleted, its file
goes too.

## Lists for named people

A project's regulation can be kept to named people, as any [list of demands](demands.md#lists-for-named-people) can: its controls, their states, the files of its proofs
and its notices are then for these people alone, whatever anybody's role is. A list of the organisation is for every member. So it cannot
be kept to named people, and neither can another list of a file that it was made from.

## Lists of the organisation

A standard often holds for many projects. The Owners and Admins of the organisation make a list of it once, and up to 100
projects use it.

- **The list** (its name, version, controls, their kind and title) is changed by the organisation's Owners and Admins only, not by a project that
  uses it. Every member of the organisation reads it. So its files are ones that count in every project: the dialog does not offer a file of a
  source that is [shared with some projects only](share-a-source.md).
- **Each project** has its own answers, requirements and proofs for it, which the project's people change as always. So a control
  used by three projects has three states.
- **The organisation's state** of a control is the weakest one of the projects it is relevant for: proved only when it is
  proved everywhere. No project uses the list: not covered.
- **Not relevant for all.** The organisation's Owners and Admins can say that a control is not relevant for any project, with a reason. It wins
  over what a project says.
- **An owner for all.** They can also name the owner of a control, who is told when a project has none of its own.

A person sees the names and states of the projects they can open. The others count for the state of the organisation, and the page says how many they are.

**Regulations and policies** on the Specs home page shows the lists with the projects that use each. A list opens as in a project; its
matrix has the state for the whole organisation and a column for each project. In a project, **Use a list of the organisation**
in the menu (**⋯**) of the page **Demand lists** takes one.

When a project stops using a list, its answers, requirements and proofs for the list are deleted for good; the documents and
tests stay. When the organisation deletes a list, that happens in every project that uses it.

## When a control goes back

Every 15 minutes a job looks at the lists of the projects in which something happened, and once on each new day (UTC) at all of
them, since proofs end by the day. A control goes back when its state is weaker than at the last look, or its words changed. Then the owner of the
control gets one notice for the list with the number of controls: its owner in the project, else its owner in the organisation, else the
project's Owners and Admins. Somebody who cannot open the list is not told; of a list for named people that no Owner or Admin is on, its people are. The first look at a list only remembers.

"Since" says when a look first saw the control in its state; it is empty for up to 15 minutes after a change.

## The export for an auditor

Freeze the whole project as a [release](releases.md). It records each list of controls as it stood in that moment, and its view **Controls** gives
each list as a Word document or as a table (CSV, its columns apart [in your spreadsheet](work-item-views.md#a-table-in-your-spreadsheet)), at most 10 times a minute:

- the frozen version, when it was frozen and by whom, the edition of the list, and the official text with its date;
- each control with its state and the reasons, or who said that it is not relevant, when and why;
- its requirements with the version of the document and the sentence that answers the control, who linked them and when;
- their tests with version, last result, day and tester;
- the proofs with their last good day, who added them, and the SHA-256 sum of each file;
- for these documents, what was [taken over from before Nexgile](past-versions.md) until the freeze, in a part of its own.

The files are made from what was recorded. Made again a month later they are the same, byte for byte, whatever happened to the
list, the documents, the tests and the proofs since. Only two things are read again: a person's name (somebody whose account was deleted
is "An account that is not there any more"), and what was taken over from before Nexgile, when somebody removed it.

- A release of some features or specs has no controls: what proves a control can stand in any document.
- A list for named people is recorded too, and only they see it in the release, as the list is now for them. Once such a list
  is deleted, nobody sees it there.
- When the list holds what looks like a password or a key, no file is made (`secret_in_export`). Take it out and freeze again.
- The files say what is linked, tested and proved. They never say that the standard is met.

## Who may do what

| | Viewer, Commenter | Editor | Admin, Owner of the project | Owner, Admin of the organisation |
| --- | --- | --- | --- | --- |
| Read the controls with their states and proofs | yes | yes | yes | yes |
| Read the controls of a frozen release and save its files | yes | yes | yes | yes |
| Link requirements, add, renew and delete proofs, say that a control is not relevant or still holds; use a list of the organisation |  | yes | yes | yes |
| Stop using a list of the organisation |  |  | yes | yes |
| Make, change and delete a list of the organisation; answer for all projects |  |  |  | yes |

The organisation's Owners and Admins act as an Admin on each of its projects ([roles.md](roles.md)). Every member of the organisation reads its
lists with the state of the organisation. Who may not read a project's tests sees whether
a requirement passed and how many cases it has, not which.

## API

Each route is described in the [REST API](../cloud/rest-api.md). `LIST` is
`/api/v1/orgs/:orgId/spec-projects/:projectId/demand-lists/:listId`.

| Route | What |
| --- | --- |
| `GET LIST/controls` | The controls with their states, the reasons, the tests behind them and the proofs; by `state`, `reason`, `ownerUserId` and words (`q`); `view=gaps` for those that are relevant and not proved; how many are in each state and have each reason |
| `POST LIST/demands/:demandId/checked` | A control whose words changed still holds |
| `POST LIST/demands/:demandId/proofs`, `PATCH`, `DELETE …/proofs/:proofId` | Add a proof; renew it or change its title (`revision`: 409 `stale_revision`); delete it |
| `POST …/spec-projects/:projectId/control-lists`, `DELETE …/control-lists/:listId` | Use a list of the organisation; stop using it |
| `GET`, `POST /api/v1/orgs/:orgId/control-lists`, `DELETE …/:listId` | The organisation's lists with the projects that use them; make one; delete it |
| `GET /api/v1/orgs/:orgId/control-lists/:listId/controls` | Each control's state for the organisation and in the projects the person can open |
| `GET /api/v1/orgs/:orgId/spec-releases/:releaseId/control-lists/:listId/export?format=docx` (or `csv`) | A recorded list of a frozen release for an auditor (signed in only); `GET …/contents` names the lists (`controlLists`) |

The file of a proof is an attachment with the target `control_proof`. The organisation's own list is read and changed with the
routes of a [list of demands](demands.md#api): `projectId` of the answer of `GET …/control-lists` says where.

A state cannot be sent. For a control, `PATCH LIST/demands/:demandId` takes the states `open` and `not_a_demand` (not relevant,
with a `reason`) and answers 400 for any other. A list of another kind answers 409 `not_a_regulation` for its controls.

## Turning it off

The kill switch `specs.controls` stops every change to proofs and to the organisation's lists, and the notices; a release that is
frozen meanwhile holds no controls. Everything can still be read, also the files of the releases frozen before
([kill-switches.md](../runbooks/kill-switches.md#specscontrols)). The audit log records who added, changed and deleted a
proof, looked at a changed control, used or left a list, and saved the files for an auditor ([audit-log.md](../cloud/audit-log.md)), never a title, an address or a reason.
