---
owner: OPS-06
last_reviewed: 2026-12-10
alerts: []
---
# Restore drill log

Status: Draft (OPS-06, #496, step 10). Every restore drill, newest first: the weekly database drill in staging, the
monthly production drills in the DR account, the monthly object drill (launch gate G21), the quarterly region game day,
and every real restore. A backup that has never been restored is a guess; this log is the proof that it is not.

## How to log a drill

One entry per drill, added in the same week, with: the date (UTC), the scenario, who ran it (operator, and the reviewer
for anything that wrote to production), the RPO and RTO achieved against the targets
([docs/cloud/backups.md](../cloud/backups.md#recovery-targets)), the problems found, and the follow-up issues. RPO is
the gap between the time asked for and the newest data the copy holds; RTO is from the start of the restore until the
copy passed `verify-db.ts` (or the object's SHA-256 matched). Never paste a connection URL with its password, customer
content or a person's email: counts, ids and hashes only.

| Drill | How often | Where | How |
|---|---|---|---|
| Database restore | weekly, automated | staging | the `dr-drill` workflow: `restore-db.ts --to` the latest time into `nexgile-staging-drill-<time>`, the in-network `dr-drill` job runs `verify-db.ts` and pushes `dr_restore_seconds`, then `restore-db.ts --cleanup` |
| Database restore | monthly | production, into the DR account | an operator restores the latest copy, runs `verify-db.ts`, and the clean-up deletes the copy within 24 h |
| Volume restore | monthly | production, into the DR account | three workspaces' latest snapshots restored and opened ([restore-workspace.md](restore-workspace.md)) |
| Object restore | monthly | staging | an overwritten test object restored to its previous version, SHA-256 equal ([restore-object.md](restore-object.md)) |
| Region game day | quarterly | staging | [region-failover.md](region-failover.md) end to end, sign-in and a task start in the backup region within 8 h |

The drills in staging and in the DR account start once the AWS accounts exist (#580 A). Until then the entries below
are the same checks on the local stack (OPS-01's `bun run cloud:dev`), with the local adapter of `infra/dr/`.

## Entries

### 2026-12-10: database, point in time, local stack (stand-in for the staging drill)

- **Scenario:** a deliberate `DELETE` of a test table's rows (250 rows in `drill_probe.probe_rows`, inserted at
  15:32:11 UTC after a base backup at 15:32:08), deleted at 15:42:35; restored to 15:32:35, 10 minutes before the
  delete. Operator: dev172.
- **Commands:** `bun infra/dr/backup-db.ts --env local`; `bun infra/dr/restore-db.ts --env local --to
  2026-12-10T15:32:35Z --target drill_pitr`; `bun infra/dr/verify-db.ts --endpoint <copy>`.
- **Result:** the copy holds all 250 rows (the same MD5 of ids and notes as before the delete); `verify-db.ts` passed
  every check (migrations, 139 tables, rows, 290 foreign keys, the smoke start). A second restore into `drill_pitr` was
  refused ("already exists; nothing was changed", exit 1); `--cleanup` dropped the copy.
- **RPO achieved:** 0 against the time asked (the copy holds every transaction up to 15:32:35; the last committed at
  15:32:11.180). Target 5 min.
- **RTO achieved:** 5.4 s (restore 4.1 s, verify 1.3 s) on a database of 876 rows. Target 2 h. The time grows with the
  database and the WAL to replay; the weekly staging drill measures it on the real size.
- **Problems found:** a schema the dump role cannot read (this drill's own `drill_probe`) makes the daily dump fail at
  `pg_dump` (`backup.dump.failed`, stage `dump`) rather than store a dump without it: as intended, but every new schema
  needs the `backup_read` grants (database.md). `verify-db.ts --source` against a source that has moved on since the
  time restored reports the new rows as count differences; compare counts only for a restore to now or from a dump.
- **Follow-up:** none.

### 2026-12-10: daily dump to restore, and the drill's check from the image, local stack

- **Scenario:** the backup image (`nexgile/backup:dev`, e8999a9 plus the drill bundle) stored the day's dump after an
  end-to-end run through the app (a workspace whose agent, on DeepSeek, fixed a test and opened a pull request); the
  dump was downloaded with the operator stand-in's key and restored. Operator: dev172.
- **Result:** the dump job stored `dumps/2026/12/10/nexgile-20261210T154623Z.dump` (863,120 bytes, 0.3 s); the
  download's SHA-256 matched the metadata; `restore-db.ts --from-dump` restored it in 1.2 s and `verify-db.ts --source`
  passed every check, row counts included (126 tables within 1%, 13 queue tables not compared). The workspace of the
  run is in the copy. The image's `drill.js`, run as `nexgile_backup` against the same dump restored on a scratch
  PostgreSQL, passed (4 checks, `dr.restore.done`) and pushed `dr_restore_seconds{kind="pitr"}` and
  `dr_drill_last_success_timestamp`; with `runner_capacity` emptied it failed (`FAIL rows`, `dr.drill.failed`, exit 1)
  and pushed `dr_drill_failures_total`.
- **RPO achieved:** 24 h by design for the dump (02:00 UTC daily); here 0, the dump was taken at once.
- **RTO achieved:** under 3 s (the download, restore 1.2 s, verify about 1.3 s). Target 2 h.
- **Problems found:** locally the dump job cannot read the bucket's versioning and lock (SeaweedFS's actions are
  coarse: reading them would let the writer read the dumps), so it logs `backup.bucket.unreadable` and pushes no
  `backup_bucket_protected`; in AWS the bucket policy grants exactly those two reads.
- **Follow-up:** none.

### 2026-12-10: object version, local stack (stand-in for the monthly object drill, G21)

- **Scenario:** a knowledge file uploaded through the web app (`backup-walk-notes.md`, 117 bytes, SHA-256
  `d7e2bc7e…1340e` in its `objects` row) overwritten in the bucket by a "broken tool" (39 other bytes), then restored
  to its first version. Operator: dev172.
- **Commands:** `bun infra/dr/restore-object.ts --env local --bucket objects --key
  orgs/<org id>/knowledge/<object id> --version <first version>`.
- **Result:** restored in 0.2 s; the current object's SHA-256 equals the original's and the row's; the bucket keeps all
  three versions (the original, the bad write, the restore). After the owner deleted the file in the app, the same
  command refused: "deleted on request; not restored", exit 1, and the bucket held no version of it any more.
- **RPO achieved:** 0 (the previous version). **RTO achieved:** 0.2 s. Target 1 h.
- **Problems found:** none. **Follow-up:** none.

### 2026-12-10: workspace volume snapshot, copy and restore, local stack

- **Scenario:** the same end-to-end workspace, stopped from the web app at 15:44. Operator: dev172.
- **Result:** the next `backups.volume_snapshots` cycle (15:45:10) took its stop snapshot and copied it to the backup
  region (`local-backup`): `stop_snapshots 1, copies 1, failures 0, overdue 0, copies_overdue 0`;
  `backup_last_success_timestamp{kind="volume"}` and `{kind="volume_copy"}` set, `backup_volumes_overdue 0`,
  `backup_copies_overdue 0`.
- **Then the volume was lost and restored** (16:19 UTC): the workspace's runner container and its volume (with the
  overlay's three layers) removed; `bun infra/dr/restore-volume.ts --env local --workspace <id> --snapshot latest`
  restored the stop snapshot `snap-e76c2d76-…` (402 MB, its SHA-256 checked first) as the workspace's volume in 2.6 s;
  a second restore was refused ("the target workspace already has a volume; a restore never overwrites one", exit 1).
  Both threads' session files were byte for byte as before the loss (18 and 11 lines, the same SHA-256), and the
  encrypted credentials file was back.
- **In the web app:** Start, running 33 s later; the workspace opened with the coordinator's whole conversation (the
  person's message, both replies, the thread's Finished card with pull request #1) and the thread "Fix blank-name greet
  test and open PR" with its final report. A new message to the coordinator went to DeepSeek through the workspace's
  stored connection (2 calls, both 200) and was answered: the credentials decrypt on the restored volume.
- **RPO achieved:** 0 (a stop snapshot of a stopped workspace). **RTO achieved:** 69 s, from the restore's start to the
  threads open in the web app. Target 30 min.
- **Problems found:** `restore-volume.ts --snapshot latest` resolved `latest` from the backup list, which on AWS holds
  no volume entries, so it would have refused on staging; each adapter now resolves the workspace's own newest snapshot
  (fixed with this drill). **Follow-up:** the hosted restore waits on OPS-11 M2 and the staging drill (#580 A).
