# When a goal changes

Halfway through a project a goal goes: clinics will not order by phone after all. Which of the 180 requirements were only there for
that? This page is about goals that have an ID, the requirements that serve them, and what happens when a goal changes or
goes (SCP-14). It is for people who use the app and for developers.

A project whose goals have no IDs sees nothing of this.

## Goals with an ID

A goal is a list item, a paragraph or a heading of a [product or steering document](product-documents.md) that begins with an ID:

```markdown
## Goals

- GOAL-1: Clinics can order by phone, without paper.
- GOAL-2: No parcel ends up at the wrong clinic.
```

Everything that belongs to the item, or to the section of the heading, is the goal's words. The number stays when the words
change: requirements name the goal by it. Numbers need no order and may have gaps. When an ID stands twice, "Problem and goals"
counts before "Product" and before every other document, and the page says that the other one needs a number of its own.
A line that is only a suggestion counts once somebody accepts it.

The agent writes the IDs for you: ask it to give each goal an ID, and accept what it suggests.

## The page Goals

**Goals** above the list on the page **Product** (`/o/<organisation>/specs/<KEY>/goals`) appears with the first ID. It has these
parts, and leaves out those with nothing in them:

| Part | What is in it |
|---|---|
| To decide | Requirements that served a goal which changed or is gone, under that goal |
| Proposed links | What the agent proposed, until a person accepts or declines it |
| Goals | Each goal, where it stands, the requirements that serve it, and how it changed |
| Without a goal | Requirements that serve none: either a goal is missing, or nobody needs them |
| To be changed | Requirements that stay, but need another text for the goal as it is now |
| Dropped | Requirements that were dropped because their goal changed |
| Work to cancel | Open work items that are only for dropped requirements |

## Which requirement serves which goal

A requirement serves none, one, or up to 10 goals. The link stands beside the document, never in it: the text of a requirement
stays as it is, also one that is approved.

- **For all of them at once:** **Let the agent link them** asks the [agent](skills.md#link-requirements-to-goals) to go through
  every requirement without a goal. It proposes, with one sentence for each. A link counts when a person accepts it, one by one
  or all together. What was declined is not proposed again.
- **By hand, on the page Goals:** tick requirements under **Without a goal** and choose their goal.
- **By hand, in a requirements document:** **Goals** in its menu, under **Add to the text**, has a tick for each goal of the requirement at the cursor. Go
  through several requirements before you save.

In the document, a mark after the heading of a requirement names its goals. A press on it shows their words.

The link follows its requirement when the document is renumbered or a title is corrected, as [sources](sources.md) do.
When the requirement leaves the text it is listed nowhere, and comes back with its links when somebody undoes that.

## When a goal changes or goes

As soon as the document is stored, every requirement that served the goal as it was stands under **To decide**, and the document
says how many there are. Capitals, spaces and formatting are no change. When the goal gets its old words back, nothing is left
to decide about it. For each requirement, or for all of them or the ticked ones with one press:

- **Keep…** asks which goal it serves now: the changed goal as it reads now, or another one. There is no keeping without a goal.
- **To be changed** remembers that its text must follow. The list says when that happened; then keep it.
- **Drop** makes it "not now" on the [Scope board](scope.md#what-not-now-does): nobody plans, tests or builds it any more. Its
  text stays in the document. It is dropped as a whole: when it served a second goal that changed, nobody is asked about that
  any more. The list says which goals it still serves, before you drop it.

**Take back** stands beside what you just did, and **Decide again** at every requirement that was dropped or is to be changed. A
dropped one gets the importance back that it had. When somebody sorts it in again on the Scope board, it is asked about again.

**Open work.** Each requirement says which open work items it has, before you decide. Those that are only for dropped requirements
are listed under **Work to cancel**. Nothing is cancelled until somebody says so there, for one or for all of them. A work item
that another requirement needs too is not listed, and one with open sub-tasks stays until those are done or cancelled.

**What changed, when and why.** Each goal keeps its changes: the words before and after, who wrote it, when, and the reason that
somebody adds. What one person writes within an hour is one change, so a corrected typing error leaves no trace; a decision or a
reason ends that hour.

**Several people at once.** A decision is only about what stood on your page: what somebody else decided first is left alone, and
the page says how many that were. When the words of a goal change while you choose it, you read the new ones first.

## Who may do what

| Action | Project roles |
|---|---|
| Read the goals, what serves them, and the marks | Everyone with a role in the project |
| Link, accept, decline, keep, drop, give a reason | Owner, Admin, Editor |
| Cancel or keep the open work | Owner, Admin, Editor |

People a document is only shared with, guests, and people with a role on a [part](areas.md) of the project see no goals. What they
write still moves the links along. The agent proposes links and decides nothing. It reads beside a document which requirements
serve its goals, and which goals its requirements serve, as every coding agent does (`goals`,
[mcp.md](mcp.md#read_spec_document)): ask it what a requirement is for, or what a goal still has.

## Limits

A project has at most 200 goals with an ID (those with the lowest numbers count), each with up to 2,000 characters. A list and a
decision hold at most 500 requirements; the rest of a longer list comes up as the first ones are decided. The open work has 200
items at a time. A reason has at most 1,000 characters.

## The API

| Route | Right |
|---|---|
| `GET /api/v1/orgs/:orgId/spec-projects/:projectId/goals` | `document.read`: the goals, their changes and how many requirements serve each |
| `GET …/goals/requirements?view=&goalId=&specId=` | `document.read`: `serves`, `open`, `proposed`, `without`, `change` or `dropped` |
| `POST …/goals/requirements` | `document.edit`: `link`, `unlink`, `accept`, `decline`, `keep`, `change`, `drop`, `reopen`, for one or many |
| `PUT …/goals/changes/:changeId/reason` | `document.edit` |
| `GET …/goals/work`, `POST …/goals/work` | `document.read`; `workItem.write`: `cancel` or `keep` |
| `GET /api/v1/orgs/:orgId/documents/:documentId/goals` | `document.read`: the goals beside a document |

- A decision names the links and the state they had (`from`). What is not in that state any more is counted as `skipped`.
- `link` and `keep` name a goal with the words that were read. 409 `stale_revision`: it has other words (`details.reason`
  `goal_changed`), or is in no document any more (`goal_gone`). A reason names the one it replaces (`was`); 409 with `changed`.
- Every change is in the project's activity and in the [audit log](../cloud/audit-log.md) (`specs.goals.…`) with ids and numbers,
  never with the words of a goal, a requirement or a reason, and sends the project event `goals.changed`.

How a goal is read from a text is one pure module, [`packages/spec-model/src/goals.ts`](../../packages/spec-model/src/goals.ts).
The server part is [`apps/platform-api/src/specs/goals/`](../../apps/platform-api/src/specs/goals/), the page
[`apps/web/src/specs/goals/`](../../apps/web/src/specs/goals/), the agent's tool
[`propose_goal_links`](mcp.md#propose_goal_links).

## Turning it off

The switch `specs.goals` ([runbook](../runbooks/kill-switches.md#specsgoals)): while it is off, the page is not offered, its
address only shows what was decided, and nothing can be changed. The goals are still read from the documents, so nothing is
missing when it is on again.
