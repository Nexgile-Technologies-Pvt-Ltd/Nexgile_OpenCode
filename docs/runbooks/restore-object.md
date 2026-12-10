---
owner: OPS-06
last_reviewed: 2026-12-10
alerts: []
---
# Restore an object version

Status: Draft (OPS-06, #496). Bringing back a file in the `objects` bucket (knowledge files, attachments, skill
bundles) that a bug or a tool deleted or overwrote: RPO 0 (the previous version), RTO 1 h. The bucket keeps every
version for 35 days, and a copy in the backup region ([docs/cloud/backups.md](../cloud/backups.md)).

## When to use it

- A person reports a file that changed or vanished without anyone deleting it, and the `objects` row is still `ready`.
- A bug wrote bad bytes over objects (the row's `sha256` no longer matches what is stored).
- The monthly object drill (launch gate G21), on a test object in staging.

**Never** for something a person, an organisation owner or an OPS-07 deletion request deleted: the tool refuses those
itself ("deleted on request; not restored", exit 1), and that refusal is the rule, not a bug to work around. PLT-17's
day-to-day object questions (stuck uploads, quotas) are in [object-storage.md](object-storage.md).

## Steps

1. **Find the key and the version.** The key is `orgs/<org id>/<class>/<object id>`, from the `objects` row
   (`select id, org_id, class, state, sha256 from objects where id = '<object id>'`). List its versions and pick the
   last one written before the mistake:

   ```sh
   aws s3api list-object-versions --bucket nexgile-<env>-objects --prefix orgs/<org id>/<class>/<object id>
   ```

2. **Restore.** It reads the row first (a row that is gone, `deleting` or not `ready` is refused), then copies the
   version over the current object, so every version is kept and the restore can itself be undone:

   ```sh
   bun infra/dr/restore-object.ts --env <env> --bucket objects --key orgs/<org id>/<class>/<object id> --version <version id> --database <operator URL, read only>
   ```

   `--database` is the database the row is read from (the operator's read-only URL); locally it defaults to the stack's.
3. **Check it.** The restored object's SHA-256 must equal the row's `sha256` (or the original's, for a drill):

   ```sh
   aws s3api get-object --bucket nexgile-<env>-objects --key orgs/<org id>/<class>/<object id> restored.bin && sha256sum restored.bin
   ```

   Delete `restored.bin` afterwards; do not open it (customer content).
4. **Record it** in the ticket, or in [dr-drill-log.md](dr-drill-log.md) for the drill (the audit log has no restore
   row).

If the version is gone from the bucket (more than 35 days, or the bucket itself lost), the copy in the backup region
has the same key: restore from `OBJECT_STORAGE_REPLICA_BUCKET` the same way, with that bucket's name in `--bucket`.

## When to escalate

- The version needed is older than 35 days, or neither bucket has it: tell the person it cannot be restored, and the
  owner of OPS-06.
- Many objects of many organisations overwritten at once: a bug, not one mistake. Stop the writer (its kill switch,
  [kill-switches.md](kill-switches.md)) and page the owner of PLT-17 before restoring in bulk.
