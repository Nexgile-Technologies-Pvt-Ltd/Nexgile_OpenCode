# Backups and disaster recovery

OPS-06 (#496). What the cloud product keeps copies of, how fast it comes back, and the tools that restore it.

| Milestone | Status |
|---|---|
| **M1, tooling on the local stack** | On `main` (dev170): this document, `infra/dr/` (the `DrProvider` interface, the local adapter, `restore-db.ts`, `restore-volume.ts`, `restore-object.ts`, `verify-db.ts`, `tables.json`) and the volume snapshot scheduler. |
| **M2, staging backups** | On `main` (dev172), tested on mocked providers and the local stack: point-in-time recovery on the local stack, the dump role, image and job ([The daily dump](#the-daily-dump)), the database's and `objects`' copies, the keys' and secrets' replicas, the backup account in OpenTofu (`infra/tofu/envs/backup/`), and `storage.ts check --replication` after each deploy. Applying it to staging waits on the AWS accounts (#580 A). The backup image is built, checked, signed and promoted in Cloud CI and Cloud deploy ([below](#the-daily-dump)). |
| **M3, drills and production** | On `main` (dev172): the AWS adapter of the restore tools, the weekly drill's check and clean-up ([The weekly drill](#the-weekly-drill)), the DR account's clean-up role ([below](#the-dr-accounts-clean-up)), the alerts ([runbook](../runbooks/backups.md)) and the runbooks; the drills' stand-ins on the local stack are in the [drill log](../runbooks/dr-drill-log.md). The drills on staging and in the DR account, and production, wait on the same accounts (#580 A); the drill and clean-up workflows (`dr-drill.yml`, `dr-cleanup.yml`) are on `main` and stay off until then. |

#496 is closed under Aryan's update of 9 December 2026: the code of every milestone and the workflows are on `main`,
and the checks that need the AWS accounts and the two people who read backups were replaced by the local drills in
the [drill log](../runbooks/dr-drill-log.md) until #580 A and E are done; the issue keeps `owner-deferred`, so they are
run again then.

The recovery targets below are **confirmed**. Aryan's answers of 3 December 2026 were delegated to dev209
([the answers on #496](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/496#issuecomment-7362963417);
[the delegation](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/378#issuecomment-7362878164)).

## Data stores

One row per store. A new data store needs a row here (OPS-05's review checklist).

| Store | Holds | Backed up by |
|---|---|---|
| PostgreSQL (D7) | accounts, organisations, members, workspaces, tasks index, specs documents and co-editing updates (SPC-02 stores its updates here unless its ADR says otherwise), work items, audit log, flags | PITR, daily dump, copies |
| Bucket `objects` (PLT-17) | lasting files: knowledge files (SAG-02), attachments (SPC-17, SAG-05), skill bundles (SAG-03), the rows of test data (OLD-8) | versioning, replication |
| Bucket `exports` (PLT-17) | data exports (OPS-07, 7-day life) and large-file transfers (WEB-14, 1-day life), files that test data is made from (OLD-8, 1-day life) | none (recreated on request; what was uploaded for test data must be gone after a day) |
| Buckets `web-static` and `web-frames` | built web app and frames site | none (rebuilt from the release manifest, OPS-03) |
| Workspace volumes (OPS-11) | config folder, sessions, threads, repository checkout | snapshots, copies |
| Secrets manager and key management (PLT-09, OPS-02) | GitHub App private key, OIDC client secret, data keys | deletion protection, recovery procedure |
| Tofu state (OPS-02 `ops` account) | infrastructure state | versioned bucket |
| Logs, traces, metrics (OPS-04) | telemetry | not backed up; retention only |

## Recovery targets

Confirmed as written in step 2 of #496, for every scenario
([the owner's answers](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/496#issuecomment-7362963417), item 1).

| Scenario | RPO (data loss at most) | RTO (back in service within) |
|---|---|---|
| Rows deleted or corrupted by a bug, a bad migration or an operator | 5 min | 2 h |
| Database primary fails (production runs a standby, OPS-02 `ha = true`) | 0 for committed data with a synchronous standby, else 5 min | 15 min |
| Object in `objects` deleted or overwritten by mistake (not a deletion the person or OPS-07 asked for) | 0 (previous version) | 1 h |
| One workspace volume lost or corrupted | last stop snapshot, or 6 h while running | 30 min |
| Runner host lost | same as one volume | 15 min (OPS-11 reschedules) |
| Region lost | database 1 h, `objects` 1 h, volumes 24 h | 8 h for sign-in, web app, API and Specs; 24 h for every workspace volume |
| Production account compromised or deleted | 24 h | 24 h |
| Organisation deleted by its owner | restorable for 7 days (soft delete, OPS-07), not after | 1 h |

### Accounts and regions

Backups live in a separate account in the backup region, and restore drills run in another isolated account
(the owner's answers, item 2). Each environment's `terraform.tfvars` names its `backup_region`.

| Cloud | Backup account | DR account | Primary region | Backup region |
|---|---|---|---|---|
| AWS (Nexgile's own environments) | `nexgile-backup` (AWS Organizations account) | `nexgile-dr` | `us-east-2` | `us-west-2` |
| GCP | project `nexgile-backup` | project `nexgile-dr` | the environment's | `us-east1` |
| Azure | subscription `nexgile-backup` | subscription `nexgile-dr` | the environment's | `centralus` |
| OCI | compartment `nexgile-backup` | compartment `nexgile-dr` | the environment's | `us-phoenix-1` |

The two people who may read the backup account for a restore are Aryan and dev170, until Aryan names someone else;
every read is logged. Granting them access waits on the accounts (#580 E).

### Each cloud's copies

The parts of steps 3 to 5 that differ by cloud (the owner's answers, item 3):

| | AWS | GCP | Azure | OCI |
|---|---|---|---|---|
| Database copy to the backup region | RDS cross-region automated backups | Cloud SQL cross-region replica | geo-redundant backup storage | backup copy to the backup region |
| Compliance lock for `nexgile-<env>-backups` | S3 Object Lock, compliance mode | locked bucket retention policy | locked time-based immutability | retention rule, locked |
| `objects` replication | S3 replication | a dual- or cross-region copy job | object replication | bucket replication policy |
| Keys and platform secrets in the backup region | multi-Region KMS keys with replicas, Secrets Manager replicas | refused until #580 D | refused until #580 D | refused until #580 D |
| Region-loss RPO of the database | 1 h (RDS copies snapshots and transaction logs as soon as they are ready) | 1 h (the replica follows the primary) | 1 h (Azure gives less than 1 h for a geo-restore) | 24 h: the copy is of the daily backup |

A copy of the database is no use without the keys that wrapped what it holds: PLT-09's organisation keys are wrapped
under the `workspace-secrets` key, and a region loss would take a single-Region key with it. So on AWS every key of the
`kms` module is multi-Region with a replica in the backup region, and every platform secret has a Secrets Manager
replica there ([region-failover.md](../runbooks/region-failover.md)). The other clouds refuse a `replica_region` for
keys and secrets until their conformance accounts (#580 D), rather than leave the keys behind unnoticed.

On OCI the database's region-loss RPO is 24 h rather than 1 h, as step 3 of #496 allows: OCI copies backups, not
transaction logs, and Oracle states that the RPO follows the backup schedule. Every other figure above holds on every
cloud.

A delete of one object version is not replicated on AWS (S3 documents it), so PLT-17's deletion hooks repeat every
delete in the replica (`OBJECT_STORAGE_REPLICA_*`, [object-storage.md](object-storage.md)). That stays the rule on
every cloud, and each cloud's own behaviour is checked when its conformance account exists (#580 D).
`storage.ts check --replication`, after each deploy, reads the copy back: the replication rule, and the replica's
versioning and 35-day rule ([object-storage.md](object-storage.md#the-replica-check---replication)).

## Workspace volumes

platform-api's `backups.volume_snapshots` job (`apps/platform-api/src/backups/volume-snapshots.ts`) runs every 15
minutes on the worker role, once per period across instances (PLT-02), when `BACKUP_VOLUME_SNAPSHOTS=on`
([platform-api.md](platform-api.md)). It goes through OPS-11's `VolumeSnapshots`: the Docker daemon's tar files in
`infra/.data/snapshots/` with `RUNNER_PROVIDER=docker`, OPS-11's hosted provider in staging and production
(`RUNNER_PROVIDER=kubernetes`: VolumeSnapshots of the runners' cluster, which stay in its region, so with that provider
`BACKUP_REGION` is refused and the daily copies wait on the cloud's own snapshot copy;
[runner-hosting.md](runner-hosting.md#the-kubernetes-binding-ops-11-m2)).

| When | Keep |
|---|---|
| each stop (an idle stop or a manual one), once per stop | last 3 |
| every 6 h while running | last 4 |
| daily, for volumes that changed (a snapshot newer than their newest copy) | last 7, copied to `BACKUP_REGION` |

- A running workspace gets its scheduled snapshot when its newest snapshot is 6 h old (6 h after it started when it
  has none). A stopped one gets a stop snapshot when its newest stop snapshot is older than the stop.
- Snapshots carry the tags `nexgile:workspace-id`, `nexgile:org-id` and `nexgile:reason`. `manual` snapshots are never
  pruned. Deleted workspaces get nothing; OPS-07's deletion removes their snapshots and copies.
- Snapshots of a running volume are crash consistent. Asking the runner to flush its session store first waits for a
  `flush` call from RUN-08 (Proposed in the issue); the drill checks that restored sessions open.
- A provider call is tried 4 times (1, 2 and 4 s apart) unless the error is final (`invalid`, `not_found`, `exists`).
  Then `backup_failures_total{kind}` counts it (`volume`, `volume_copy`, `volume_prune`) and `backup.snapshot.failed`
  is logged with the organisation and workspace ids, the operation, the provider's error code and the attempt; the
  cycle goes on with the other workspaces, and a failed prune is done by a later cycle.
- After each cycle, `backup_volumes_overdue` is the number of running workspaces without a snapshot in 7 h, and
  `backup_copies_overdue` the number of workspaces with a snapshot older than 26 h that no copy in the backup region
  covers (both alerts open tickets); `backup.snapshot.cycle` logs the counts.
- Eight workspaces are handled at once: 500 volumes at 100 ms a provider call take about 20 s.

## The daily dump

`infra/dr/dump-job.ts`, in its own image `infra/Dockerfile.backup` (the official PostgreSQL 16 image by digest,
the Bun binary of the other images, and the job bundled into one file; no server, so its `HEALTHCHECK` follows a
heartbeat the job writes every 10 s). It runs once a day, at 02:00 UTC, as OpenTofu's `scheduled-job`, and:

1. checks, as the dump role, that every table with row-level security has the `backup_read` policy (a table without
   it would be dumped short and pg_dump would still succeed);
2. runs `pg_dump --format=custom --enable-row-security` as `nexgile_backup`, the read-only role of migration 0081
   ([database.md](database.md#roles)), with the connection in `PG*` variables so the password is never on a command
   line;
3. only after pg_dump exits 0 and the file is a custom-format archive, uploads it to the backup bucket as
   `dumps/<yyyy>/<mm>/<dd>/<database>-<yyyymmddThhmmssZ>.dump`, in 64 MiB parts each with its SHA-256 (S3 Object Lock
   needs a checksum on every write), with the whole file's SHA-256 in the metadata `sha256`. A failed upload is
   aborted, so the bucket never holds part of a dump;
4. pushes `backup_last_success_timestamp{kind="dump"}` and `backup_size_bytes{kind="dump"}` after a stored dump, or
   `backup_failures_total{kind="dump"}` after a failure, over OTLP (`service.name` `nexgile-backup`), and logs
   `backup.dump.done` or `backup.dump.failed` (with the stage, `check`, `dump` or `upload`, and a reason code).

It exits 0 when the dump is stored, 1 when it is not, 2 when a setting is wrong. Its local file is removed either way.

| Setting | Value |
|---|---|
| `NEXGILE_ENV` | `development`, `test`, `staging` or `production` |
| `DATABASE_BACKUP_URL` | the dump role's URL (a secret); `sslmode=require` or `verify-full` in staging and production |
| `BACKUP_BUCKET` | `nexgile-<env>-backups` in the backup account |
| `BACKUP_S3_ENDPOINT`, `BACKUP_S3_REGION`, `BACKUP_S3_FORCE_PATH_STYLE` | the S3 endpoint (empty for AWS's own), its region (the backup region), path-style addressing (`true` locally) |
| `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` | both or neither; empty in AWS, where the job's role writes |
| `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS` | the environment's collector; required in staging and production, because the alerts read what it receives |
| `BACKUP_WORK_DIR` | where the dump is written before the upload (default the system's temporary folder) |
| `BACKUP_DUMP_TIMEOUT_MINUTES` | pg_dump is stopped after this long, and the run fails (default 120) |

The role that writes in staging and production may put objects and nothing else: it can neither read, list nor delete
them, and the bucket's Object Lock in compliance mode refuses a delete of a version from anyone, the operators
included, until its 35 days have passed.

**The image in the pipeline.** `cloud-ci.yml` builds and checks the backup image like the other two (its rules, the 1,002 MB budget, the Trivy gate, the SBOM), and
`cloud-deploy.yml` builds, scans, pushes, signs and attests it with them. Each release manifest names it by digest
(`images.backup`); the deploy verifies its signature, and the promotion copies it to production's registry with its
signature, like platform-api's. Each environment's `backups.image` (`terraform.tfvars`) is that digest, from the
staging registry in staging and from the promoted copy in production; it is set by hand at the first apply, like
`api.image` (#580 A).

**Locally**, the `backup-bucket` seed makes `nexgile-dev-backups` with Object Lock (compliance mode for 1 day, so the
disk does not fill), and `infra/dev/s3/s3.json`'s identity `backup-writer` (key `nexgile-backup`) may only write to
it. `db:migrate` lets `nexgile_backup` log in with the local password. Build the image and run it once:

```sh
docker build -f infra/Dockerfile.backup -t nexgile/backup:dev .
docker run --rm --network host -e NEXGILE_ENV=development \
  -e DATABASE_BACKUP_URL=postgres://nexgile_backup:nexgile-dev@127.0.0.1:5442/nexgile \
  -e BACKUP_BUCKET=nexgile-dev-backups -e BACKUP_S3_ENDPOINT=http://127.0.0.1:9500 -e BACKUP_S3_FORCE_PATH_STYLE=true \
  -e BACKUP_S3_ACCESS_KEY_ID=nexgile-backup -e BACKUP_S3_SECRET_ACCESS_KEY=nexgile-dev-backup-s3 \
  nexgile/backup:dev
```

On 10 December 2026 that stored an 822,026-byte dump in 0.7 s. `backup-writer` was refused reading, listing and deleting
it (403), the stack's admin key was refused deleting the version, with `BypassGovernanceRetention` too (403), and the
dump, downloaded with the admin key (SHA-256 equal to the metadata), restored into a new database whose row counts
matched the source in every table (`verify-db.ts --source`): the read-only role with `backup_read` dumps every row.

## Restore tools

`infra/dr/`, one adapter per hosting provider behind `DrProvider` (`infra/dr/provider.ts`), so the commands are the
same in every environment. `--env local` uses `providers/local.ts` on OPS-01's local stack (`bun run cloud:dev`);
staging and production use `providers/aws.ts` (D2) with the operator's own AWS session (`DR_REGION`, default
`us-east-2`; `BACKUP_REGION`, default `us-west-2`): `--to` restores the RDS instance into a new one,
`nexgile-<env>-<target>`, in the source's network, never public, tagged `nexgile:dr-restore`; `--from-dump` restores a
dump of the backup account on the server of `DR_RESTORE_SERVER_URL`; `--cleanup` deletes only an instance with that
tag. A volume restore there waits on OPS-11 M2's hosted snapshots and says so. Every command
exits 0 when done, 1 when refused or failed (nothing left half-made), 2 on wrong usage, and never prints a connection
URL with its user or password.

| Command | What it does |
|---|---|
| `bun infra/dr/restore-db.ts --env <env> --to <ISO time> --target <name>` | Point-in-time restore into a new database. Prints when the last transaction it holds committed. Locally from the stack's base backups and WAL archive ([below](#point-in-time-recovery-on-the-local-stack)) |
| `bun infra/dr/restore-db.ts --env <env> --list` | The backups, and the times a `--to` restore can reach |
| `bun infra/dr/backup-db.ts --env local [--keep-days <days>]` | Take a base backup of the local stack's PostgreSQL, then keep 14 days (or `--keep-days`) of base backups and WAL |
| `bun infra/dr/restore-db.ts --env <env> --from-dump <latest\|file\|key> --target <name>` | Restore a dump into a new database. Locally `latest` first writes a fresh dump of `nexgile` to `infra/.data/dr/` |
| `bun infra/dr/restore-db.ts --env local --cleanup [--target <name>]` | Drop a database a restore made (default `drill`); refuses one without the restore mark |
| `bun infra/dr/verify-db.ts --endpoint <url> [--source <url>] [--release <sha>] [--smoke-env <file> \| --no-smoke]` | Check a restored database (below) |
| `bun infra/dr/after-restore.ts --replaced <url> --restored <url> --since <ISO time> [--apply]` | Bring a restored copy up to what the world knows before it takes the database's place: ended rights, switches, running workspaces, money, the audit log ([the runbook](../runbooks/restore-database.md#switch-over)). Changes nothing without `--apply` |
| `bun infra/dr/restore-volume.ts --env <env> --workspace <id> --snapshot <id\|latest>` | Restore a snapshot of the workspace (`latest`: its newest) as its volume, never over one that exists: through OPS-11's `VolumeSnapshots` (locally the stack's Docker snapshots; a workspace without them gets a folder copy in `infra/.data/dr/restored/<workspace>`) |
| `bun infra/dr/restore-volume.ts --env <env> --list`, `--env local --take <folder>` | List volume snapshots, locally also the ones platform-api took, each with its workspace and why it was taken; take a local one of a folder in `infra/.data/` (drills) |
| `bun infra/dr/restore-object.ts --env <env> --bucket objects --key orgs/<orgId>/<class>/<objectId> --version <id>` | Copy an earlier version of an object over the current one |

Rules every restore keeps:

- **A new target only.** A database restore refuses a target that exists, the platform's own databases (`nexgile`,
  `postgres`, the templates) and the test databases, and names that are not a plain identifier. A failed restore drops
  what it made. A restored database carries the comment `nexgile-dr-restore`; `--cleanup` drops nothing else. A volume
  restore refuses a workspace that already has a restored volume.
- **Locally,** `pg_dump` and `pg_restore` run inside the stack's `postgres` container (`docker compose -f
  infra/compose.yaml -p nexgile-dev exec -T postgres ...`), so the host needs no PostgreSQL client. A dump is checked to
  be a custom-format archive before it is kept or restored; a `pg_dump` that fails leaves no file. A local volume
  snapshot is a copy of the folder; links are copied as links, never followed.
- **Never what a person deleted.** `restore-object.ts` reads the object's `objects` row (PLT-17) first: a row that is
  gone or `deleting` means "deleted on request; not restored" (exit 1), and another state than `ready` is refused too.
  A database without the `objects` table (one older than PLT-17's migration 0016) refuses every object restore that
  way, because nothing there can tell a mistake from a deletion. The local S3 server keeps versions (SeaweedFS, set up
  by the object-storage seed), so the copy itself works locally, also after a delete marker.

### verify-db checks

One line per check, `ok` or `FAIL`. Read only, as the operator role (locally the stack's `nexgile` user); every check
is a count, a name or the smoke start, never customer content.

| Check | Passes when |
|---|---|
| `migrations` | the latest applied migration (`schema_migrations`) is the newest file in `packages/db/migrations/` of the release (`--release <sha>`, read with git; the working copy by default), and every applied file is unchanged |
| `tables` | every table of `infra/dr/tables.json` exists, and every table in the database is listed there |
| `rows` | every table the list does not mark `optional` has rows |
| `extensions` | the database has `citext`, and with `--source` every extension the source has; a missing pgvector alone is only reported ([database.md](database.md#backups-and-restores)) |
| `foreign keys` | no row points at a row that is not there (one `not exists` per foreign key, multi-column keys included) |
| `row counts` | with `--source`: every table's count is within 1% of the source's, except the tables marked `"counts": false` |
| `smoke` | platform-api, started against the restored database with `PLATFORM_ROLE=api` on ports 4198 and 4199 and the environment of `--smoke-env` (default `infra/.env.local`), answers `GET /readyz` with 200; refused when a port is taken |

What `after-restore.ts` takes, and of which table, stands in `infra/dr/after-restore-rules.ts`. A migration that adds a table
which lets somebody in or holds a key fails its test until the table has a rule there, or a reason in `NOT_TAKEN`.

`infra/dr/tables.json` lists every table of the platform database as `{ "<table>": { "optional": boolean, "counts":
false } }`, with `counts` only where it is false. `"counts": false` marks a queue, cache or lock table whose rows come
and go on their own within minutes, so a copy from another moment differs from the source without anything being lost
(`jobs` gains about 30 rows a minute on an idle local stack): `jobs`, `rate_limit_windows`, `idempotency_keys`,
`gateway_connections`, `spec_collab_tickets`, `oauth_requests`, `oauth_codes`, `oauth_device_codes`, `sign_in_attempts`, `email_sign_in_codes`,
`automation_debounce`, `automation_case_debounce`, `email_outbox`, `git_install_attempts`, `sso_saml_assertions` and `audit_export_locks`. The
`row counts` line says how many it left out. A table that holds what people made never gets the flag.
`infra/dr/__tests__/tables-list.test.ts` reads every migration and fails when a migration adds a table the file does not
list, or the file lists a table no migration leaves; a new table therefore needs a row in the same commit. The tables
that must never be empty after a restore are `schema_migrations`, `organizations`, `users`, `user_identities`,
`memberships`, `audit_events`, `audit_chain_heads`, `signing_keys`, `jobs` and `runner_capacity` (its one row from
migration 0022 on; without it every start is refused, OPS-13).

### Point-in-time recovery on the local stack

The stack's PostgreSQL archives its WAL the way the cloud databases keep their transaction logs, so `--to` works
locally too (infra/compose.yaml, `infra/dr/providers/local-pitr.ts`):

- Every WAL segment is archived, gzipped, to the `pgbackup` volume (`wal/`), at the latest 5 minutes after it was
  written (`archive_timeout = 300`, the 5-minute RPO of the first scenario). It starts with the first base backup:
  before one, a segment is of no use and is not kept, so a stack nobody backs up does not fill the disk.
- `bun infra/dr/backup-db.ts --env local` takes a base backup (`pg_basebackup` inside the stack's container, with the
  WAL it needs) into the volume's `base/<id>/`, and prunes to 14 days. A restore can reach any time from the end of
  the oldest kept base backup to now. The archive grows with everything that is written until the next base backup
  (or `--prune-only`) prunes it.
- `restore-db.ts --to` first commits one transaction and closes and archives the current WAL file, so the archive holds
  everything up to now. It starts a throwaway PostgreSQL container from the newest base backup that ended before the
  time: the stack's image, no network, the volume read-only, archiving off. That container replays the archive up to
  the time and is promoted; its platform database is dumped and restored into the new target database like a dump,
  and the container is removed. The target's restore mark names the time and the base backup.
- A time in the future, a time before the oldest base backup ended, a stack whose PostgreSQL does not archive (one
  started from an older checkout) and a WAL file that is not archived within a minute are refused, with nothing
  changed.

### A local restore drill

With the local stack running (`bun run cloud:dev`), from a dump:

```bash
bun infra/dr/restore-db.ts --env local --from-dump latest --target drill
```

```bash
bun infra/dr/verify-db.ts --endpoint "postgres://nexgile:<password>@127.0.0.1:5442/drill" --source "postgres://nexgile:<password>@127.0.0.1:5442/nexgile"
```

```bash
bun infra/dr/restore-db.ts --env local --cleanup --target drill
```

To a time, from the WAL archive (a base backup must have ended before that time):

```bash
bun infra/dr/backup-db.ts --env local
bun infra/dr/restore-db.ts --env local --to 2026-12-10T14:00:00Z --target drill
```

The password is the stack's (`infra/.env.local`); the tools print the URLs without it. To bring back rows deleted by
mistake, restore into a new database as above and copy the rows back from it
(the `restore-database.md` runbook has the steps).

## The weekly drill

Staging restores itself every week and checks the copy, so the restore is known to work and to fit its RTO (step 10).
The workflow `dr-drill.yml` runs on Mondays at 04:00 UTC
and by hand, once the repository variable `NEXGILE_DR_DRILL` is `on`; `NEXGILE_DR_DRILL_ROLE_ARN` and
`NEXGILE_DR_DRILL_JOB` come from `tofu output -json backup_jobs` of `envs/staging`:

1. It signs in to staging with the OIDC role `nexgile-staging-dr-drill` (`ci-access`'s `dr_drill_permissions`): it may
   describe the database, restore it into `nexgile-staging-drill-*` and delete only an instance tagged `nexgile:drill`.
   It cannot read a secret, and production has no such role.
2. `restore-db.ts --env staging --to <now minus 5 minutes> --target drill_<yyyymmddhhmm>` restores the database, times
   it, and prints how far the backups lagged when it started (RDS's latest restorable time): the RPO of a loss at that
   moment, which the 5-minute target is measured against.
3. It starts the `dr-drill` scheduled job (`bun /app/drill.js` in the backup image, inside the database's network, as
   the read-only role `nexgile_backup`) with the copy's host, the target and the timings. The job runs `verify-db.ts`'s
   checks (migrations, tables, rows, foreign keys; no smoke start, no customer content), pushes
   `dr_restore_seconds{kind="pitr"}` and `dr_drill_last_success_timestamp`, or `dr_drill_failures_total`, and logs
   `dr.restore.done` or `dr.drill.failed`.
4. `restore-db.ts --cleanup` deletes the copy, whatever the result. `infra/dr/cleanup-drill.ts` deletes any
   `nexgile:drill` instance or snapshot older than 24 h that a failed run left (`--dry-run` lists them); the workflow
   runs it after each drill.

### The DR account's clean-up

A production drill's copy in the DR account (`nexgile-dr`) carries `nexgile:drill` = `true` and lives at most 24 hours
(the privacy rule: drills never keep customer data). `infra/tofu/envs/dr` holds what deletes it: the role
`nexgile-dr-drill-cleanup`, which trusts only GitHub Actions jobs in the GitHub environment `dr-cleanup` of this
repository. It may list the account's database instances and manual snapshots and delete only those tagged
`nexgile:drill` = `true`; it is denied tagging (so it cannot mark anything else as a drill), creating, restoring,
copying or sharing a database or snapshot, and reading a dump, a secret or a key. An incident's restore (tagged
`nexgile:dr-restore` only) stays until a person deletes it.

The workflow `dr-cleanup.yml` runs `cleanup-drill.ts --max-age-hours 24` every hour with that role,
once the repository variable `NEXGILE_DR_CLEANUP` is `on`; `NEXGILE_DR_CLEANUP_ROLE_ARN` comes from
`tofu output -json cleanup` of `envs/dr`. Applying `envs/dr` waits on the account (#580 A), and the drills' network
and the operators who restore into it on the account and the people (#580 A, E).

The alerts read those metrics ([backups.md](../runbooks/backups.md)): no passing drill in 8 days, a failed drill, a
restore over 2 h. Each drill is added to the [drill log](../runbooks/dr-drill-log.md).

## Alerts

`infra/observability/alerts/backups.yaml`, with promtool tests: `BackupDumpLate` (26 h, ticket), `BackupDumpMissing`
(50 h or never, page), `BackupBucketUnprotected` (page), `BackupVolumesOverdue` and `BackupCopiesOverdue` (tickets),
`DrDrillOverdue`, `DrDrillFailed` and `DrRestoreOverTarget` (tickets). What to do for each is in
[the backups runbook](../runbooks/backups.md).

## Tests

- `infra/dr/__tests__/restore-db.test.ts`, `restore-commands.test.ts`, `tables-list.test.ts`: the commands' rules with
  fake providers and runners, and the local adapter's files (in `bun test`).
- `infra/dr/__tests__/verify-db.integration.ts`, `restore-object.integration.ts`: real databases broken one way each,
  and the `objects` row check (in `bun run test:platform`).
- `infra/dr/__tests__/dump-job.test.ts`: the dump job with a fake `pg_dump` (one that exits 1 half-way uploads nothing
  and pushes no `last_success_timestamp`), a fake store and collector; `infra/dr/__tests__/local-pitr.test.ts`: base
  backups, the window and the restore container with a fake runner; `infra/tests/backup-image.test.ts`: the image's
  Dockerfile under the release rules (and, with `NEXGILE_IMAGE_TESTS=1`, the built image);
  `infra/dev/seed/__tests__/backup-bucket.test.ts`: the local backup bucket; `scripts/__tests__/bootstrap-roles.test.ts`
  and `packages/db/test/migrate.integration.ts`: the dump role and the `backup_read` rule.
- `infra/dr/__tests__/aws-provider.test.ts`, `drill.test.ts`, `cleanup-drill.test.ts`: the AWS adapter, the drill's
  check and the clean-up against fake AWS clients; `infra/observability/alerts/tests/backups.test.yaml`: the alerts
  under promtool; the OpenTofu modules' and environments' `tofu test` runs: the copies, the replicas, the backup
  account, the scheduled jobs and the DR account's clean-up role (`envs/dr`: it trusts only `dr-cleanup` and deletes
  only what is tagged `nexgile:drill`).
- `apps/platform-api/src/backups/__tests__/volume-snapshots.test.ts`: thirty simulated days of 15-minute cycles with a
  fake provider and clock, failures and backoff, 500 volumes, copies overdue; `apps/platform-api/test/volume-snapshots.integration.ts`:
  the workspace list across organisations and one job run.
