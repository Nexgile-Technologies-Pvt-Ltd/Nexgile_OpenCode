---
owner: OPS-04
last_reviewed: 2026-12-10
alerts: [SpecsMcpAvailabilityBudgetBurnFast, SpecsMcpAvailabilityBudgetBurnSlow, SpecsMcpAvailabilityBudgetBurnTicket]
---
# Specs MCP endpoint availability

Status: Draft (OPS-04 M2, #463). Alerts: `SpecsMcpAvailabilityBudgetBurnFast` and `SpecsMcpAvailabilityBudgetBurnSlow`
(page), `SpecsMcpAvailabilityBudgetBurnTicket` (ticket), in `infra/observability/alerts/slo-specs.yaml`. One tool
failing, or many calls rate limited, is HND-01's [specs-mcp.md](specs-mcp.md).

## What it means

The MCP endpoint (`POST /mcp`, route `mcp.post`), which coding agents (Claude Code, Codex, Cursor and the others of
HND-04) use to read and change specs and work items, answers 5xx to too many requests. The SLO (docs/cloud/slo.md) is
99.5% of requests not 5xx over 30 days during the beta (99.9% at general availability); the alerts are the multi-window burn rates of that budget: the fast one spends
2% of it in an hour, the slow one 5% in 6 hours, the ticket 10% in 3 days. People's agents fail their Specs tool calls
and say so.

What counts: 5xx answers of `mcp.post`. A 4xx (a refused token, a missing scope, 429 rate limited) is the caller's and
does not count. The kill switch `specs.mcp` answers 503 `mcp_disabled`, so turning the endpoint off spends the budget
too: that is on purpose, as people cannot use it.

## Dashboard

The Specs dashboard and the SLO overview. In Explore:

- The error ratio: `nexgile:mcp_errors:ratio_rate5m` (and `_rate1h`, `_rate6h`); by status:
  `sum by (status) (rate(http_requests_total{job="nexgile-platform-api",route="mcp.post"}[5m]))`.
- By instance: the same with `by (instance, status)`: one instance or all?
- The failing tool: `sum by (tool) (rate(mcp_tool_calls_total{job="nexgile-platform-api",outcome="failure"}[5m]))`.
- Logs: `{service_name="nexgile-platform-api"} | event="mcp.request" | status >= 500` (with the request id) and
  `mcp.tool_failed` (`tool`, `code`).

## First 5 minutes

1. Is it 503 `mcp_disabled`? `bun run admin flags history specs.mcp`: someone turned the endpoint off (an incident of
   [specs-mcp.md](specs-mcp.md)). Then this alert is expected; note it in that incident.
2. Is the whole API failing too (`ApiAvailabilityBudgetBurn*` firing)? Then this is [api-availability.md](api-availability.md)'s
   incident; the MCP endpoint is one of its routes.
3. One instance or all? One instance: restart it. All: is it one tool (`mcp.tool_failed` grouped by `tool`) or every
   call? One tool after a deploy is a bug in that tool.
4. `code` `unavailable` or timeouts across tools: the database ([database.md](database.md)).
5. A platform-api deploy in the last hour?

## Mitigations

- **A bad deploy**: roll it back (OPS-03's `cloud-rollback.yml`).
- **One tool broken**: fix forward if small; the agents' other tools keep working.
- **The endpoint harming the service** (load from agents in a loop): HND-01's per-grant limits and the steps of
  [specs-mcp.md](specs-mcp.md) ("A misbehaving grant"); `specs.mcp` ([kill-switches.md](kill-switches.md)) only when
  nothing narrower works.

## When to escalate

- The fast burn for 30 minutes, or every request failing: SEV2, page the second person and call the owner of HND-01.
- The ticket alone (a slow burn over days): the owner of HND-01 in working hours, with the failing tools and codes.
