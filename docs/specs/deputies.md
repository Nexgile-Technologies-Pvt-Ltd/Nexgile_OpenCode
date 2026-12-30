# Deputies: somebody stands in while you are away

"The only approver is on holiday for three weeks." A **deputy** (SGN-8) stands in for a person from one day to another.
While it lasts both may act, and everything the deputy approves says both names: "Dana for Kim".

This page is for everybody who approves, for owners and admins, and for developers. How approvals work is in
[approvals.md](approvals.md).

## Setting a deputy

| Where | Who | For whom |
| --- | --- | --- |
| **Account > Deputies** | everybody who belongs to an organisation | themselves |
| **Settings > Members** of the organisation | its owners and admins | anybody, for example somebody who is ill |
| A project's **Settings > Members** | the project's Owners and Admins | the project's people, in projects they run |

The form asks who stands in, the first and the last day, the time zone in which these days are meant, and whether it is
for all projects or for chosen ones. Both days count: "until 23 January" ends at midnight after the 23rd, where the person
is. A day begins and ends in the time zone that was chosen, not where the reader or the server is.

When somebody else sets it, the person is told, in the app and by email, with the name of who did it. The deputy is told
each time. Every setting, change and end is in the audit log.

- **The role.** Nobody gets more rights on a document than they have. In the chosen projects the deputy needs the role that
  approving a phase or deciding a change request needs there; the form names each project where it is too low, the role it takes and the one they have. With
  "All projects" one project where they could approve is enough, and the list says where they can not yet.
- **Several.** A person can have up to 20 deputies set, for example one for each project or one after the other. The same
  deputy twice for the same project and the same days is refused: change the entry instead.
- **How long.** At most 366 days, beginning at most 366 days from now.
- **Ending it early.** The person, whoever may set it, and the deputy themselves can press **End now**. A deputy cannot
  change the days or the projects.

- **One of the two leaves the organisation.** It ends at that moment, and the other one is told. If the deputy left, the days that
  are left are on the list of what is [passed on](handover.md), so that an owner or admin can name somebody else for them.

**After the last day the right is gone without anybody doing anything.** Nothing has to run for it: whether somebody
stands in for somebody is looked up at the moment they press Approve.

## What a deputy does

| | While it lasts |
| --- | --- |
| Approving | the deputy may approve in each step in which the person may |
| Withdrawing | the deputy takes back what they gave; the person takes back what was given for them |
| Sending back, reopening | like approving, with both names |
| Review requests, "your turn", reminders | go to both; the deputy's says "You stand in for Kim." |
| [Change requests](change-requests.md) | the deputy decides those that wait for the person, with both names |
| Open points | the deputy finds the person's points under Owner: **Me** too, and what the person is told about a point given to them or due soon goes to both |
| [Differences between code and documents](drift-checks.md#who-is-asked) | the person's differences are also on the deputy's list, and the deputy is the first one who is asked too when nobody answers |
| The project's home page | what waits for the person's approval is also on the deputy's list, with whose it is |

- **You hear of it.** For each approval that your deputy gives for you, each text they send back or reopen for you, and each
  change request they decide for you, you get a notice in your inbox and by email ("Dana approved “Requirements” for you").
  So nobody comes back and finds their name under something they never heard of.
- **One vote.** What the deputy approves for a person takes the turn of both. When the person comes back and presses
  Approve in the same step, they read that Dana has approved for them; withdrawing that approval lets them give their own.
- **The own right comes first.** A deputy who may approve in a step themselves approves for themselves there, once. The
  same person never fills two places of a step, once for themselves and once for somebody else.
- **A deputy of a deputy does not count.** When Dana stands in for Kim and Lee for Dana, Lee approves for Dana, never for
  Kim.
- **What was given stays.** The end of the time takes no approval back. It falls away for the same reasons as any other:
  the person or the deputy left or lost the role, the text changed, or somebody withdrew it.
- **A signature is the deputy's.** Where approvals are [signed](signatures.md), the deputy signs with their own name and sign-in, and
  "for Kim" is printed with it.
- **The names stay.** The history, the approval dialog, releases, their files and the Word and PDF files of a document name
  both people. When an account is deleted later, "for someone" stays, so nobody reads the approval as the deputy's own.

A deputy does not see more than before: private chats, documents and projects they have no role on stay closed to them. A
[guest](guests.md) cannot be a deputy and cannot have one. Approving for somebody, and setting, changing and
ending a deputy, takes a person who is signed in: no program with an API token and no MCP client does it.

## When something is not as expected

| What you see | Why |
| --- | --- |
| "This person cannot stand in there: their role is too low." with a list of projects | Give the person that role on the project, or choose somebody else or fewer projects. |
| The deputy has no **Approve** button | It has not begun, it is over, the project is not among the chosen ones, their role was lowered since, or it is not the turn of the person's step. The Deputies page shows days and projects. |
| "… approved this phase for you" | The deputy was first. Withdraw that approval to give your own. |
| Someone still gets notices after the last day | Notices sent before stay in the inbox; the page behind them shows what they may still do. |

## For developers

- **One table**, `person_deputies` (`0236_deputies.sql`): the days as they were entered, their time zone, and the two
  moments they mean (`starts_at`, `ends_at`), computed as it is saved. Every question compares these two with the clock of
  the action (`src/specs/deputies/store.ts`), so there is no job, and a change of the clocks inside the period needs
  nothing. Rows that are over decide nothing and are removed at the next change in the organisation; the audit log keeps
  that they were there.
- **The rules are pure**: whose turn an approval takes is `turnToApprove` in
  [`packages/spec-model/src/approval-steps.ts`](../../packages/spec-model/src/approval-steps.ts); which role standing in
  needs is `deputyNeeds` in `apps/platform-api/src/specs/approver-rules.ts`.
- **What an approval keeps**, and a decision on a change request: `for_user_id`, and `as_deputy`, which stays when the account is gone. In answers it is
  `standingInFor`, and it is there only when there is something to say.
- **Routes** (`SPECS_DEPUTY_ROUTES`, signed-in people only) are in the
  [README of platform-api](../../apps/platform-api/README.md). Audit: `member.deputy_set`, `member.deputy_changed`,
  `member.deputy_ended`. Notifications: `specs.deputy.changed`, and
  `specs.phase.done_for_you` and `specs.change_request.done_for_you` to the person whom the deputy stood in for.
- **The kill switch** `specs.deputies` ([../runbooks/kill-switches.md](../runbooks/kill-switches.md)) closes the routes and
  makes every deputy count for nothing until it is on again; approvals that were given stay.
- **Tests**: `src/specs/deputies/__tests__/` (days in several time zones with a clock of its own, one vote, roles, chains,
  notices, releases), `packages/spec-model/src/__tests__/approval-steps.test.ts`, the web app's
  `src/specs/deputies/__tests__/` and `e2e/specs/specs-deputies.e2e.ts`.
