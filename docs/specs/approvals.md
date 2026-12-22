# Approvals

How a spec's phases are approved, who may approve them, and what happens when an approved phase changes, for support
and for the web app's help link. The service and its API are the "Approvals" section of
[`apps/platform-api/README.md`](../../apps/platform-api/README.md#approvals) (SPC-07).

## Phases

A Requirements-First spec goes through Requirements, Design and Tasks; a Design-First spec through Design,
Requirements and Tasks; a Bugfix spec through Bugfix, Design and Tasks. One phase at a time is current: the first one
that is not approved yet. A Quick spec has no phases to approve and its documents never lock.

The workflow bar above a spec's documents shows each phase: Waiting, Waiting for approval ("1 of 2 approvals" when it
needs more than one), In review (with the people asked), or Approved by the people who approved it and the date. Its
buttons are what you may do now; Owners and Admins of the project also see **Approval settings**. The **Approvals**
tab beside the document shows the policy and the history.

A document that still holds its template says "Not written yet" and has no **Request review**: have the agent draft it,
or write it. To pass a phase you do not need, approve it as it is: **Approve** is there, as the second choice, and its
dialog says that nobody has written the document. A document with suggestions says how many there are to review; once
the last one is decided, the review bar above the document offers to approve it. When every phase is approved, the bar
leads to the spec's work items.

- **Approve** records your approval of the current phase's document as you see it. The dialog shows the revision you
  approve (read again as it opens, so text you just typed is part of it), how many approvals the phase has and needs,
  and its pending suggestions and open comments. When the phase has the approvals
  it needs, it is approved: its document becomes read-only for everyone (Editors can still suggest a change), and the
  next phase becomes current. Everyone who has the document open sees it turn read-only within 2 seconds.
- The approval holds the exact text you looked at: if someone changed the document since, the approval is refused
  ("The document changed after you looked at it") and the page shows the newer text to approve.
- By default, pending suggestions block an approval (decide them first); open comments do not, unless the spec's
  policy says so.
- **Withdraw** takes back your approval while the phase still waits for more.
- **Reopen** an approved phase (with a reason) to change it again. Reopening a phase also reopens every later phase
  that was approved; their approvals are withdrawn and their documents become editable. The people who had approved
  are told.
- Accepting or rejecting a suggestion on an approved document reopens its phase first, if you may reopen it. The
  Suggestions tab asks before it does, naming the file.

## Who may approve

Each spec has an approval policy, which its project's Owners and Admins can change:

| Setting | Default | What it does |
|---|---|---|
| Roles who may approve | Owner, Admin | Every person with one of these project roles may approve (Editor can be added). |
| People who may approve | none | These people may approve too, if they are at least Editors on the project. |
| Approvals needed | 1 | How many approvals a phase needs (1 to 5, and not more than the people who may approve). |
| Open comments block | off | A phase with open comment threads cannot be approved. |
| Pending suggestions block | on | A phase with pending suggestions cannot be approved. |

- An approver who leaves the project or the organisation, loses the role, or is taken out of the policy loses their
  open approvals (shown as "Approver removed"); approvals of phases that are already approved stay.
- Lowering the number of approvals needed approves nothing by itself: an approver chooses **Finish approval**.
- The spec agent and automations never approve. A program using an API token or an MCP client approves only with the
  scope `specs:approve`, for a person who may approve; the approval shows its source.

## Asking for review

Editors and above can ask people who may approve to review the current phase. They get a notification (and an email,
by their settings). A phase can be asked about once every 10 minutes; the request closes when the phase is approved or
reopened.

## History

Every approval, withdrawal and reopen is kept with who did it and when: approvals are never deleted. The spec's
activity and the organisation's audit log record them with ids only; the reasons people give for a reopen are shown
in the spec's approval history only.
