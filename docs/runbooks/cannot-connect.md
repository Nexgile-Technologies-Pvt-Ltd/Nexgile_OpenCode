---
owner: PLT-08
last_reviewed: 2026-12-03
alerts: []
---
# A person cannot connect to their workspace

Status: Draft (OPS-09, #407), from PLT-08's [runner-gateway.md](../cloud/runner-gateway.md#runbook-a-person-cannot-connect-ops-09).
Started by people: a support request that says the workspace page will not load, keeps reconnecting, or shows
"Could not connect". The gateway's signals are in [runner-gateway.md](../cloud/runner-gateway.md#observability); the
API's own alerts are [api-availability.md](api-availability.md) and [api-latency.md](api-latency.md).

A browser reaches its workspace's runner through platform-api's gateway: a WebSocket upgrade at
`/api/v1/orgs/:orgId/workspaces/:workspaceId/rpc`, checked (session, origin, role, limits), then relayed to the
runner. When the gateway closes a connection it says why with a code of its own (4101 to 4108) and a reason; the web
app turns each code into what the page does ("Waking the workspace" or "Starting the workspace", "The connection is
limited", an error screen with Retry; `apps/web/src/host/connectors/close-codes.ts`), and the logs keep the code.

## When to use it

- One person, or a few, cannot open a workspace while others can.
- A person's workspace page keeps saying it is reconnecting or starting.
- When everyone is affected, start with [api-availability.md](api-availability.md) instead: the gateway is part of
  the API.

## First 5 minutes

1. Ask what the page showed (a waking overlay that never ends, "The connection is limited", an error screen and its
   reference), when, and the workspace's address.
2. Find their lines: Loki `{service_name="nexgile-platform-api"} | event = "gateway_connection_closed"` and
   `| event = "gateway_upgrade_refused"`, filtered by their user id or the workspace id, give the code, the reason and
   the time.
3. One person or everyone? `sum by (outcome) (rate(gateway_upgrades_total[5m]))` and
   `sum by (code) (increase(gateway_closes_total[15m]))` in Grafana Explore, by instance.

## By code

| What they saw | What it means | What to do |
|---|---|---|
| HTTP 403, reason `origin` | The page's origin is not in `PLATFORM_ALLOWED_ORIGINS` | A wrong address (an old domain, a proxy): give them the right one; a deploy that changed the setting is a SEV2 for everyone |
| HTTP 429 | A connection limit; `details.reason` names it | `too_many_connections` with `limit: 'user'` usually means many tabs: close the others. A killed instance's rows stop counting 90 s after their `last_seen_at` |
| 4101 `workspace_starting`, again and again | The wake is stuck | Read the workspace's states: [runner-wake.md](runner-wake.md), "A runner that does not wake" |
| 4102 `workspace_unavailable` | The wake was refused, or the workspace stopped | The reason names it: `workspace_failed` ([runner-failed.md](runner-failed.md)), `workspace_quota` (the organisation's running limit: stop another workspace or raise the plan), `workspace_capacity` (OPS-13's cap on running runners: [capacity.md](capacity.md)), `workspace_suspended` ([abuse.md](abuse.md)), `workspace_owner_left` |
| 4103 `runner_disconnected` | The runner closed or did not answer | `gateway_upstream_failed` names the runner instance and `timeout`, `refused` or the runner's close code. 4005 is a refused runner token: check the signing keys and the runner's clock ([keys.md](keys.md)) |
| 4104 `protocol_violation` | The client broke the protocol | A client bug: an old cached web app (a hard reload fixes it) or a third-party client. Send the reason to the WEB-05 owner |
| 4105 `rate_limited`, repeatedly | A message limit; the reason says which | A client bug or a script sending too much |
| 4106 `session_ended` | The session was revoked or expired, the role or access changed, the person or organisation was disabled or suspended | Expected; the reason says which. `role_changed`: reconnecting works. Otherwise they sign in again, or ask an owner for access |
| 4107 `too_slow` | The browser (`browser_too_slow`) or the runner (`runner_too_slow`) did not read in time | A very slow network or a frozen tab; reconnecting resumes |
| 4108 `gateway_restarting` | An instance shut down (a deploy) | Reconnecting reaches another instance |
| 1006, reason `heartbeat` | Two missed pongs | The network between them and us dropped; a proxy or VPN that cuts idle WebSockets |

## Mitigations

- **One person:** follow the table, then tell them what you found with the support playbook's template.
- **Many people, one code:** a 4103 spike is the runners or the hosting (`runner_provider_errors_total`,
  [runner-failed.md](runner-failed.md)); a 403 `origin` spike after a deploy is the setting (roll it back); 4106 for
  many after a deploy is the session store (page the PLT-03 owner).
- **Locally**, the registry of open connections can be cleared with
  `docker exec nexgile-pg psql -U nexgile -d nexgile -c 'delete from gateway_connections'` (or
  `bun run cloud:reset --yes`). Never in staging or production: rows of live instances are their connections.

## When to escalate

- `gateway_upgrades_total{outcome="error"}` over 5% for 5 minutes, or `gateway_wake_seconds` p95 over 60 s: page the
  PLT-08 owner and post on the status page ([comms-templates.md](comms-templates.md)).
- 4106 or 403 for a whole organisation that nobody there changed: SEV2, page the PLT-03 owner; it may be a session or
  access-control fault.
