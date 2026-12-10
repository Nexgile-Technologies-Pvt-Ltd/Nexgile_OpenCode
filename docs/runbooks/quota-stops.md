---
owner: PLT-11
last_reviewed: 2026-12-10
alerts: [QuotaStopsHigh]
---
# Many workspaces stopped for a plan limit

Status: Draft (OPS-04 M2, #463, for PLT-11). Alert: `QuotaStopsHigh` (page), in
`infra/observability/alerts/platform.yaml`. How limits, warnings and stops work is
[docs/cloud/usage-and-quotas.md](../cloud/usage-and-quotas.md#warnings-and-stops).

## What it means

More than 5 running workspaces were stopped in an hour, across all organisations, because their organisation passed a
monthly limit plus its grace (`quota_stops_total`). One organisation reaching its limit is normal and alerts nobody;
several at once is most likely a metering bug (usage counted twice, a wrong unit, a plan whose limit changed): people
lose the work in progress of their running turns and cannot start again until the next period or a raised limit.

Nothing is deleted because of a quota: files, chats and volumes stay.

## Dashboard

The service overview's usage row. In Explore:

- `increase(quota_stops_total[1h])`; `sum by (limit) (increase(quota_refusals_total[1h]))` (starts refused at 100%).
- What was recorded: `sum by (meter, source) (increase(usage_events_recorded_total[1h]))`, against the same hour a day
  and a week ago.
- `sum by (meter) (increase(usage_events_duplicate_total[1h]))` and `usage_events_rejected_total`.
- Logs: `{service_name="nexgile-platform-api"} | event="quota_stop"` (organisation, `limit_name`, workspace ids).

## First 5 minutes

1. **Set `PLATFORM_QUOTA_STOPS=off` first** if more than one organisation is affected and you cannot see a real reason
   within 5 minutes. It keeps the warnings and the start refusals but stops no more running workspaces; it applies at
   the next process start of the worker instances.
2. Which limit (`limit_name`) and which organisations? All on one limit and one plan points at the plan (a limit
   changed by `scripts/plans.ts upsert` or `assign`; the `plan.*` audit rows say who and when).
3. Did recorded usage jump (the meters above) after a deploy of platform-api or of the runner image? A meter counted
   twice shows as a step, not a trend.
4. For one organisation: `GET …/usage/summary` against what its members say they used; `cd apps/platform-api && bun
   scripts/usage.ts reconcile --days 2` recomputes the rollups from the events.

## Mitigations

- **A metering bug**: keep `PLATFORM_QUOTA_STOPS=off`, roll back the release that changed metering (OPS-03's
  `cloud-rollback.yml`), then reconcile (`bun scripts/usage.ts reconcile --days <n>`) so the rollups are right again.
  Stopped workspaces start again when people press Start once use is under the limit.
- **A plan changed by mistake**: put its limits back (`bun scripts/plans.ts upsert --file <plans file>`); the next
  `usage.quota_check` (every 5 minutes) lets starts through again.
- **Real use** (a customer really passed the limit): nothing to fix; their owners got the 80%, 100% and final
  notices. Support can raise one organisation's limit with `bun scripts/plans.ts assign … --override`.
- Turn `PLATFORM_QUOTA_STOPS` back on once the counts are right; say in the incident what was off and for how long.

## When to escalate

- Stops of paying customers because of a bug: SEV2, the owner of PLT-11; support tells the organisations affected.
- Usage still wrong after a reconcile: the owner of PLT-11, with the meters and the hour it started; billing reports
  of those days ([billing-events.md](billing-events.md)) may need correcting too.
