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
