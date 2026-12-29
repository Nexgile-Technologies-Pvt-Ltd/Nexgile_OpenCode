# What fits before the date

Everything is "must", and in the last month half of it is left out without anybody having chosen which half. The **Scope**
board (SCP-11) is where a team decides that early: how important each requirement is, what it is worth, what it roughly
takes, who said so, and what fits into the days there are. This page is for people who use the app and for developers.

It is a rough plan, not a schedule: nobody's calendar is read, and an estimate stays an estimate.

## The board

**Scope** in a project (`/o/<organisation>/specs/<KEY>/scope`) shows the requirements of one spec, or of everything a
[planned release](releases.md) takes. **Show** chooses which; a planned release and a spec's page link to their board.

The requirements stand in five columns: **Not sorted yet**, **Must**, **Should**, **Could** and **Not now**. A card has the
requirement's ID and title, which lead to its place in the document, and what somebody said about it:

| Field | What it is |
|---|---|
| Importance | Must, should, could or not now |
| Value | 1 (little) to 5 (much) |
| Effort | S, M or L, or a number of days |
| Who said so | A person, a department or a workshop, in your words |
| Needs | The requirements that must be there for this one: any on the board |

- **Move a card** by dragging it with the pointer (with a finger: rest on it for half a second first, since a move at once scrolls), or with **Move to…** on it, which works with the keyboard alone.
- **Search** (from eight requirements on) shows the cards whose ID, title, spec or "who said so" has your words, in all five
  columns; each column says how many of its cards these are. The days and the line stay those of the whole board, and a card
  that you move stays in sight. The words stand in the address.
- **Change** on a card opens all its fields. Everything can be left open, and taken back.
- **Person days there are** and **Ready by** say what fits. A release has a date of its own, which is changed in Releases. They
  are behind **Days and date**, beside **Show**: the button says how many of the days are used and how many
  requirements fit, and opens the days, the date and the cut.
- A requirement **without an effort** stands apart at the end of its column and is counted nowhere: nobody knows what it
  takes, and that is not the same as nothing. The board says how many there are.
- When "must" takes more than 60 % of the days that are planned, the board says so: then nothing is left to cut. **Board
  settings** in the menu of the page (**⋯**) changes that share, and how many days S, M and L stand for (1, 3
  and 8), for the whole project.

**Several people at once.** A change names only what it changes, with what stood there when the person looked. Two people who
move different cards, or change different fields of one card, lose nothing; a change of somebody else shows on its own. Only
when two people change the same field of the same requirement does the second one get told, with the
other's words beside that field; their own changes stay in the form.

**When the text changes.** What was said stays with its requirement when the document is renumbered or its title is
corrected, as [sources](sources.md) do. When the requirement leaves the text it is gone from the board, and
comes back with it when somebody undoes that.

## What fits

As soon as somebody writes how many days there are, the board draws a line and says **What fits**:

1. Must comes before should, should before could. Within one of them, the most value for each day comes first (value
   divided by days), then the higher value, then the smaller effort.
2. What a requirement needs is taken just before it, however unimportant it is by itself, also when it is "not now".
3. The line stands before the first requirement that does not fit any more together with what it needs. Nothing less
   important is kept while something more important is left out.

Below the line, what would still fit into the days that are left is marked **Would still fit**. **Keep the … below the
line that would still fit** takes it too.

The line is a proposal. **Take this cut** writes it down: what does not fit becomes "not now", and what comes back because
another one needs it gets that one's importance. The list above the button says which these are. **Take the cut back** makes
everything the cuts moved as important as it was, except what somebody sorted by hand since. When the board changed between
looking and pressing, nothing is written and the board shows how it is now.

An example with 40 days, worked out by hand, is the first test of
[`scope.test.ts`](../../packages/spec-model/src/__tests__/scope.test.ts).

## What "not now" does

The requirement stays in its document, as it is. A mark after its heading says **Not now** (and **Must · M** for others); it
opens the board. Nobody plans work for it:

