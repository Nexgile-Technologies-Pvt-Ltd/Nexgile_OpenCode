# When somebody leaves: passing on what they look after

"Kim left on Friday. Three specs, eleven comments and two automations belong to nobody." **Pass on** (SGN-9) lists what a
person looks after, in groups with counts, and gives it to one person or to several in one step, before or after they leave.

This page is for the owners and admins of an organisation, for the Owners and Admins of a project, and for developers.

## Passing things on

| Where | Who | What it covers |
| --- | --- | --- |
| **Settings > Members**, **Pass on** in a person's row | owners and admins of the organisation | every project, and what belongs to no project |
| **Settings > Members**, **Remove** | owners and admins of the organisation | the same list, before the person is removed |
| A project's **Settings > Members**, **Pass on** | the project's Owners and Admins | that project alone |
| The project's home page, **Nobody looks after these** | the same; everybody with a role there sees names and counts | what waits for somebody in that project |

What an owner of the organisation looks after, only another owner passes on there, as only an owner can remove them.

The dialog has one choice for everything and one for each group: **a person**, **Nobody, show it on the home page**, or
leaving it as it is. Open a group to read its first 20 things. One press passes on up to 1,000 things of each group; when
there are more, the result says so and **Pass on the rest** goes on.

The new person must be able to look after a thing: write work items as an Editor, approve what the approval rules allow
them to approve, have a role on the project at all. What they cannot take stays where it was, and the result names it with
the reason, so that the rest can go to somebody else. A work item whose person Jira sets ([jira.md](jira.md)) stays too: it
changes hands in its ticket.

Each new person gets one notice with the number of things. The project's activity and the audit log have one entry for the
whole step, with counts and never with titles.

## What is listed

| Group | What counts as looking after it |
| --- | --- |
| Projects | being the only Owner of the project (a project that has another Owner needs nobody new) |
| Specs, features, design pages | the author with the most changes in the last year |
| Work items | the assignee, while the item is open |
| Open points, assumptions | the person responsible, while it is open |
| Approval steps | a person named in the approval rules of a project or a spec |
| Reviews | the person asked, while the review is open |
| Demands, terms, feedback themes, bugs, test cases, test runs, tests to run | the person named on it, while something is to do |
| Urgent fixes | who owes the spec |
| Parity checks | who checks the element |
| Steps of a switch-over | who does the step, until the switch-over is done ([switch-over.md](switch-over.md)) |
| Knowledge files | who keeps the file, so that questions about it go to them ([knowledge.md](knowledge.md#who-keeps-a-file)). Whom a person puts there counts before what the source says. Only the files that you may open are listed, and they go only to somebody who may open them too; any other file has no owner then, and the people who may open it see that |
| Points of closing an old system | who looks after the point, until it has a proof ([close-old-system.md](close-old-system.md)) |
| Features of products that become one | who looks after the choice for it, until it is carried out ([merge-products.md](merge-products.md)) |
| Rules to check | who was asked whether a rule is right, while it waits for their answer ([rule-checks.md](rule-checks.md)) |
| Differences between code and documents | who looks after one, until somebody has decided it ([drift-checks.md](drift-checks.md#differences)) |
| Contacts for security findings and for requests from other projects | the person the project names |
| Shared views | who made it (a private view stays private and goes with its person) |
| Automations | the person it runs as |
| Approval templates, company standards and their rules | the person they name. A template goes to nobody who may only view in the organisation: their step could never be done |
| Sets of settled cases in Studio | who says who was right ([test-sets.md](../agents/test-sets.md)). They go to an owner or admin of the organisation. Those of a project in the bin are not listed |
| Connections: document systems, Jira, AI providers, Git | who set it up |
| Workspaces | the owner |

**Private chats are never listed, never counted and never passed on.** Nobody else may read them, so nobody is told that
there are any. What a person wrote, such as comments and approvals, stays theirs: it is a record, not a task.

## Automations and connections

An automation runs with the rights of a person, and a connection reads with the rights somebody gave it. So these are never
handed over silently:

- **An automation** is paused at once and asks its new person. It runs again when they press **Take over** on its page
  ([automations.md](automations.md)). An owner or admin who takes it themselves has said yes with that.
- **A connection** goes on working, and its new person finds the question on **Settings > Members**: **Yes, look after it**
  or **No**, with its name and what it leads to, such as Jira Cloud. Whoever asked is told of a no. Only owners and admins
  of the organisation can look after one.

## When somebody leaves

- **Removed by an owner or admin**: **Remove** shows the list first. What is not decided there goes to the Owners and Admins
  of each project to decide, as below.
- **Leaving by oneself**, and **being removed by the system** (an account that is deleted; a directory or single sign-on that
  takes somebody out uses the same step): the things wait on the home page of their project, and its Owners and Admins get
  a notice with a count. What belongs to no project waits on **Settings > Members**, and the owners and admins of the
  organisation are told.

What waits stays on the list until somebody takes it. That can also happen in the usual way, for example by assigning the
work item: it then leaves the list by itself, as does what is done, closed or deleted meanwhile. A workspace of somebody
who left can be given to a member until it is deleted.

If the list cannot be read, **Remove** still works: taking somebody's access away never waits for it.

## For developers

- Code: `apps/platform-api/src/handover/` (kinds, store, service, routes), schemas in
  `packages/platform-client/src/schemas/handover.ts`, web in `apps/web/src/specs/handover/`. Table: `handover_things`
  (migration `0228_handover.sql`), one row for a thing somebody left, was given to nobody, or that waits for a yes.
- **A new kind of thing**: add it to `HANDOVER_KINDS`, write its functions in `src/handover/kinds/` (`columnKind` does it for
  a table with a person's column), name the column under `covers`, and add its words to `KIND_KEYS` in the web app.
- **A new column that names a person** fails `src/handover/__tests__/columns.integration.ts` until a kind covers it or
  `person-columns.ts` says why it needs none (a record of who did something, a person's own data).
- **Leaving** runs through `registerOnMemberRemoved` (`modules/orgs/hooks.ts`) in the transaction that ends the membership,
  before any other module's hook, so that nothing is unassigned before it was written down. The notice is the job
  `handover.left` after the commit.
- Kill switch: `specs.handover` ([runbook](../runbooks/kill-switches.md#specshandover)). While it is off, nothing is written
  down when somebody leaves, and **Remove** works as before.
