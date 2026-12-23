---
owner: OPS-06
last_reviewed: 2026-12-10
alerts: [BackupDumpLate, BackupDumpMissing, BackupBucketUnprotected, BackupVolumesOverdue, BackupCopiesOverdue, DrDrillOverdue, DrDrillFailed, DrRestoreOverTarget]
---
# Backups and restore drills

Status: Draft (OPS-06, #496). The alerts of `infra/observability/alerts/backups.yaml` on the daily dump, its bucket,
the workspace volume snapshots and their copies, and staging's weekly restore drill. What is backed up, the recovery
targets and the tools are in [docs/cloud/backups.md](../cloud/backups.md); restoring is in
[restore-database.md](restore-database.md), [restore-workspace.md](restore-workspace.md),
[restore-object.md](restore-object.md), [restore-secrets.md](restore-secrets.md) and
[region-failover.md](region-failover.md); every drill goes in [dr-drill-log.md](dr-drill-log.md).

| Alert | Severity | Fires when |
|---|---|---|
| `BackupDumpLate` | ticket | no dump stored for 26 h (one run missed) |
| `BackupDumpMissing` | page | no dump stored for 50 h (two runs missed), or never |
| `BackupBucketUnprotected` | page | the dump job found versioning or the 35-day compliance lock off on the dump bucket |
| `BackupVolumesOverdue` | ticket | running workspaces without a volume snapshot in 7 h, for 30 minutes |
| `BackupCopiesOverdue` | ticket | workspaces whose snapshot older than 26 h has no copy in the backup region, for 30 minutes |
| `DrDrillOverdue` | ticket | no passing restore drill in 8 days (staging) |
| `DrDrillFailed` | ticket | the newest drill of the last 8 days failed its checks |
| `DrRestoreOverTarget` | ticket | a drill's restore took more than 2 h (the RTO of a bad delete) |

## What it means

A backup alert means a copy the recovery targets count on is missing or late. Customers feel nothing yet: the live
database, buckets and volumes are fine. What is at risk is the next incident: a delete, a lost region or a compromised
account would lose more than the targets allow.

- **The dump** (`BackupDumpLate`, `BackupDumpMissing`) is the copy that does not depend on the provider: a `pg_dump`
  stored once a day at 02:00 UTC in the backup account, under a compliance lock nobody can lift. Point-in-time recovery
  and the provider's snapshots keep working without it, so a late dump alone does not raise the RPO of a bad delete.
- **The bucket** (`BackupBucketUnprotected`) must keep every version under Object Lock in compliance mode for 35 days.
  Without it, someone holding the production account could delete the dumps. This pages because it should never
  happen: the bucket's settings are in OpenTofu (`infra/tofu/envs/backup/`) and compliance mode cannot be shortened.
- **The volumes** (`BackupVolumesOverdue`, `BackupCopiesOverdue`): platform-api's `backups.volume_snapshots` job snapshots
  running workspaces every 6 h and copies them daily to the backup region. Overdue means those workspaces would lose more
  than their RPO if their disk or the region were lost now.
- **The drill** (`DrDrillOverdue`, `DrDrillFailed`, `DrRestoreOverTarget`): staging's weekly drill restores the database
  to a point in time and checks it with `verify-db.ts`. It is the proof that the restore still works and fits the 2-hour
  RTO. Production has no weekly drill (its drills run monthly from the DR account), so these never fire there.

It does not mean data is lost: nothing in this page deletes anything.

## Dashboard

Until OPS-04's dashboards exist, use Explore on the environment's metrics (`job="nexgile-backup"` for the dump job and
the drill, `job="nexgile-platform-api"` for the volumes):

```promql
time() - max(max_over_time(backup_last_success_timestamp{job="nexgile-backup",kind="dump"}[3d]))
last_over_time(backup_size_bytes{job="nexgile-backup",kind="dump"}[3d])
last_over_time(backup_bucket_protected{job="nexgile-backup",kind="dump"}[3d])
max(backup_volumes_overdue{job="nexgile-platform-api"})
max(backup_copies_overdue{job="nexgile-platform-api"})
sum by (kind) (increase(backup_failures_total[1d]))
max_over_time(dr_restore_seconds{kind="pitr"}[30d])
```

And the logs, by event: `backup.dump.done`, `backup.dump.failed` (with `stage`: `check`, `dump` or `upload`, and a
reason code), `backup.bucket.unprotected`, `backup.bucket.unreadable`, `backup.snapshot.failed`,
`backup.snapshot.cycle`, `dr.restore.done`, `dr.drill.failed`, `dr.drill.check`. The job's own output is in the log
group `/nexgile/<env>/backup-dump` (and `/nexgile/<env>/dr-drill`); the drill's runs are in the `dr-drill` workflow.

## First 5 minutes

1. **Which alert, which environment.** Every rule carries `service`; the dump and drill rules are per environment.
2. **Did the job run?** For the dump: the scheduled job's runs in ECS (cluster `nexgile-<env>-backup-dump`, the
   scheduler `nexgile-<env>-backup-dump`), or the log group above. No run at all points at the scheduler, the image or
   the account; a run that failed has a `backup.dump.failed` line saying where.
