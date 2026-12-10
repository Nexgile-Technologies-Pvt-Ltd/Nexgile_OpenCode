# Approvals in Specs

This page is for Nexgile Specs. It says how a spec's phases are approved, who may approve them, and what happens when an
approved phase has to change.

**Screens on this page:** the workflow bar above a spec's documents, the **Approve** dialog, the **Approvals** tab beside
a document, and **Approval settings**.

## Phases

A spec moves through phases, one document each. One phase at a time is current: the first one not approved yet.

| Flow | Phases, in order |
|---|---|
| Requirements-First | Requirements, Design, Tasks |
| Design-First | Design, Requirements, Tasks |
| Bugfix | Bugfix, Design, Tasks |
| Quick Spec | none: the bar says "Quick spec: no approval steps", and its documents never lock |

The workflow bar shows each phase as "Waits for the phase before", "Waiting for approval" ("1 of 2 approvals" when it
needs more than one), "In review: asked" and the people asked, or "Approved by" whom and when. Its buttons are what you
may do now. The **Approvals** tab beside the document shows the spec's policy and every approval, withdrawal and
reopen.

A document whose phase has not started yet cannot be written by the agent until the earlier phase is approved; people
can still edit it.

## Approving

1. Open the current phase's document and select **Approve**.
2. The dialog shows the revision you approve (read again as it opens, so what you just typed is in it), how many
   approvals the phase has and needs, and its pending suggestions and open comments.
3. Add a note if you like (everyone who can read the spec sees it) and select **Approve revision**. When the phase has
   the approvals it needs, it is approved: its document becomes read-only for everyone within 2 seconds (Editors can
   still suggest), and the next phase becomes current. Until then the dialog says "Your approval is counted" and the
   document stays editable.

- Your approval is of the exact text you looked at. If someone changed the document since, it is refused ("The document
  changed since you looked at it") and the page shows the newer text to approve.
- By default, pending suggestions block an approval: accept or reject them first. Open comments do not block unless the
  policy says so.
- **Withdraw my approval** takes it back while the phase still waits for more.
- Approving the tasks phase turns each task into a work item ([Work items](./specs-work-items.md)).
- An approval makes a version of the document ([Editing specs](./specs-editing.md#versions)).

## Asking for review

Editors and above can select **Request review** and choose who to ask among the people who may approve. They are told
in their inbox, and by email if they get emails. You can ask again after 10 minutes; the request ends when the phase
is approved or reopened.

## Reopening

**Reopen** an approved phase to change its document again. The dialog asks for a **Reason**, shown in the spec's
approval history. Reopening also reopens every later phase that was approved: their approvals are withdrawn and their
documents become editable again. The people who approved are told.

On an approved document the **Suggestions** tab offers **Reopen and accept** and **Reopen and reject**, if you may
reopen the phase.

## Who may approve

Each spec has an approval policy. The project's Owners and Admins change it with **Approval settings**.

| Setting | Default | What it does |
|---|---|---|
| Roles who may approve | Owner, Admin | Everyone with one of these project roles may approve; Editor can be added. |
| People who may approve | nobody | These people may approve too, if they are at least Editors. |
| Approvals each phase needs | 1 | 1 to 5, and never more than the people who may approve. |
| Open comment threads block an approval | off | A phase with open comment threads cannot be approved. |
| Pending suggestions block an approval | on | A phase with pending suggestions cannot be approved. |

- Someone who leaves the project or the organisation, loses the role or is taken out of the policy loses their open
  approvals; the history says "they may no longer approve it". Approvals of phases already approved stay.
- Lowering **Approvals each phase needs** approves nothing by itself: an approver selects **Finish approval**.
- The spec agent and automations never approve. A coding agent or a program approves only with the `specs:approve`
  scope, for a person who may approve, and the approval shows where it came from.

## History

Approvals are never deleted. The **Approvals** tab keeps every approval, withdrawal and reopen with who did it and when,
and the reasons given for reopening. The organisation's audit log records them without the reasons.

## When something goes wrong

| You see | What to do |
|---|---|
| **Approve** is missing | Your role may not approve this spec. Ask a project Owner or Admin, or select **Request review**. |
| "The document changed since you looked at it" | Read the newer text the page shows, then approve again. |
| "This document has pending suggestions" | Accept or reject them in the **Suggestions** tab, then approve. |
| "This document has open comments" | This spec's policy blocks on open comments: resolve them first. |
| "This phase is not the spec's current step" | Approve the earlier phases first. |
| "Nobody can approve this phase yet" | A project Owner or Admin opens **Approval settings** and adds roles or people. |
| "Fewer people can approve than the number of approvals required" | Add people who may approve, or lower **Approvals each phase needs**. |
| "Changes are suggestions until someone reopens it" | The document is approved. Suggest the change, or ask someone who may reopen the phase. |

If it keeps happening, use **Help > Report a problem** ([Get help](./cloud-help.md)).
