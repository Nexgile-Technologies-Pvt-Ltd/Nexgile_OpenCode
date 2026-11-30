# Editing specs together

How several people edit one spec document at the same time (SPC-02), for support and for the web app's help link.
The editor itself is SPC-03's; the service behind it is the "Collaboration" section of
[`apps/platform-api/README.md`](../../apps/platform-api/README.md#collaboration), and the browser side is
`createCollabProvider` of [`packages/spec-editor`](../../packages/spec-editor/README.md#connecting-live-co-editing).

## What people see

- Everyone who has a document open sees each other's edits as they type, usually within a fraction of a second,
  and each other's cursors with their names.
- People who may edit the document (project role Editor or above: [roles](roles.md)) can type; Commenters and
  Viewers see the live document read-only. An approved document is read-only for everyone.
- A role change applies to an open document within a few seconds: a demoted person's editor turns read-only, and a
  person who lost access to the project is disconnected.
- When operators turn co-editing off (the kill switch `specs.coediting`, [runbook](../runbooks/kill-switches.md#specscoediting)),
  every document turns read-only within 30 seconds and the editor says "This feature is turned off for now."; once
  it is back on, people can type again without reloading. Suggestions and comments keep working meanwhile.
- Edits are saved on the server within a moment. The Markdown copy of the document (what export, agents and
  `GET …/documents/:id/markdown` read) follows within 2 to 10 seconds.

## Working offline

When the connection drops, people keep typing: the edits stay in the browser and go out when it is back, merged
with what others typed meanwhile, without losing either side. The editor says "Not saved yet" until then. The
browser tries again after 1 second, then waits longer each time, up to 30 seconds.

Edits that waited offline for more than 14 days are not sent on their own: the editor asks whether to send them or
to discard them.

If the document turns read-only while someone has edits that were never saved (it was approved, their role was
lowered, or co-editing was turned off), the editor keeps what they had typed as text they can copy, and shows the saved document.

## What stays on the device

To keep offline edits through a closed tab or a crash, the browser keeps a copy of each document a person opens in
the browser's storage (IndexedDB, one database per person and document, named `nexgile-spec-<userId>-<documentId>`).
That copy holds the document's text, including edits not saved yet, on the person's device. It is deleted:

- when the person signs out (`clearOfflineCopies`);
- when they lose access to the document, or it is deleted;
- when they discard old offline edits at the 14-day prompt;
- when they clear the site's data in the browser.

People who use a shared or public computer should sign out when they are done. The privacy policy (OPS-14) covers
this copy.

## What the server keeps about editing

Besides the document itself (its updates, snapshots and versions, deleted with the document):

| Data | Where | Kept |
|---|---|---|
| Which person made each change | `spec_document_updates.actor_user_id`, `spec_doc_clients.user_id` | With the document |
| A one-time ticket to open the connection, bound to the person and session | `spec_collab_tickets` (`user_id`, `session_id`, the ticket's hash) | 1 day |
| Who is looking at the document and where their cursor is | In memory only, while they are connected | Never stored |

These rows belong in OPS-07's data inventory (`docs/privacy/data-inventory.md`) when it is written. Logs carry ids
only, never document text or tickets.

## Limits

A document holds at most 512 KB of Markdown; past that, edits that add text are refused until something is deleted.
Each server takes at most 100 connections to one document and 20 connections of one person; past that the
editor tries again later.
