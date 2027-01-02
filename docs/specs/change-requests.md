# Change requests

When a frozen version has to change, a request says what is asked for, what it touches and what it costs, and people
decide before anything is reopened (SCP-3). Later everyone can read who asked, who agreed and why.

The project's page is **Change requests** (`/o/<org>/specs/<KEY>/changes`, under **All tools**); one request is
`/o/<org>/specs/<KEY>/changes/CR-12`.

## What a request says

- **Its key**: `CR-1`, `CR-2`, … in each project.
- **A title** (200 characters), **who asks for it** (a person, a department or a customer) and **why** (4,000).
- **What it changes**: requirements and criteria, found by their words; a document as a whole; something new in a document,
  in a few words; and suggestions that wait on a document. At most 100 places and 200 suggestions.
- **What should change**, in words, for the people who decide. Suggestions say it too, so with them it may stay empty.
- **Effort** in person days, and the **date**: it stays, or a new one that is not over yet. A **cost** with its currency and a **risk** if you like.
- **The frozen version** it is measured against: the newest one, or one you choose.

A draft needs only a title; the page names what is still missing before it can be sent. Somebody who may not
change a draft reads it in words, with its effect, and gets no form.

| State | |
| --- | --- |
| Draft | being written; anyone who may edit the project's documents can change it |
| Waiting for a decision | sent: its words, what it touches and who decides are kept as they are |
| Accepted, Refused, Postponed | decided, with the reason of everyone who said something |
| Done | accepted, and the change is made |

A sent request can be **taken back** to change it, which drops the answers it already had. A decided one never changes, nor
does its effect or its decision: the server refuses it, and the database does too. To ask again, **Copy as a new request**.

## The effect

"Touches 3 requirements, 2 specs, 5 work items, 1 contract clause." The page works it out from what the request names and
shows it before the request is sent:

- **Requirements**, each changed, new or dropped, with the criteria that change and their words. For suggestions the text with them accepted is
  compared with the text as it is. One that changed since the frozen version, or is not in it, says so, and each says
  [how important it is and what it takes](scope.md), when somebody said so.
- **Specs** of those documents, with the approved phases that have to be opened again: the document's own and every later
  one. Specs that are linked to a touched [feature](features.md) are named too, and nothing of them is reopened.