3. **The failed stage** of `backup.dump.failed`:
   - `check`: a table with row-level security lacks the `backup_read` policy (a new migration forgot it), or the dump
     role cannot sign in;
   - `dump`: `pg_dump` failed or ran past `BACKUP_DUMP_TIMEOUT_MINUTES`;
   - `upload`: S3 refused the write (the bucket policy, the key, or the lock's checksum).
4. **Did the metrics arrive?** A stored dump with `backup.dump.done` in the log but no new
   `backup_last_success_timestamp` means the push to the collector failed (`backup.metrics.failed`): the dump is fine,
   the alert is about the pipeline. Check [collector-dropping-data.md](collector-dropping-data.md).
5. For the volume alerts, `backup.snapshot.failed` lines name the workspace, the operation and the provider's error
   code; `backup.snapshot.cycle` shows whether the job ran at all (`copies_enabled` false means `BACKUP_REGION` is not
   set).

## Mitigations

### BackupDumpLate

One run was missed. Find why (above), fix it, then run the job once by hand rather than waiting for 02:00:

```sh
aws ecs run-task --cluster nexgile-<env>-backup-dump --task-definition nexgile-<env>-backup-dump \
  --launch-type FARGATE --network-configuration '<the subnets and group of `tofu output backup_jobs`>'
```

A `check` failure after a migration: the migration must add the `backup_read` policy to its new table (database.md's
roles); until it ships, the dump stays refused, which is right, because a dump without those rows would look complete
and not be. A `dump` timeout: raise `timeout_minutes` of `module.backup_dump` and the image's
`BACKUP_DUMP_TIMEOUT_MINUTES` together, or give the job more CPU.

### BackupDumpMissing

Two runs missed, or none ever. Do everything of `BackupDumpLate` now, and confirm a run stores a dump
(`backup.dump.done`) before closing. If the job cannot be fixed within the day, take a manual snapshot of the database
(`aws rds create-db-snapshot`), so a copy exists that the provider can restore, and note it in the incident.

### BackupBucketUnprotected

Nothing should be able to turn compliance mode off, so treat it as a possible compromise of the backup account first:
[security-incident.md](security-incident.md). Then:

1. Read the bucket's settings in the backup account: `aws s3api get-bucket-versioning` and
   `aws s3api get-object-lock-configuration --bucket nexgile-<env>-backups`.
2. `backup.bucket.unreadable` instead of `unprotected` means the job could not read the settings (its policy): the
   bucket is probably fine, and `DumpJobReadsTheProtection` in `infra/tofu/envs/backup/main.tf` must be applied.
3. A bucket that was recreated or changed outside OpenTofu: apply `infra/tofu/envs/backup` again (it plans the lock
   back), then run the dump job once and check that `backup_bucket_protected` is 1.

### BackupVolumesOverdue

Running workspaces got no snapshot for 7 h. `backup.snapshot.failed` with `op: snapshot` names them and the provider's
error code; a provider outage clears on its own once snapshots work again (the next 15-minute cycle takes them). If the
job itself does not run (no `backup.snapshot.cycle` lines), check the worker role and `BACKUP_VOLUME_SNAPSHOTS=on`
(platform-api.md). A workspace that keeps failing can be snapshotted by hand through OPS-11's provider and stopped, so its
stop snapshot exists.

### BackupCopiesOverdue

Snapshots more than 26 h old have no copy in the backup region. `backup.snapshot.failed` with `op: copy` names them;
the usual causes are the copy quota of the backup region, the KMS key's grant in the backup region, or `BACKUP_REGION`
pointing at a region the provider does not copy to. The next cycle copies the newest snapshot once the cause is fixed,
and the gauge falls back to 0.

### DrDrillOverdue

No drill passed in 8 days. Look at the last runs of the `dr-drill` workflow: none means the schedule or the workflow's
OIDC role (`nexgile-staging-dr-drill`) broke; one that failed is `DrDrillFailed`. Run the workflow by hand
(`workflow_dispatch`) once the cause is fixed, and add the run to [dr-drill-log.md](dr-drill-log.md).

### DrDrillFailed

The copy did not pass `verify-db.ts`. The `dr.drill.check` lines (one per check, `ok` or `FAIL`) say which:

- `migrations`: the drill's image is older or newer than the database's migrations; a deploy between the restore time
  and the check explains it, and the next drill passes;
- `tables` or `rows`: a migration added a table that `infra/dr/tables.json` does not list, or a required table is
  empty in the copy: a real gap, fix the list or find what emptied the table;
- `foreign keys`: the copy holds orphaned rows. Check whether the source has them too (a bug in the app, not the
  restore) before suspecting the backups.

A drill that failed leaves its instance for the clean-up (`restore-db.ts --cleanup` in the workflow, then
`cleanup-drill.ts` after 24 h). Record the failure and its cause in the drill log.

### DrRestoreOverTarget

The restore took longer than 2 h, so a bad delete in production would break its RTO too. Compare `dr_restore_seconds`
with the last drills in the log: a slow day of the provider is one point; a trend means the database outgrew the
instance class used for restores, or the WAL to replay grew. Restore into a larger class, take snapshots more often, or
raise the issue with the RTO's owner to change the target. Record it in the drill log either way.

### A restore brings deleted files back

SRC-19 ([removed-files.md](../specs/removed-files.md)). A backup holds a file that a customer had to delete for up to 35 days
after the deletion: 14 days of point-in-time recovery and snapshots, 35 days of dumps. A restored database therefore has every
file again that was removed after the moment it was restored to, and no longer knows that its original must not be copied again.

1. **Keep the syncs off** until this is done: `kill specs.knowledge_sync` and `kill specs.knowledge_sources`, before the restored
   database takes requests.
2. **List what was removed since**, from the database that was replaced (keep it until this is done), as the operator role. The
   rows have ids and no name:

   ```sql
   select org_id, file_id, reason, asked_at from knowledge_removals where asked_at > '<the moment restored to>' order by org_id, asked_at;
   ```

   Without that database, the audit log has the same: the events `specs.knowledge.file_removed`, whose target is the file
   ([audit-log.md](../cloud/audit-log.md)).
3. **`source`**: nothing to do. The next sync finds the originals gone, and the source's rule deletes the copies again. The days
   count from the restored state, so none goes too early.
4. **`legal`**: tell the Owners of each organisation which files are back, with their ids, and ask them to delete them for legal
   reasons again. There is no command that deletes a customer's file for them. The stored bytes are gone already, so the file
   cannot be opened; its text is still found by search until it is deleted again.
5. Turn both switches back on, organisation by organisation as each is done.

A dump that nobody restores needs nothing: it goes with its lock after 35 days.

## When to escalate

- `BackupBucketUnprotected`: always a SEV2 at least, and the security on-call, until the cause is known.
- `BackupDumpMissing` with the cause unknown after an hour, or two drills failed in a row: page the owner of OPS-06.
- Any alert together with a real data-loss incident (someone needs a restore now): follow
  [restore-database.md](restore-database.md) first, and escalate the backup problem afterwards.