- **Create work items**, and the approval of the tasks, make no item of a task line that is only for requirements that are
  "not now", nor of a task that has only such lines under it. The document says how many lines were left out. An item that
  exists already stays; the card says how many are open. A new item for such a requirement is refused
  ([work items](work-items.md#items-and-tasksmd)).
- The [checks](checks.md#traceability) do not ask for a task that covers it, and count its criteria apart.
- `read_spec_document` tells an agent which requirements were left out for now, so that it plans nothing for them
  ([mcp.md](mcp.md)).

When a requirement comes back, the lines get their items with the next **Create work items**.

A requirement that is dropped because its [goal changed](goals.md#when-a-goal-changes-or-goes) becomes "not now" too, whether
or not somebody sorted it before.

A number that stands twice in a document counts as "not now" only when both requirements are: a task names it by its
number, which does not say which of them it means.

## Releases and change requests

- **Freezing** a release records what was decided about each of its requirements, with what a size stood for that day. The
  frozen release shows it under **Scope**, the download has it in `CONTENTS.md` and `release.json`, and comparing two releases
  says what was decided differently ([releases](releases.md)). A board of a frozen release cannot be opened: what it holds is
  decided, and an old link to the board leads to that view.
- A [change request](change-requests.md) shows what is decided about each requirement it touches, and keeps that with its
  effect. When the decision is another one before the request is decided, the effect is out of date and is worked out again.

## Who may do what

| Action | Project roles |
|---|---|
| Look at the board and the marks | Everyone with a role in the project |
| Move and change requirements, write the days and the date, take a cut and take it back | Owner, Admin, Editor |
| Change the settings of the board | Owner, Admin |

People a document is only shared with, and guests, see neither the board nor the marks. Agents cannot write any of it.

## Limits

A board holds at most 3,000 requirements, a requirement needs at most 50 others. An effort is more than 0 and at most 10,000
days, the days there are at most 100,000, both with two decimals. Who said so has at most 200 characters.

## The API

| Route | Right |
|---|---|
| `GET /api/v1/orgs/:orgId/spec-projects/:projectId/scope?specId=` or `?releaseId=` | `document.read` |
| `PATCH …/scope/requirements` | `document.edit`: one requirement |
| `PUT …/scope/plan` | `document.edit` |
| `POST …/scope/cut` | `document.edit`: `take` or `undo` |
| `PUT …/scope/settings` | `project.manage` |
| `GET /api/v1/orgs/:orgId/documents/:documentId/scope` | `document.read`: what was decided about the requirements of the document's spec |

- `PATCH …/requirements` takes `set` with the fields that change, `was` with what stood there, and `addNeeds` and
  `removeNeeds`. 409 `stale_revision` says that one of these fields is another one now (`details.reason` `changed`), or that
  the document has no such requirement (`requirement_gone`). 422 `scope_need_invalid`: a requirement cannot need itself, or
  one that needs it already, also over others.
- The answer of the board has the cut worked out (`cut`) and a `digest` of everything it was worked out from. `take` names
  that digest, so only the cut that the person saw is written down.
- Every change is in the project's activity and in the [audit log](../cloud/audit-log.md) (`specs.scope.…`), with the columns
  a requirement moved between and without its words, and sends the project event `scope.changed`.

The order and the line are one pure module, [`packages/spec-model/src/scope.ts`](../../packages/spec-model/src/scope.ts),
which the server and the web app share. The server part is
[`apps/platform-api/src/specs/scope/`](../../apps/platform-api/src/specs/scope/), the page
[`apps/web/src/specs/scope/`](../../apps/web/src/specs/scope/).

## Turning it off

The switch `specs.scope` ([runbook](../runbooks/kill-switches.md#specsscope)): while it is off, the board and the marks are not
offered, nothing on the board can be changed, and "not now" keeps nothing out of the work items and the checks. What was
decided is kept.
