---
owner: PLT-08
last_reviewed: 2026-12-10
alerts: [GatewayUpgradeErrors]
---
# Gateway upgrade errors

Status: Draft (OPS-04 M2, #463). Alert: `GatewayUpgradeErrors` (page, PLT-08's), in
`infra/observability/alerts/slo-gateway.yaml`.

## What it means

More than 5% of WebSocket upgrades to the gateway (`/api/v1/orgs/:orgId/workspaces/:id/rpc`) ended in a server error
(`gateway_upgrades_total{outcome="error"}`) for 5 minutes: the gateway could not check the session, the person's access
or the workspace before upgrading. People cannot open their workspaces at all. Refusals (401, 403, 404, 429) are not
errors.

## Dashboard

The gateway dashboard's upgrade outcomes. In Explore:

- `sum by (outcome) (rate(gateway_upgrades_total{job="nexgile-platform-api"}[5m]))`.
- The failed upgrades' lines: Loki `{service_name="nexgile-platform-api"} | route="workspaces.rpc" | status >= 500`, then
  their `trace_id` in Tempo.

## First 5 minutes

1. Is the API failing as well (`ApiAvailabilityBudgetBurnFast`)? Then the database is the likely cause: follow
   [database.md](database.md) and [api-availability.md](api-availability.md).
2. Read one failed upgrade's trace: which step threw (session lookup, `authorizeConnection`, the workspace row, the
   connection registry insert)?
3. `db_pool_waiting` and `db_pool_in_use`: the upgrade's queries wait for connections.
4. A deploy in the last hour?

## Mitigations

- **The database**: as in [database.md](database.md).
- **A deploy**: roll back with OPS-03's `cloud-rollback.yml`.
- **The connection registry table is slow** (`gateway_connections` inserts): the daily clean-up job
  `gateway.connections.cleanup` keeps it small; check that it ran (its `gateway_connections_cleanup` line) and that it
  is not dead (`jobs_dead_total{kind="gateway.connections.cleanup"}`).

## When to escalate

- Every upgrade fails: SEV1, follow [incident-response.md](incident-response.md).
- Errors stay above 5% for 15 minutes after a rollback: call the owner of PLT-08.
