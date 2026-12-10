---
owner: PLT-17
last_reviewed: 2026-12-03
alerts: []
---
# Object storage: bucket checks, stuck uploads, quota disputes and restores

Status: Draft (OPS-09, #407), from PLT-17's [object-storage.md](../cloud/object-storage.md). Started by people: a
failed `storage.ts check` after a deploy, an upload that never finishes, a customer who disputes their storage use, or
a file deleted or overwritten by mistake. OPS-04 alerts on `storage_errors_total` above 1% of operations
([object-storage.md](../cloud/object-storage.md#logs-metrics-and-audit)).

Files people upload (attachments, avatars, imports) and files the service makes (exports) are objects in two buckets,
`objects` (versioned) and `exports`. Each object has a row in `objects` with its state: `pending` (the browser has a
signed URL), `verifying` (the browser said it finished; `storage.verify` checks its size, type and SHA-256), `ready`,
`rejected` or `deleting`. Commands run from `apps/platform-api` with the deployment's environment, or with
`--env-file=../../infra/.env.local` before the script path against the local stack.

## When to use it

- `bun scripts/storage.ts check` exits 1 (OPS-03 runs it after each staging and production deploy).
- A person's upload never finishes, or fails after its bytes were sent.
- A person says their storage use is wrong, or they get "storage full" (402 `quota_exceeded`) and do not believe it.
- A file was deleted or overwritten by mistake (not on purpose by the person, and not by an OPS-07 deletion request).

## `storage.ts check` fails

Each `error` line names the bucket and the setting ([object-storage.md](../cloud/object-storage.md#bucket-settings-and-their-check)
has the expected values):

- `exists`: the bucket name, endpoint or credentials of the deployment are wrong (OPS-02's values).
- `versioning`, `public_access_block`, `anonymous_access`, `encryption`, `lifecycle`, `cors`: someone changed the
  bucket outside OPS-02's infrastructure code, or the code has not been applied. Re-apply OPS-02's configuration; do
  not fix it by hand in the console, or the next apply undoes it.
- With `--replication` (OPS-06): `replication` on `objects` means the copy in the backup region is not being made, or
  not for every object; the replica's `versioning` or `lifecycle` means it would keep too little or too much. Re-apply
  OPS-02's configuration (`object-storage`'s `replica_region`); an unset `OBJECT_STORAGE_REPLICA_BUCKET` is the
  deployment's value (the module's `replica` output). Until it is fixed a region loss can lose recent files:
  [backups.md](backups.md).
- `anonymous_access` failing (an anonymous read works) is a possible data exposure: SEV2,
  [security-incident.md](security-incident.md), and block public access first.

## An upload that does not finish

1. Ask for the object id (in the browser's network panel, or the request id of the error), or find it:
   `select id, state, class, size_bytes, created_at, ready_at from objects where org_id = '<org id>' order by created_at desc limit 20`.
2. By state:
   - `pending` for more than a few minutes: the browser's PUT did not reach the store, or its `complete` call failed.
     The signed URL lives 15 minutes; the sweep removes a `pending` row after an hour. The person uploads again.
     Many at once: the bucket's `cors` setting (the browser's console shows a CORS error), so run the check.
   - `verifying`: `storage.verify` has not decided. Look at its job
     (`select status, attempts, last_error from jobs where dedupe_key = 'storage.verify:<object id>'`) and at
     `storage_operation_failed` lines: a store that does not answer fails the attempt and the job retries. After 2
     hours the sweep rejects it with `verify_timeout`.
   - `rejected`: the `object.rejected` audit row has the reason. `size_mismatch`, `type_mismatch`, `checksum_mismatch`
     mean the bytes that arrived differ from what the browser announced (a proxy that rewrites uploads, a browser
     extension); `missing` that nothing arrived. The person uploads again; many at once is a bug for the PLT-17 owner.

## A quota dispute

1. Read the organisation's use as the quota counts it, and by class:

   ```sql
   select bytes, updated_at from storage_usage where org_id = '<org id>';
   select class, state, count(*), sum(size_bytes) from objects where org_id = '<org id>' and state in ('pending', 'verifying', 'ready') group by 1, 2;
   ```

2. `pending` and `verifying` bytes count until they end; an upload abandoned mid-way frees its bytes within an hour.
   The daily `storage.usage` job recounts every organisation and corrects a counter that drifted (`storage_usage_drift`
   in the logs, with both numbers).
3. If the counter is wrong now and the person cannot wait for the daily job, tell the PLT-17 owner; do not edit
   `storage_usage` by hand.
4. The limit itself is the plan's `storage.bytes.max` ([usage-and-quotas.md](../cloud/usage-and-quotas.md)): a higher
   limit is a plan change, not a support action.

## Restoring an object deleted or overwritten by mistake

Only for a mistake of ours or of a tool, never for something the person or an OPS-07 deletion request deleted on
purpose: `restore-object.ts` refuses those itself. Non-current versions are kept 35 days.

1. Find the object's key (`orgs/<org id>/<class>/<object id>`) and its versions in the `objects` bucket (the provider's
   console or CLI, `list-object-versions` with the key as prefix).
2. Copy the earlier version over the current one:
   `bun infra/dr/restore-object.ts --env <env> --bucket objects --key orgs/<orgId>/<class>/<objectId> --version <id>`
   ([backups.md](../cloud/backups.md#restore-tools)). It exits 1, changing nothing, when the row says the object was
   deleted on request or is not `ready`.
3. Record the restore in the ticket (the audit log has no restore row).

## When to escalate

- `storage_errors_total` above 1% for 10 minutes, or the check fails after a deploy: page the PLT-17 owner (and the
  OPS-02 owner for bucket settings).
- An anonymous read of a bucket works: SEV2, the security owner.
- Objects `rejected` with `checksum_mismatch` for many organisations: page the PLT-17 owner.
