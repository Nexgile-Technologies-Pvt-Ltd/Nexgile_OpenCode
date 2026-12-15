---
owner: PLT-10
last_reviewed: 2026-12-10
alerts: [AuditChainBroken, AuditSealLag, AuditUnsealedRows, AuditChainBrokenLine]
---
# Audit chain broken, and audit rows not sealed

Status: Draft (OPS-04 M2, #463, for PLT-10). Alerts: `AuditChainBroken` and `AuditUnsealedRows` (page) and
`AuditSealLag` (ticket) in `infra/observability/alerts/platform.yaml`; `AuditChainBrokenLine` (page) in
`infra/observability/alerts/logs/platform-logs.yaml`. How the chain works is
[docs/cloud/audit-log.md](../cloud/audit-log.md#the-hash-chain).

## What it means

**A broken chain** (`AuditChainBroken`, from `audit_chain_verify_failures_total`; `AuditChainBrokenLine`, from the
`audit.chain_broken` log line, which reaches the log store even when metrics do not): the `audit.verify` job
recomputed a chain's hashes and one did not match. A sealed audit row was changed, deleted or reordered, or an anchor
no longer matches its row. The database refuses such changes for every role (the `audit_events_guard` trigger), so
this means someone with superuser rights changed rows, or a restore brought back rows that do not fit. Customers see
nothing, but their audit log can no longer be shown to be complete: treat it as a possible intrusion until shown
otherwise.

**Rows not sealed** (`AuditUnsealedRows`, more than 100,000 waiting; `AuditSealLag`, p99 over 60 s): the `audit.seal`
job (every 2 s, in the worker role) is not keeping up or not running. Rows are written and kept; they get their place
in the chain late. Audit exports and "Verify" leave out rows not yet sealed.

### Audit sealing

`AuditSealLag` alone (a ticket) is usually load: a burst of audited actions, or a slow database. With
`AuditUnsealedRows` too, the sealer is stuck.

## Dashboard

The service overview's audit row. In Explore:

- `max(audit_unsealed_rows)`; `histogram_quantile(0.99, sum by (le) (rate(audit_seal_lag_seconds_bucket[10m])))`.
- `sum(increase(audit_chain_verify_failures_total[1d]))`.
- Logs: `{service_name="nexgile-platform-api"} | event="audit.chain_broken"` (chain id, seq, reason) and the
  `audit.anchor` lines, the independent copies of each chain head.
- Sealing progress, through the system connection: `select chain_id, seq, updated_at from audit_chain_heads order by
  updated_at desc limit 20`.

## First 5 minutes

1. **Broken chain**: run `cd apps/platform-api && bun scripts/audit.ts verify --all` with the service's environment. It
   prints `BROKEN chain <id> at seq <n>: <reason>` for each broken chain. Note the chain (the organisation), the seq and
   the reason; do not change any row.
2. Was a database restore (OPS-06) or a manual change done on that database recently? A restore to a point in time
   that cut a chain shows as rows missing after the last one.
3. Compare the head with the last `audit.anchor` log line of that chain: the log store's copy shows what the head was
   before the change.
4. **Not sealed**: is any worker running (`worker_started` lines, `jobs_claimed_total{kind="audit.seal"}` rising)? Are
   `job_failed` lines of kind `audit.seal` appearing, and with which error?
5. Is the database slow or waiting on locks ([database.md](database.md))?

## Mitigations

- **Broken chain**: nothing is repaired automatically, and nothing should be repaired by hand. Keep the evidence (the
  verify output, the anchors, a snapshot of the database) and follow [security-incident.md](security-incident.md).
- **Sealer stuck on a failing batch**: the `job_failed` error names it. A row whose details cannot be made canonical
  is a bug: escalate to PLT-10 with its id; never delete the row.
- **Sealer not running**: restart the worker instances; with no worker role running at all, check the deploy's
  `PLATFORM_ROLE` settings.
- **Load**: the backlog drains by itself at up to 1,000 rows per chain per run once the burst ends; watch
  `audit_unsealed_rows` fall.

## When to escalate

- Any broken chain: page the second person and the owner of OPS-05 (security) at once; it is SEV1 until the cause is
  known. Customers whose chain broke may have to be told (the incident lead decides with OPS-07's data-breach runbook,
  [data-breach.md](data-breach.md)).
- Unsealed rows still growing after 30 minutes: SEV2, the owner of PLT-10.
