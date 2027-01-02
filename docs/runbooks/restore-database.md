---
owner: OPS-06
last_reviewed: 2027-01-02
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
     deleted on request since the time restored (`deletion_requests`), nor of a knowledge file that was removed since
     (`knowledge_removals`). Delete `rows.csv` afterwards.
   - **Switch over** (corruption across the database): [below](#switch-over). The copy takes the database's place, and
     with it everything that happened since the time restored is gone from the database, but not from the world.
6. **Clean up.** Drop the copy when nothing needs it any more:

   ```sh
   bun infra/dr/restore-db.ts --env production --cleanup --target incident_1234
   ```

   It deletes only an instance a restore made (the `nexgile:dr-restore` tag). A drill's copy is also deleted by the
   clean-up after 24 h.

**Locally** the same commands work with `--env local` on `bun run cloud:dev`'s stack (backups.md's local drill).

## Switch over

The database goes back by minutes, or by up to a day where there is only a daily dump. The rest does not: workspaces
that were started in that time still run and work, emails are sent, money is spent, and somebody who was removed stays
away only if the copy knows it. So the copy is brought up to what the world knows **before** it is used, and
platform-api stands still in between.

1. **Stop platform-api**, all of it, with the jobs (desired count 0; on Fly.io stop every Machine of the service). Kill
   switches are not enough: they are rows of the same database, so the copy has them as they were then. Workspaces go on
   working meanwhile; what they have to tell the platform they tell it later.
2. **Restore** to the last good time as above. Wait until nobody but you is connected to the database that is replaced.
3. **Look at what the copy misses.** It prints one line for each table, with counts and never a row's content, and changes
   nothing:

   ```sh
   bun infra/dr/after-restore.ts --replaced "<URL of the database that is replaced>" --restored "<URL of the copy>" --since <the time restored to>
   ```

   Both URLs are the operator's. Both databases must be of the same release: migrate the copy first if a deploy came in
   between. Go through the list with the reviewer and ask of each line: **is this the damage itself?** A table whose rows
   were deleted or changed wrongly is left out with `--except <table>`, a whole group with `--without <group>`:

   | Group | What it takes from the replaced database |
   |---|---|
   | `switches` | kill switches and the settings of the platform, as they were last |
   | `keys` | keys of organisations and workspaces, and signing keys: without them, what was encrypted or signed since cannot be read |
   | `taken` | what was taken from people: members and guests who were removed, lower roles, ended sign-ins, API tokens, links, shared chats, computers and machines, requests to delete somebody's data |
   | `rules` | the rules and limits of the organisations, as they were last |
   | `world` | workspaces and their runners, the tasks and threads that came from outside and the keys with which a program may ask for them again, messages and emails that were sent, when a schedule runs next, sign-ins that a host renewed |
   | `money` | what was spent and billed |
   | `record` | the audit log, each row in its place of the chain |
   | `given` | only with `--with given`: new accounts, memberships, higher roles, tokens. Leave it out while an attacker may have given them |

   A table that would lose many rows stops the command until it is named, in `--agree` (they were deleted rightly) or in
   `--except`. "Left out" are rows whose owner or repository was made since; `--with given` brings most of them. At the end
   stands what else was made since, by table: the work that people have to do again.
4. **Do it:** the same command with `--apply`, in one transaction. When it fails, the copy is as before. Then check the
   copy again (`verify-db.ts`, step 4 above).
5. **Let the copy take the place.** On AWS, rename the instances, so that the copy has the name and the endpoint which the
   `DATABASE_*` secrets point at:

   ```sh
   aws rds modify-db-instance --db-instance-identifier nexgile-production --new-db-instance-identifier nexgile-production-broken --apply-immediately
   aws rds modify-db-instance --db-instance-identifier nexgile-production-incident-1234 --new-db-instance-identifier nexgile-production --apply-immediately
   ```

   Then bring OpenTofu's state to the new instance (`tofu state rm module.postgres.aws_db_instance.this` and
   `tofu import module.postgres.aws_db_instance.this nexgile-production` in `infra/tofu/envs/production`), and
   `tofu apply`: it turns the standby, deletion protection and the backups back on. Where both are databases of one server
   (Fly.io, the local stack), rename the databases instead. It is refused while anybody is connected, and platform-api lets
   go of its connections a few seconds after it was told to stop:

   ```sql
   alter database nexgile rename to nexgile_broken;
   alter database incident_1234 rename to nexgile;
   ```

6. **Before the start**, knowledge files that had to be deleted since the time restored are back:
   [do their deletion again](backups.md#a-restore-brings-deleted-files-back).
7. **Start platform-api** and look for half an hour:
   - `runner_crashed` and `runner_orphan_removed` in the log, a few at most. A runner that the database does not know is
     stopped with the time to write down its work, and the workspace starts again on the same disk. One that the platform
     refuses for ten minutes ends by itself. Nothing on a workspace's disk is lost.
   - `email_outbox` and the chat programs: nothing is sent a second time.
   - `cd apps/platform-api && bun scripts/audit.ts verify --all` finds no broken chain.
8. **Tell people** ([comms-templates.md](comms-templates.md)) which time is missing and what they have to do again: the
   list at the end of step 3, by organisation. Only they can give rights again that were given in that time, write again
   what they wrote on pages of the platform, and press the button of a chat message that belongs to something lost.
9. Keep the replaced database until the incident is closed, then delete it with a final snapshot.

**When the replaced database cannot be read any more** there is nothing to take over, and this is left to do by hand:

- **Look at the kill switches** before people come back (`bun run admin flags list`): they stand as they did at the time
  restored to, and what was switched off since is on again. The `flags.changed` lines of the log say which.
- **Ask the organisations' owners** to look through their people, API tokens and shared links: whoever was removed in the
  lost time is a member again. `member.removed`, `api_token.revoked` and the other actions are in the copy of the audit
  log that an organisation sends to a system of its own.
- Workspaces look after themselves, as in step 7, but one that was **made** in the lost time is unknown: its runner goes
  after an hour, its disk stays at the host and costs money. Compare the host's volumes with the table `workspaces`, and
  keep a disk until its owner has said what was on it.
- Sign-ins that a host renewed in that time may be refused: the connection says so, and somebody signs in again.

## When to escalate

- The window does not reach the time needed, or `verify-db.ts` fails on a copy: page the owner of OPS-06.
- A switch-over of production: a SEV1, with the incident commander's go ahead before step 5.
- Rows of a person or organisation deleted on request would come back: stop, and ask the owner of OPS-07.
