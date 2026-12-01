# Privacy requests

Status: Draft (OPS-07, #383). This page covers the deletion job's alerts (`PrivacyDeletionOverdue`,
`PrivacyDeletionStepFailing`, infra/observability/alerts/privacy.yaml) and how support handles a privacy request that
arrives by email: deleting an account, "what do you hold about me", an external submitter's feedback, and content
inside an organisation.

What we hold, why and for how long is in [data-inventory.md](../privacy/data-inventory.md). We promise that data a
person or an organisation asks us to delete is gone from every live store within 30 days of the request, and from the
backups 35 days after that (OPS-06).

| Request | Who makes it | What happens at once | What the `privacy.deletion` job does, after the grace period |
|---|---|---|---|
| Delete an account | the person (`DELETE /api/v1/me`, the account's privacy tab), or support (`bun run admin delete --user <email>`) | Refused (409 `sole_owner`) while they are the only owner of an organisation with other members. Otherwise the organisations where they are the only member are deleted with them, every session ends, and they cannot sign in again | After 7 days: their objects, sessions, tokens, memberships, workspaces (a project agent workspace moves to another owner of its organisation) and account; a spec project they alone owned passes to an owner of its organisation; their id is cleared from what they wrote inside organisations, which stays and shows "Deleted user" |
| Delete an organisation | an owner (`DELETE /api/v1/orgs/:orgId`, with the slug typed) | Access stops; runners stop within 60 s; API tokens are revoked, Git connections detached, the subscription cancelled (PLT-04's hooks); every owner gets the `org.deletion_scheduled` email with the date | After 7 days: runners, volumes and snapshots; objects; runner credentials; the GitHub App installation (uninstalled on GitHub); data keys (which makes every encrypted secret unreadable); every row, the audit log too |
| Restore an organisation | an owner (`POST /api/v1/orgs/:orgId/restore`, the link in the email) | Before the 7 days end: the request is cancelled and the organisation and its workspaces come back with their data. API tokens, Git connections and the subscription do not: an owner sets them up again | nothing (after the 7 days, or once the job has started: 410 `gone`; once the job is done the organisation no longer exists: 404) |
| Delete a workspace | its owner (`DELETE …/workspaces/:id`), or the 90-day rule (warned at 60 and 83 days) | Its runner is deleted; its volume is kept for PLT-07's volume retention (none for the 90-day rule) | Then: volume, snapshots, objects, secrets and rows |

Every request is one `deletion_requests` row. Once done it is a tombstone (ids, times, each step's counts, never a name
or an email) and the log line `privacy.deletion.done`. An organisation's own audit rows go with it, so its request,
`privacy.deletion_requested`, and the tombstone are the record that it was deleted.

## What it means

**`PrivacyDeletionOverdue`** (ticket): a request is still not `done` 25 days after it was made
(`privacy_deletion_overdue_requests`). The 30-day promise is at risk. The deletion job logs
`privacy.deletion.overdue` once per request, with its id, subject type and when it was made.

**`PrivacyDeletionStepFailing`** (ticket): a step of a request has failed for 24 hours or more
(`privacy_deletion_failing_requests`). The job tries again on every sweep (every 15 minutes) and logs
`privacy.deletion.step_failing` with the request id, the step, the attempts and the error. Customers feel nothing:
their data is already out of reach; it is the deletion that is late.

Neither alert means data was exposed. If a step failed because data showed up where it should not (another
organisation's objects, a person's id in an unexpected table), that is a possible breach: follow
[security-incident.md](security-incident.md) (OPS-07 M3 adds `data-breach.md` for personal data breaches).

## Dashboard

Until OPS-04 M2's dashboards exist, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Loki `{service_name="nexgile-platform-api"} | json | event =~ "privacy.deletion.*"`: one line per step that failed
  (`privacy.deletion.step_failed`, then `privacy.deletion.step_failing` after 24 hours), waited
  (`privacy.deletion.waiting`), and per request that ended (`privacy.deletion.done`, `privacy.deletion.cancelled`);
  `event = "privacy_deletion_sweep"` sums each sweep, `event = "privacy_retention"` each retention run.
- Prometheus: `privacy_deletion_requests` by `status` and `subject_type`;
  `sum by (step, result) (increase(privacy_deletion_steps_total[1d]))`;
  `sum by (data) (increase(privacy_retention_deleted_total[1d]))`.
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
  on the next sweep.
- **`authors`** or **`rows`** (a person): a foreign key error names a column that still points at the person. Add it
  to the deletion job's `authors` step (or make it cascade) in a pull request; until it ships, set that column to null
  by hand for this person's id, in one transaction, and the next sweep finishes. "a spec project needs at least one
  owner" (`NX001`) means the `authors` step found no other owner of the organisation to hand the person's spec project
  to: make an owner of the organisation an `owner` row in `spec_project_members` for that project, and the next
  sweep finishes.

A step that cannot be fixed before day 25 still has to finish by day 30. Do it by hand with the step's own SQL in
`apps/platform-api/src/privacy/deletion-job.ts`, record what you did in the ticket, and let the job finish the
request (it skips steps marked done; it does not skip a step you ran by hand, so make the hand-run idempotent).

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
3. Reply with the date. Their sign-ins and sessions ended at once.

### "What do you hold about me"

Answer from the inventory: the `personal` rows of [data-inventory.md](../privacy/data-inventory.md), and the person's
own export (the account's privacy tab, OPS-07 M2), which has their account, identities, sessions, memberships,
notification settings and personal exports. What they wrote inside an organisation belongs to that organisation's
export; point them to its owners.

### An external submitter's feedback

People who send feedback without an account (SAG-05) are found by email with
`bun run admin feedback-find --email <address>` (waits for SAG-05). The submitter's name and email are removed and the
item stays with its project.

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