- **Work items**, **tests**, and **demands and clauses** ([demands.md](demands.md)) linked to a touched requirement or criterion.
  Those of a [list for named people](demands.md#lists-for-named-people) are counted for everybody and shown to these people only.

A document as a whole, a design, a task list and an API contract touch everything of their spec, since nothing says which
part. Up to 300 entries of each kind are listed; the numbers count all of them.

The effect is stored when the request is sent. If the project changed since, the page says that the effect would be another
one now and shows both. Code that would change is not part of it yet: an impact report on the code comes with IMP-1.

## Who decides

By default one Owner or Admin of the project, also for a request they wrote themselves. **Settings** (Owners and Admins of
the project) can name an [approval template](approvals.md#templates) of the organisation instead; its [steps](approvals.md#steps)
then hold for requests, with the rule for its Requirements phase. The rule is kept with the request when it is sent, so a
template that changes later changes nothing for requests already on their way.

Whoever sends the request can also ask **one person from outside**: a [guest](guests.md) who is an Approver of a document of
the project. That person alone decides. They see the request's words, its cost and its effect. The documents they were given
stand there by name, with what changes in them: your words on how, and the suggestions the request takes over. Of the others
they see only how many there are. So a request whose suggestions all stand on documents they were not given needs **What
should change** in words before it can be sent to them.

A decision needs a reason. **Accept** counts until every step has its approvals; **Refuse** and **Postpone** by anyone whose
turn it is end it at once. The people whose turn it is are told, and so are the writer and the sender once it is decided
(notifications **Change request to decide** and **Change request decided**). Whom a deputy decided for is told that too.

A decision is about the request as it was when you opened the dialog. When it was taken back, changed and sent again while you
wrote your reason, nothing is decided yet: the dialog shows what is different now and what it was before, your words stay, and the next press decides the
request as it stands there. The same holds for the person from outside, and for **Send for decision** when a colleague changes the draft
meanwhile. Somebody else's decision in between changes nothing about yours.

A [deputy](deputies.md) decides for somebody who is away, in the steps in which that person may: they are told too, the page
says for whom they decide and until when, and the decision names both ("Dana for Kim"). It is one vote: the person has none
left in that step. One person from outside who decides has no deputy.

When somebody who is named for the decision **leaves**, the request keeps waiting for them until **Pass on** gives it to
somebody else, who then decides in it ([handover.md](handover.md)). What others decided stays, and nobody sends it again. It
goes only to somebody with whom the request can still be decided: not to a person whose word it has already, or needs in
another step. As long as the people who are left are too few, the request says so, with what to do (`stuck` of the answer);
also when the access of the person from outside is over. It can always be taken back and sent again.

Only a person who is signed in decides: no API token, no MCP client, no agent and no automation.
Agents read the requests of a project with `list_change_requests` ([mcp.md](mcp.md#list_change_requests)): tell the agent "Put
CR-12 into this document" once the request is accepted and the phase is open again, and it writes what the request asks for as
suggestions.

## Reopening after a frozen version

With **Reopening a phase of a frozen version needs an accepted request** on (it is off by default), an approved phase of a
spec that a frozen [release or baseline](releases.md) holds is reopened only for an accepted request that names it. The
dialog offers those requests. Without one it names the frozen version, shows a request that already waits for a decision,
and leads to the form with the phase filled in. The same holds for accepting a suggestion on an approved document: the
request has to name the suggestion.

- **Urgent fixes are never stopped** ([urgent-fixes.md](urgent-fixes.md)): an open one can be named instead of a request, and
  the suggestions its draft made are accepted without one. The page lists them beside the requests, with the numbers of each
  quarter, so that everyone sees how much went past the process.
- A spec that came after the frozen version, and one that no frozen version holds, is reopened with a reason as before.
- A request opens the phases from the earliest document it touches on, and nobody gets a right by it: reopening still needs a
  person who may.
- The history of the spec's approvals and its activity say for which request a phase was opened.
- An accepted request is **done** when every spec it had to reopen was reopened for it and those phases are approved again.
  For a change made another way an Owner or Admin of the project presses **Mark as done**
  in the menu of the page (**⋯**), where **Take back** and **Copy as a new request** are too.

## The list and the export

Filter by state; **Waiting for a decision** marks those that wait for you. From eight requests on, the list has a **search**: words in
any order, of the title, who asked, why and what, or a key (`CR-12`). When only requests in another state have the words, the page says
so, and **Show them** lists them. Below the list are the urgent fixes and the sums of each
quarter: requests, accepted ones, their effort and cost by currency, and urgent fixes. **Export as CSV**, in the menu of
the page (**⋯**) with the settings, writes everything as a CSV file, the oldest first, with times in UTC. Its columns
stand apart [in your spreadsheet](work-item-views.md#a-table-in-your-spreadsheet), and so do the decimals of effort and cost. A file holds 10,000 rows: all requests, and then the newest urgent fixes. When older ones have no place in it, its first row says how many they are. A state is offered as a filter when some of the requests have it, and not all.

## Who may do what

| | Viewer | Commenter | Editor | Admin, Owner |
| --- | --- | --- | --- | --- |
| Read requests, effects and decisions, export | yes | yes | yes | yes |
| Write, send, take back and copy; delete a draft | | | yes | yes |
| Decide | when the rule names them | when the rule names them | when the rule names them | yes by default |
| Settings; say that one is done | | | | yes |

Everyone who can read the project reads the whole effect, also titles of documents. Somebody of another organisation finds no
page.

## The API

Under `/api/v1/orgs/:orgId`; each route is described in the [REST API](../cloud/rest-api.md).

| Route | What |
| --- | --- |
| `GET`, `POST …/spec-projects/:projectId/change-requests` | The requests by state and by words (`q`), with the urgent fixes, the quarters and the settings; write one |
| `GET`, `PATCH`, `DELETE …/change-requests/:number` | One with its decisions and what you may do; change or delete a draft |
| `GET …/change-requests/:number/effect` | The effect as it would be now, and whether it differs from the stored one |
| `POST …/:number/send`, `…/take-back`, `…/decisions`, `…/done`, `…/copies` | The steps of a request |
| `GET …/change-requests.csv` | The export |
| `GET …/change-request-places` | Requirements and documents by their words |
| `PUT …/change-request-settings` | Whether reopening needs a request, and who decides |
| `GET …/specs/:specId/phases/:phase/change-requests` | What the phase can be reopened for |
| `GET …/guest/change-requests`, `GET …/:requestId`, `POST …/:requestId/decisions` | For the person from outside |

A change sends the `version` it saw (409 `version_conflict`). Other refusals: 422 `change_request_incomplete`
(`details.missing`), 409 `change_request_required` (reopening without one; `details.release`), 409 `conflict`
(`details.reason`: `not_draft`, `not_sent`, `already_decided`, `already_given`, `not_accepted`), 409 `step_not_open`
(a decision before its step; `details.waitingFor`), 422 `not_enough_approvers` and 422 `limit_reached` (2,000 requests a
project).

## Turning it off

The kill switch `specs.change_requests` hides the tab and stops every change; reopening a phase then asks for no request, and
what exists can still be read at its address ([kill-switches.md](../runbooks/kill-switches.md#specschange_requests)). The
[audit log](../cloud/audit-log.md) records each step with its key and numbers, never a title, a reason or a name.
