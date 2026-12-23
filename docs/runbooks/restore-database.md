---
owner: OPS-06
last_reviewed: 2026-12-10
alerts: []
---
# Restore the platform database

Status: Draft (OPS-06, #496). Bringing back rows deleted or changed by mistake, or a whole database after corruption,
from point-in-time recovery or a daily dump. The tools are `infra/dr/` ([docs/cloud/backups.md](../cloud/backups.md#restore-tools)).

## When to use it

- Rows were deleted or overwritten by a bug, a bad migration or an operator (RPO 5 min, RTO 2 h).
- The database is corrupted beyond what the standby protects against (the standby replays the same mistake).
- The weekly drill and the monthly production drill (the same steps, into a scratch target).

Not for a failed primary: the standby takes over by itself (OPS-02 `ha = true`). Not for a region loss:
[region-failover.md](region-failover.md). Not for an organisation its owner deleted: OPS-07's soft delete restores it
within 7 days, and a backup must never bring back what a person asked to delete.

## Who

Any restore into a **new** database: one operator (OPS-02's operator role). Anything that **writes to production**
(copying rows back, switching over): two people, the operator and a reviewer who checks each command before it runs.
Record both names in the incident and in [dr-drill-log.md](dr-drill-log.md) for a drill. Nobody reads customer content
during a restore: compare counts and ids, not row contents.

## Steps

1. **Find the time.** The last good moment, in UTC, from the audit log (`audit_events`), the deploy history or the
   logs (`request_id` of the bad request). Take a minute before the first bad write.
2. **Check the window.** It lists the point-in-time window, the daily snapshots and the dumps:

   ```sh
   bun infra/dr/restore-db.ts --env production --list
   ```

3. **Restore into a new instance.** The target is a plain name (letters, digits, `_`); in AWS the instance becomes
   `nexgile-<env>-<target>` in the database's own network, never public. It refuses a target that exists, a time
   outside the window, and the platform's own names; a restore that fails deletes what it made.

   ```sh
   bun infra/dr/restore-db.ts --env production --to 2026-12-10T13:59:00Z --target incident_1234
   ```

   It prints the copy's endpoint (without a password) and when its last transaction committed; the gap to the time
   asked is the RPO achieved. Large databases take tens of minutes; the 2-hour RTO is measured by the weekly drill.

   Without point-in-time recovery (older than 14 days, or the provider's backups lost), restore the newest dump of the
   backup account instead, onto a scratch server (`DR_RESTORE_SERVER_URL`, an operator's URL for an instance made
   above or in the DR account). It checks the dump's SHA-256 before restoring:

   ```sh
   DR_RESTORE_SERVER_URL=<operator URL of the scratch server> bun infra/dr/restore-db.ts --env production --from-dump latest --target incident_1234
   ```

4. **Check the copy.** Every check is a count or a name:

   ```sh
   bun infra/dr/verify-db.ts --endpoint <the copy's URL> --no-smoke
   ```

   `migrations` must pass for the release you will use the copy with; `rows` and `foreign keys` must pass.
5. **Then one of two:**
   - **Copy back selected rows** (the usual case: a delete or an update of some rows). With the reviewer, export the
     rows from the copy by their ids and insert them into production in one transaction, as the operator role,
     refusing conflicts:

     ```sh
     psql "<copy URL>" -c "\copy (select * from work_items where spec_id = '<id>' and deleted_at is null) to 'rows.csv' csv"
     psql "<production URL>" -v ON_ERROR_STOP=1 -c "begin" -c "\copy work_items from 'rows.csv' csv" -c "commit"
     ```

     Copy parents before children (the foreign keys say the order), and never rows of an organisation or person
     deleted on request since the time restored (OPS-07's `privacy_requests`), nor of a knowledge file that was removed since
     (`knowledge_removals`). Delete `rows.csv` afterwards.
   - **Switch over** (corruption across the database). Stop writes first (the kill switches,
     [kill-switches.md](kill-switches.md)), restore to the last good time as above, then rename the instances so the
     copy takes the database's name and endpoint, which the `DATABASE_*` secrets point at:

     ```sh
     aws rds modify-db-instance --db-instance-identifier nexgile-production --new-db-instance-identifier nexgile-production-broken --apply-immediately
     aws rds modify-db-instance --db-instance-identifier nexgile-production-incident-1234 --new-db-instance-identifier nexgile-production --apply-immediately
     ```

     Then bring OpenTofu's state to the new instance (`tofu state rm module.postgres.aws_db_instance.this` and
     `tofu import module.postgres.aws_db_instance.this nexgile-production` in `infra/tofu/envs/production`), and
     `tofu apply`: it turns the standby, deletion protection and the backups back on. Restart platform-api and lift
     the kill switches. Knowledge files that had to be deleted since the time restored are back:
     [do their deletion again](backups.md#a-restore-brings-deleted-files-back) first. Keep the broken instance until the incident is closed, then delete it with a final snapshot.
6. **Clean up.** Drop the copy when nothing needs it any more:

   ```sh
   bun infra/dr/restore-db.ts --env production --cleanup --target incident_1234
   ```

   It deletes only an instance a restore made (the `nexgile:dr-restore` tag). A drill's copy is also deleted by the
   clean-up after 24 h.

**Locally** the same commands work with `--env local` on `bun run cloud:dev`'s stack (backups.md's local drill).

## When to escalate

- The window does not reach the time needed, or `verify-db.ts` fails on a copy: page the owner of OPS-06.
- A switch-over of production: a SEV1, with the incident commander's go ahead before step 5.
- Rows of a person or organisation deleted on request would come back: stop, and ask the owner of OPS-07.
