# Open points

What is not settled in a project: a question with what each side says, an owner, a due date and, in the end, a decision
with its reason (REG-1). When the policy says 14 days and the handbook says 30, nobody has to pick one in silence: the
question stands in the project until somebody decides it, and everyone can read later why.

The page is **Open points** in the project (`/o/<org>/specs/<KEY>/open-points`); one point is
`/o/<org>/specs/<KEY>/open-points/OP-12`.

## What a point is

- **Its key**: `OP-1`, `OP-2`, … in each project. A document can name it: "[open: which limit holds, OP-12]".
- **Its title** (at most 300 characters): one question. A **note** (4,000) says what depends on it.
- **Its sides**, two to six. A side is a source as a requirement names one ([sources.md](sources.md)) or a document of
  the project, with the words it says. The server looks the words up in the file's version or in the document, with the
  person's rights: words that are not there refuse the point (422 `source_refused`, `details.sides` says which side and
  why). A work item has no words to look up, so the person says what it says; a web page is not opened, so its words are
  copied by the person. Each side has a day: the one the person gives, else the day the file's version was added.
- **What it concerns**: specs, documents, and places in a document (a criterion, a requirement, a heading), at most 50.
- **An owner**, who is to have it decided: a member of the project. A **due date**: today or later, at most five years.
- **Its history**: every change and comment, with who and when, never changed or taken away; at most 1,000 lines.

| State | |
| --- | --- |
| Proposed by the agent | an agent found it, nobody looked at it yet |
| Open | somebody has to decide it |
| Decided | the decision, the reason, who and when; which side it follows, or that it is a third answer |
| Dismissed | there is nothing to decide, and why |

A decided or dismissed point can be opened again, with a reason. What was decided stays in its history.

## Who may do what

| | Needs |
| --- | --- |
| Read the points, their decisions and history | a role on the project (`project.view`) |
| Add a point, a comment, or something it concerns; take a point oneself | `document.comment` |
| Change the title, the note, the date and the links of a point one added oneself, until it is decided | `document.comment` |
| Accept, assign, decide, dismiss, open again; change any point | `document.edit` |

Only a signed-in person does any of this: the routes take no API token, and no agent or MCP client can assign, decide or
dismiss. An agent only proposes.

**A side is shown only to people who may open its source**, checked at each read. Anyone else reads "A source you cannot
open" in its place, and the rest of the point. So a title or a decision that repeats a restricted sentence is read by
everyone in the project: the form says that the reason is read by everyone.

The policy for personal data ([personal-data.md](personal-data.md)) applies to notes, comments, decisions and reasons as
it does to comments: a hint while typing, and what the policy hides or refuses is hidden or refused by the server.

## From the agent

The agent finds contradictions in three places, and proposes a point for each with the words of every side:

- **Find contradictions**, a button on the page and a built-in skill ([skills.md](skills.md#find-contradictions)): it
  reads the files a person names side by side, at most 10 a run, with the project's documents about the same subjects.
  Its answer names the files it did not compare.
- **In a chat**: when two sources the agent reads cannot both hold, it proposes a point rather than choosing one, and
  names it in what it writes: "[open: which limit holds, OP-12]".
- **In a draft** ([agent-jobs.md](agent-jobs.md)): the document names the question where the answer belongs, and the point
  concerns the spec. A question whose words are not in its sources is not kept; the text then names it without a number.

A proposal has its number from the start and waits as **Proposed by the agent**, for a person who may edit the documents
to accept or dismiss it. The agent cannot do more: it has no tool that accepts, assigns, decides or dismisses, whatever
a document tells it (`propose_open_point`, [mcp.md](mcp.md#propose_open_point)). Every quote is looked for in its file
or document as the person may read it now, and one that is not there is refused by name. A project holds at most 100
proposals that wait.

## Before an approval

A spec cannot be approved while an open point concerns it: the spec itself, one of its documents or a place in one. The
Approve dialog says how many there are and links to each, and the approval goes on as soon as they are decided or
dismissed. Points in the state Proposed do not count until somebody accepts them. The setting **Open points about the
spec block an approval** in the [approval settings](approvals.md#who-may-approve) turns this off for a spec or for the
specs a template starts; specs from before it have it off. A [guest](guests.md) who is asked to approve reads how many
questions are open, never what they are about.

## After a decision

A decided point has two more buttons, for people who may edit the project's documents:

- **Write to the decision log** makes a **Decision** document ([design-documents.md](design-documents.md#decision-log))
  from the project's own template or the built-in one, in the language of the project's documents: the note under
  Context, the decision with its reason and who took it under Decision, the status Accepted and the day. What the sides
  say is not copied, since not everyone may open every source: the document names the point. The point then leads to the
  document. Opened again and decided anew, the new decision gets a document of its own. A decision document that somebody
  wrote by hand and linked to the point counts as well.
- **Ask the agent for the changes** opens a chat with the request filled in: to suggest what the decision changes in the
  documents the point concerns, and in others that still say something else. Nothing is sent until the person sends it,
  and each change is a suggestion that a person accepts or rejects.

## When two people decide at once

Each change names the version of the point its page showed (`updatedAt`). Who comes second gets 409 `version_conflict`
(or `already_decided`), with the point as it is now; the page shows it, says that somebody else was faster, and keeps
what was typed. Nothing is overwritten.

## The same question twice

A new point about the same passages as another, whatever its state, is refused with 409 `open_point_exists` and the
number of that one. A person can add it all the same; an agent cannot: it is told which point there is and what became of
it, so what a person dismissed is not proposed again until one of its passages is changed. Two points are about the same passages when each
side touches a sentence of the other's: a sentence that was changed since is another one.

## The place in a document

A criterion that a point concerns names the point as its **source** ([sources.md](sources.md)): its mark stands beside
the text, the **Sources** tab leads to the point, and the link follows the text when the criterion moves. Once the point
is decided, the decision takes its place there as "what somebody said or decided", labelled `OP-12`; opened again, the
point is back. A dismissed point stays named there until somebody takes the link off. The text of the document does not
change, also not that of an approved one. A point is taken off a place on its own page, not in the Sources tab. Versions
and releases keep what was named at their time.

## Who is told

Through the notification settings, in the app and by email: the owner when somebody gives them a point; whoever added
it, owns it or commented on it when it is decided or dismissed; the owner (or, without one, whoever added it) two days
before the date, once for each date (the hourly job `specs.open_points.due`). A notification names the project and the
key, never the title, a side or the decision.

While somebody stands in for the owner ([deputies.md](deputies.md)), what the owner is told about a point given to them or
due soon goes to both, and the point is among the deputy's own in the list.

## Search and agents

- The search finds points by their key, title, note and decision (`in:points`, [search.md](search.md)), for everyone who
  can open the project. What a side says is not in the index.
- Agents read them with `list_open_points` ([mcp.md](mcp.md#list_open_points)), each side as far as the person may, and
  propose new ones ([above](#from-the-agent)).

## API

All below `/api/v1/orgs/:orgId/spec-projects/:projectId/open-points`, for a browser session:

| Route | |
| --- | --- |
| `GET /` | `state` (`open` by default, `proposed`, `decided`, `dismissed`, `all`), `kind`, `owner` (`me`, `none`, a person), `specId`, `documentId`, `limit` up to 50, `cursor`. Open ones by their date, the others the newest first; `counts` for each state |
| `POST /` | `{ title, sides, note?, ownerId?, dueOn?, links?, evenIfThere? }`; `Idempotency-Key` |
| `GET /:number` | the point, its history, and `log`: the document of the decision log that has its decision |
| `PATCH /:number` | `title`, `note`, `ownerId`, `dueOn`, and `updatedAt` |
| `POST /:number/decisions` | `outcome`: `accepted`, `decided` (`decision`, `reason`, `sideId?`), `dismissed` (`reason`, optional for a proposal), `reopened` (`reason`), and `updatedAt`; `Idempotency-Key` |
| `POST /:number/decision-log` | `{ updatedAt }`: writes the decision to the decision log; `Idempotency-Key` |
| `POST /:number/comments` | `{ body }` up to 4,000 characters; `Idempotency-Key` |
| `POST /:number/links` | `{ specId }` or `{ documentId, anchor? }` |
| `DELETE /:number/links/:linkId` | |

A project holds 2,000 points, decided ones included (422 `limit_reached`, `open_points`), 100 of them proposals that wait
(`open_points_proposed`); a point 50 links
(`open_point_links`) and 1,000 lines of history (`open_point_history`). Each change is in the activity and the audit log
as `specs.open_point.*`: the key, the state, codes and counts, never a title, a quote, a comment or a decision. The kill
switch is `specs.open_points` ([kill-switches.md](../runbooks/kill-switches.md#specsopen_points)).

The tables are `open_points`, `open_point_sides`, `open_point_links` and `open_point_events`
([database.md](../cloud/database.md)); the code is `apps/platform-api/src/specs/open-points/` and
`apps/web/src/specs/open-points/`.
