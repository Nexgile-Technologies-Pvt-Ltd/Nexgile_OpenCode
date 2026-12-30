---
owner: OPS-07
last_reviewed: 2026-12-02
alerts: [PrivacyDeletionOverdue, PrivacyDeletionStepFailing, PrivacyExportsFailing]
---
# Privacy requests

Status: Draft (OPS-07, #383). This page covers the alerts of the deletion and export jobs (`PrivacyDeletionOverdue`,
`PrivacyDeletionStepFailing`, `PrivacyExportsFailing`, infra/observability/alerts/privacy.yaml) and how support handles
a privacy request that arrives by email: deleting an account, "what do you hold about me", an external submitter's
feedback, what somebody who left kept for themselves, and content inside an organisation.

What we hold, why and for how long is in [data-inventory.md](../privacy/data-inventory.md). We promise that data a
person or an organisation asks us to delete is gone from every live store within 30 days of the request, and from the
backups 35 days after that (OPS-06).

| Request | Who makes it | What happens at once | What the `privacy.deletion` job does, after the grace period |
|---|---|---|---|
| Delete an account | the person (`DELETE /api/v1/me`, the account's privacy tab), or support (`bun run admin delete --user <email>`) | Refused (409 `sole_owner`) while they are the only owner of an organisation with other members. Otherwise the organisations where they are the only member are deleted with them, every session ends, they cannot sign in again, and an email to the account's address says so and until when it can be brought back. What they looked after in other organisations waits for somebody at once, and its Owners and Admins are told ([handover.md](../specs/handover.md#when-somebody-deletes-their-account)) | After 7 days: their objects, sessions, tokens, memberships, workspaces (a project agent workspace moves to another owner of its organisation) and account; a spec project they alone owned passes to an owner of its organisation; their id is cleared from what they wrote inside organisations, which stays and shows "Deleted user" |
| Delete an organisation | an owner (`DELETE /api/v1/orgs/:orgId`, with the slug typed) | Access stops; runners stop within 60 s; API tokens are revoked, Git connections detached, the subscription cancelled (PLT-04's hooks); every owner gets the `org.deletion_scheduled` email with the date | After 7 days: runners, volumes and snapshots; objects; runner credentials; the GitHub App installation (uninstalled on GitHub); data keys (which makes every encrypted secret unreadable); every row, the audit log too |
| Restore an organisation | an owner (`POST /api/v1/orgs/:orgId/restore`, the link in the email) | Before the 7 days end: the request is cancelled and the organisation and its workspaces come back with their data. API tokens, Git connections, single sign-on (domains, providers and enforcement) and the subscription do not: an owner sets them up again | nothing (after the 7 days, or once the job has started: 410 `gone`; once the job is done the organisation no longer exists: 404) |
| Restore an account | support (`bun run admin restore --user <email>`); a deleted person cannot sign in to do it | Before the 7 days end: the request is cancelled and they can sign in again, with their memberships, and what they looked after is theirs again where nobody took it. Their sessions and API tokens stay ended; an organisation deleted with the account is restored by them, with the link in its email | nothing (once the job has started, or when a newer account uses the address: refused, exit 1) |
| Delete a workspace | its owner (`DELETE …/workspaces/:id`), or the 90-day rule (warned at 60 and 83 days) | Its runner is deleted; its volume is kept for PLT-07's volume retention (none for the 90-day rule) | Then: volume, snapshots, objects, secrets and rows |

Every request is one `deletion_requests` row. Once done it is a tombstone (ids, times, each step's counts, never a name
or an email) and the log line `privacy.deletion.done`. An organisation's own audit rows go with it, so its request,
`privacy.deletion_requested`, and the tombstone are the record that it was deleted.

**Exports.** An owner or admin exports an organisation (`POST /api/v1/orgs/:orgId/exports`, 5 a day per organisation);
anyone exports their own data (`POST /api/v1/me/export`, 5 a day). Each is one `data_exports` row and one
`privacy.export` job, which builds a zip (`manifest.json` lists every file, its counts and what is missing and why) and
stores it as PLT-17's `export` or `personal_export` object for 7 days. Only the person who asked gets the download link
(valid 24 hours; `privacy.export_downloaded` in the audit log); other admins see the status only. The organisation's
archive holds its settings, members, invitations, workspaces with their sessions (fetched from each workspace's runner
with `sessions:export`, a stopped runner started for it and stopped again), the tables the inventory marks
`org export` (`tables/<table>.jsonl`) and its audit log; every value that looks like a credential is `[REDACTED]`.

## What it means

**`PrivacyDeletionOverdue`** (ticket): a request is still not `done` 25 days after it was made
(`privacy_deletion_overdue_requests`). The 30-day promise is at risk. The deletion job logs
`privacy.deletion.overdue` once per request, with its id, subject type and when it was made.

**`PrivacyDeletionStepFailing`** (ticket): a step of a request has failed for 24 hours or more
(`privacy_deletion_failing_requests`). The job tries again on every sweep (every 15 minutes) and logs
`privacy.deletion.step_failing` with the request id, the step, the attempts and the error. Customers feel nothing:
their data is already out of reach; it is the deletion that is late.

**`PrivacyExportsFailing`** (ticket): three or more exports failed in the last hour
(`privacy_exports_total{result="failed"}`). An export fails after its job's third attempt, or at once when it cannot be
made (the organisation or the person is gone). The job logs `privacy.export.retry` on each failed attempt and
`privacy.export.failed` at the end, with the export id and the error; the person sees "The export could not be built"
(or the short reason) and can ask again.

None of these alerts means data was exposed. If a step failed because data showed up where it should not (another
organisation's objects, a person's id in an unexpected table), that is a possible breach: follow
[security-incident.md](security-incident.md) (OPS-07 M3 adds `data-breach.md` for personal data breaches).

## Dashboard

Until OPS-04 M2's dashboards exist, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Loki `{service_name="nexgile-platform-api"} | json | event =~ "privacy.deletion.*"`: one line per step that failed
  (`privacy.deletion.step_failed`, then `privacy.deletion.step_failing` after 24 hours), waited
  (`privacy.deletion.waiting`), and per request that ended (`privacy.deletion.done`, `privacy.deletion.cancelled`);
  `event = "privacy_deletion_sweep"` sums each sweep, `event = "privacy_retention"` each retention run.
  `event =~ "privacy.export.*"`: each export's parts (`privacy.export.part`, with its duration), a workspace whose
  sessions could not be fetched (`privacy.export.sessions_unavailable`), retries, the end (`privacy.export.ready`,
  `privacy.export.failed`).
- Prometheus: `privacy_deletion_requests` by `status` and `subject_type`;
  `sum by (step, result) (increase(privacy_deletion_steps_total[1d]))`;
  `sum by (data) (increase(privacy_retention_deleted_total[1d]))`;
  `sum by (kind, result) (increase(privacy_exports_total[1d]))`;
  `histogram_quantile(0.9, sum by (le, kind) (rate(privacy_export_seconds_bucket[1d])))`.
- The request itself (staging and production: the OPS-02 operator role's read-only database session):

  ```sql
  select id, subject_type, source, status, requested_at, hard_delete_after, overdue_at,
         jsonb_pretty(steps) from deletion_requests where id = '<request id>';
  ```

  `steps` holds each step's status, attempts, the time it first failed (`failingSince`), the error (secrets redacted)
  and, once done, its counts.

## First 5 minutes

1. Take the request id from the log line (`deletion_request_id`) and read its row (above). Note the subject type, the
   step and the error.
2. Is the job running at all? `event = "privacy_deletion_sweep"` should appear every 15 minutes on the worker when
   there is work, and `jobs` rows of kind `privacy.deletion` should finish. A job that failed its last attempt is
   `dead` and logs `job_dead` (docs/cloud/database.md): fix the worker first.
3. Is the step waiting rather than failing? The `rows` step of a person's request (their `users` row) waits while
   workspaces they owned are still being deleted (`privacy.deletion.waiting`, `waiting_for: workspace deletion
   requests`), and while they are the only owner of a spec project in an organisation that is being deleted with them
   (`waiting_for: organisation deletion requests`). That is normal for up to a sweep or two; it is a problem only when
   those other requests fail.
4. Which kind of error? A provider or network error (`runners`, `github`, `objects`) usually clears by itself; a
   database error (`rows`, `authors`) usually does not, and names the table.

## Mitigations

### A step keeps failing

- **`runners`** (volumes and snapshots): the runner provider refused or could not be reached. Check the provider
  (OPS-11; locally Docker). A volume that is already gone counts as deleted; a snapshot the provider cannot find too.
  If the provider is down, wait for it: the job resumes from this step.
- **`objects`**: object storage refused a delete. Check the bucket and PLT-17's `storage_*` metrics; the step resumes
  where it stopped (it records how many objects there were first).
- **`github`**: GitHub refused to uninstall the App (`app.installation_delete`). A 404 counts as done. A 401 means the
  App's private key or ID is wrong (docs/cloud/github-app.md). An installation another organisation still uses is left
  installed on purpose (`kept_shared`).
- **`secrets`**, **`credentials`**: database errors; read the error and the row it names.
- **`rows`** (organisation): "the organisation is not deleted" means someone cleared `deleted_at` without cancelling
  the request; restore properly (cancel the request) or set `deleted_at` back. A foreign key error names a table that
  does not cascade from `organizations`: that is a bug in the migration that added it; fix it in a new migration (the
  schema-walk test `apps/platform-api/test/privacy-schema.integration.ts` should have caught it) and the step succeeds
  on the next sweep. An organisation with a lot goes in many small transactions, so a step that was stopped goes on
  where it was. "The database statement took too long and was cancelled" then means that a single row takes that long,
  usually because a reference to it has no index: the same test lists those.
- **`authors`** or **`rows`** (a person): a foreign key error names a column that still points at the person. Add it
  to the deletion job's `authors` step (or make it cascade) in a pull request; until it ships, set that column to null
  by hand for this person's id, in one transaction, and the next sweep finishes. "a spec project needs at least one
  owner" (`NX001`) means the `authors` step found no other owner of the organisation to hand the person's spec project
  to: make an owner of the organisation an `owner` row in `spec_project_members` for that project, and the next
  sweep finishes.

A step that cannot be fixed before day 25 still has to finish by day 30. Do it by hand with the step's own SQL in
`apps/platform-api/src/privacy/deletion-job.ts`, record what you did in the ticket, and let the job finish the
request (it skips steps marked done; it does not skip a step you ran by hand, so make the hand-run idempotent).

### Exports keep failing

1. Find the exports: `event = "privacy.export.failed"` gives each `export_id` and `error`. Read the row (read-only
   session): `select id, kind, status, error, created_at, started_at, finished_at, counts from data_exports where id =
   '<export id>';`. The row's `error` is what the person saw; the log line has the full error.
2. By error:
   - **The file store** (`ObjectStoreUnavailableError`, "The file store was unavailable"): check the `exports`
     bucket and PLT-17's `storage_*` metrics; exports work again once it answers.
   - **"An export of the audit log was running"**: an admin was exporting the audit log at the same time (one at a
     time per organisation); it clears by itself.
   - **"larger than 5 GB"**: the archive passed PLT-17's largest object. Tell the organisation; until exports are
     split, export the audit log by range from its page and ask them which workspaces they need.
   - **A runner call** never fails an export: a workspace whose runner cannot be reached is named in the archive's
     `manifest.json` `notes` and logged as `privacy.export.sessions_unavailable`.
   - **A database error** names its query (`privacy.export_*`): a bug; open an issue with the log line.
3. A row stuck `queued` or `running` for a day (the job died) is marked `failed` by the retention job ("The export
   did not finish; ask for a new one."). Rows are deleted 30 days after they were made, their archives after 7.

### A request is overdue

Find out why with the first five minutes above: almost always a failing step (fix it as above) or a job that does not
run. Once the cause is fixed, the next sweep (within 15 minutes) finishes it; check that `status` is `done` and
`completed_at` is set. Tell the person or organisation that asked, if the ticket came from them.

### Deleting an account for a person who asks by email

1. Check it is them: reply to the address on the account (never one the request came from if it differs) and ask
   them to confirm from it, or to sign in and use the account's privacy tab themselves. Never delete on a request you
   cannot tie to the account's address.
2. Run, with the ticket as the reason (`bun run admin` reads `infra/.env.local` locally; in staging and production
   it runs as a one-off task of the platform-api image with the operator role):

   ```sh
   bun run admin delete --user <their email> --reason "<ticket>" --operator <your email>
   ```

   It prints the request id and the date the data goes. "the only owner of organisations with other members" (exit 1,
   nothing changed) lists those organisations: ask the person to make another member owner first (or to delete the
   organisation), then run it again. A person already deleted prints their open request and changes nothing.
3. Reply with the date. Their sign-ins and sessions ended at once, and the account's address got an email about it.

### Bringing a deleted account back

The email about a deletion asks a person who did not do it, or who changed their mind, to write to privacy@nexgile.com
within the 7 days.

1. Check it is them, as above: the request must come from the account's address, or be confirmed from it.
2. Run, with the ticket as the reason:

   ```sh
   bun run admin restore --user <their email> --reason "<ticket>" --operator <your email>
   ```

   It cancels the open request, and gives back what they looked after where nobody took it meanwhile. Refused (exit 1, nothing changed) once their data is being deleted, and when a newer
   account uses the address: that one would have to be deleted first.
3. If they did not delete it, somebody else used their account or their mailbox. Treat it as compromised: ask them to
   secure the mailbox and the sign-in they use, and read the account's own audit rows from before the deletion.

### "What do you hold about me"

Answer from the inventory: the `personal` rows of [data-inventory.md](../privacy/data-inventory.md), and the person's
own export (`POST /api/v1/me/export`; the account's privacy tab once OPS-07 M3 adds it), which has their account,
sign-in identities, sign-in sessions (when, from which address and browser, never a token), memberships of every
organisation, notification settings, notifications and the apps they allowed to act for them (OAuth grants, with each
app's name), and what they wrote and chose in Specs, in every organisation:

| What | File |
| --- | --- |
| Their comments, attachments and saved views | `comments.json`, `attachments.json`, `saved-views.json` |
| Their chats with the agent, with the files they gave it | `agent-chats.json`, `agent-chat-files.json` |
| The feedback they sent from their account, a token or an MCP client | `feedback.json` |
| What they answered to questions that somebody asked them, also from outside | `question-answers.json` |
| What they said while a project was planned: why a goal changed, their answers to demands and proofs of controls, what they asked of other projects or refused, how two products become one | `plan-words.json` |
| What they wrote while they tested, and their reasons for exceptions, urgent fixes and what was left out | `test-comments.json`, `test-results.json`, `test-bugs.json`, `work-reasons.json` |
| Their words about knowledge files, and which of their meetings they let come | `knowledge-words.json`, `arriving-meetings.json` |
| What they decided and noted while an old system was replaced | `replacement-words.json` |
| Their comments on work items, drawings and open points, what they wrote with an approval or a change request, and what they decided about themes of the feedback | `project-words.json` |
| What they said about code, its rules and changes of them: as an expert, about what a change touches, and about an upgrade | `code-words.json` |
| What they keep for themselves in projects ([Only you](../specs/private-area.md#exports)) | `private-area.json` |

Its `manifest.json` lists every file, and says of each that could not be read that it is missing. The rows marked `personal export` in the
inventory are exactly what it holds. What they wrote inside an organisation together with others, such as documents, belongs to that
organisation's export; point them to its owners.

### "Something is missing in our export"

First look at who asked for it: the archive is made with the eyes of that person, and `manifest.json` says under `notes` what it left out for them.
Never fetch the missing part yourself. These are left out on purpose:

- **a file copied from a document system** that this person may not open there, with everything that is quoted from it;
- **a [list of demands](../specs/demands.md) for named people** when they are not one of them. Who manages the project can add themselves on
  the list's page (the activity and the audit log say so) and ask for the export again;
- **[restricted findings](../specs/security-findings.md)**, the rows of real test data, somebody's private area, and what the agent made of an
  answer to which its person has not said yes: in nobody's export;
- **secrets and tokens**, and what looks like one inside of a text (`[REDACTED]`).

For everything else, find the table in the [data inventory](../privacy/data-inventory.md): the last column says whether it is exported, and if not,
why. A table that says `org export` and is not in the archive is a bug: open an issue with the export's id, never with its content.

### An external submitter's feedback

People who send feedback through a project's public form without an account (SAG-05) may give a name and an email.
These are kept on the item for FEEDBACK_SUBMITTER_RETENTION_DAYS (365) and then removed by the daily
`feedback.retention` job; the item itself stays with its project, as the organisation's content. The email goes 90 days
after the one message that what they wrote about is live (FDB-3), and that message has a link with which they delete their
name and email themselves, from everything they wrote to that organisation (`feedback.sender_forgotten`). An Editor of the project can
do the same on the item. The sender's
address (IP) is never stored. To remove them sooner everywhere, for a deletion request:

1. Check it is them: reply to the address they name and ask them to confirm from it.
2. Find their items (ids only, `<organisation id> <item id>` per line; any case of the address; nothing is changed):

   ```sh
   bun run admin feedback-find --email <their email>
   ```

3. Remove the name and email from those items, and the emails to them that wait or were sent, with the ticket as the reason (one `feedback.submitter_erased` audit
   row in each organisation, with the count, the ticket and you as the operator; never the address):

   ```sh
   bun run admin feedback-find --email <their email> --erase --reason "<ticket>" --operator <your email>
   ```

4. Reply that their name and email are gone. What they wrote stays with the organisation that runs the form (its
   owners can be asked to remove it, as for content inside an organisation below). A member's feedback goes with their
   account's deletion: the items stay and show "Deleted user" (the `feedback.person` step).

### Hand-over of private pages

Somebody left a project or the company, and a colleague needs what they had kept under **Only you** ([a private area](../specs/private-area.md#when-somebody-leaves)). It
closes at once and is deleted 30 days later. Nobody in the organisation can open it, and neither do you: you give it to a person without reading it.

1. An **owner** of the organisation asks in writing, from the address of their account. They say whose pages, from which project, who gets them, and that they may
   have them: these are the person's own notes, and the organisation answers for that. Ask them to ask the person first where they can.
2. See what is there. The list has the project, the number of files and the dates, never a name of a file:

   ```sh
   bun run admin private-area list --org <slug> --user <email>
   ```

   - `has a role on the project`: nothing to hand over. The person publishes what the others need.
   - `the project waits to be deleted`: an owner restores the project first.
   - Nothing listed: they kept nothing, or the 30 days are over. Then only a backup has it, and we do not restore one for this.
3. Give it to the colleague. They must be a member with more than the view-only role:

   ```sh
   bun run admin private-area hand-over --org <slug> --project <key> --from <email> --to <email> --reason "<ticket>" --operator <your email>
   ```

   The colleague finds a private project **Private pages from** and the project's name, with all pages, versions, comments and files, and is its Owner. Nobody else sees it.
4. Tell the owner that it is done. The organisation's audit log has `specs.private_area.handed_over` with your address and the ticket.

It cannot be undone with a command. If it went to the wrong person, remove them from that project and make the right person its Owner, at once, and treat it as a
[possible breach](security-incident.md).

### Content inside an organisation

Comments, suggestions, document text and work items a person wrote inside an organisation stay with that organisation
when the person is deleted (shown as "Deleted user"), because the organisation controls them. A request to remove such
text goes to the organisation's owners, who can delete it: ask the person to contact them, or, with the person's
consent, forward the request to the owners' addresses on the account (look them up in the database by the
organisation's id; never paste the addresses into the ticket's public part).

### The waitlist and the beta allow-list

A waitlist entry is deleted after 12 months, or at once on request: delete the row by its id
(`bun run admin beta waitlist` lists them). An allow-list entry: `bun run admin beta remove --id <entry id>`. A
suppressed email address (bounces, unsubscribes) is only its SHA-256; remove it only if the person asks to receive email
again.

## When to escalate

- A request will not be done by day 30 whatever you do: tell the owner of OPS-07 and Aryan the same day, with the
  request id and why; the person or organisation is told the new date.
- Data turned up where it should not be, or a step deleted something it should not have (another organisation's
  rows, objects or volumes): stop the worker's `privacy.deletion` job (turn the worker off) and follow
  [security-incident.md](security-incident.md) at SEV2 or higher.
- An organisation's owner says their organisation was deleted without them asking, within the 7 days: restore it
  (`POST /api/v1/orgs/:orgId/restore` as an owner) and treat the account that deleted it as compromised.
- A person says their account was deleted without them asking: [bring it back](#bringing-a-deleted-account-back) the
  same day, and follow [security-incident.md](security-incident.md) if more than one person says so.
