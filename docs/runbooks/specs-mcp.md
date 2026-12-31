---
owner: HND-01
last_reviewed: 2026-12-03
alerts: [SpecsMcpToolFailures, SpecsMcpRateLimitedHigh]
---
# Specs MCP endpoint failing or rate limited

Status: Draft (HND-01, #386). Alerts: `SpecsMcpToolFailures` (page) and `SpecsMcpRateLimitedHigh` (ticket), in
`infra/observability/alerts/specs-mcp.yaml`. How it works: [mcp.md](../specs/mcp.md).

`POST /mcp` is the MCP server that coding agents (Claude Code, Cursor, the desktop app, others) use to read work items
and spec documents and to change items, comment and suggest spec changes, as the person who signed in through OAuth
([oauth.md](oauth.md)). It keeps no session: any platform-api instance answers any request, and each tool call runs the
same Specs service functions as the web app, in the organisation's database transaction. Every tool call writes one
`mcp.tool_called` audit event in the organisation it acted in (ids and codes only, never the arguments' text).

## What it means

### Tool calls failing

`SpecsMcpToolFailures` pages: more than 5 percent of tool calls ended in `failure` for 10 minutes, with at least 100
calls in the last 10 minutes (`mcp_tool_calls_total{outcome="failure"}`). A failure is the server's: an exception in a
tool (`internal`, a JSON-RPC internal error with the request id), a call over 15 seconds (`timeout`), or the database
unavailable (`unavailable`). Agents see errors and usually retry, which adds load. Answers the caller acts on
(`not_found`, `forbidden`, `invalid_input`, `needs_person`, `version_conflict` and the like) are `denied` or `refused`
and never page.

### Many requests rate limited

`SpecsMcpRateLimitedHigh` is a ticket: more than 10 percent of `POST /mcp` answers were 429 for 30 minutes
(`http_requests_total{route="mcp.post",status="429"}`). The limits are 600 requests a minute from one address, 1,200
an hour of one person, and 600 tool calls (60 of them writes) an hour of one sign-in (grant)
([limits.md](../cloud/limits.md)). The usual cause is one agent in a loop (calling the same tool again and again);
many people limited at once points at a client that retries too fast, or at limits too low for real use.

## Dashboard

Until OPS-04 M2's dashboards exist, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Calls by outcome: `sum by (outcome) (rate(mcp_tool_calls_total{job="nexgile-platform-api"}[5m]))`.
- The failing tool: `sum by (tool) (rate(mcp_tool_calls_total{job="nexgile-platform-api",outcome="failure"}[5m]))`.
- Latency: `histogram_quantile(0.95, sum by (le, tool) (rate(mcp_tool_duration_ms_bucket{job="nexgile-platform-api"}[5m])))`.
- Requests: `sum by (method, status) (rate(mcp_requests_total{job="nexgile-platform-api"}[5m]))`; the 429s before the body
  is read: `sum by (status) (rate(http_requests_total{job="nexgile-platform-api",route="mcp.post"}[5m]))`.
- Clients: `sum(mcp_clients_active{job="nexgile-platform-api"})` (grants seen in the last 15 minutes, per instance).
- Log lines: Loki `{service_name="nexgile-platform-api"} | json | event =~ "mcp.*|rate_limited"`: `mcp.request`
  (`method`, `status`, `duration_ms`, `grant_id`, or `actor_type` `api_token` and `actor_id` for a personal API token),
  `mcp.tool_failed` (`tool`, `code`, `err` for server failures), `mcp_insufficient_scope`, `mcp_origin_refused`,
  `mcp_audit_failed`, `mcp_auth_failed` (an API token refused: `reason`), `rate_limited` (`route` `mcp.post`, `reason`).
  No line holds a token or the arguments.

Who called what, from the audit log on a read replica (ids and codes, never text):

```sql
select details->>'grantId' as grant_id, details->>'clientId' as client_id, details->>'clientName' as client_name,
       actor_type, actor_id, count(*) as calls, count(*) filter (where outcome <> 'success') as not_ok
from audit_events
where action = 'mcp.tool_called' and occurred_at > now() - interval '1 hour'
group by 1, 2, 3, 4, 5
order by calls desc
limit 20;
```

## First 5 minutes

1. **Tool calls failing**: find the tool with the most failures (Dashboard), then its `mcp.tool_failed` lines. `code`
   `unavailable` or many `timeout`s across tools: check the database first (`/readyz` `checks.database`,
   `db_pool_waiting`), as in [api-availability.md](api-availability.md). `internal` on one tool after a deploy: a bug in
   that tool; the `err` and the request id lead to the code.
2. **Rate limited**: read the `rate_limited` lines of route `mcp.post` (`reason` says which limit) and run the audit
   query above. One grant with thousands of calls of the same tool is an agent in a loop; the person and the client
   name are in the row.
3. Check that the kill switch is where you expect it: `bun run admin flags history specs.mcp`.

## Mitigations

### Turn the endpoint off

When failures change data wrongly or will not stop: `bun run admin flags kill specs.mcp --reason "<incident>" --operator
<your email>` ([kill-switches.md](kill-switches.md#specsmcp)). Within 30 seconds every instance answers 503
`mcp_disabled` with `Retry-After: 60`; Specs in the web app keeps working, and agents' sign-ins stay valid. Turn it back
on with `bun run admin flags set specs.mcp --enabled true --reason "<incident>" --operator <your email>`.

### A misbehaving grant

The audit query names the grant, its client and its person (for a personal API token: `actor_type` `api_token` and
the token's id). There is no operator command for one grant yet:

- The person revokes the app on `/account/connected-apps`; their other apps keep working. Ask them through support, and
  tell them which agent loops.
- A registered (`ngc_…`) or metadata-document (`https://…`) client used by one installation:
  `bun run admin oauth revoke-client --client <client id> --disable --reason "<incident>" --operator <your email>`
  revokes every grant of that client and keeps it out ([oauth.md](oauth.md#revoke-a-clients-grants)).
- A personal API token (`client_id` `api_token`): the person, or an owner or admin of the organisation, revokes it on
  the API tokens page ([api-tokens.md](../cloud/api-tokens.md)); it stops on its next request.
- Abuse by the person themselves: disable the person (OPS-13), which stops every token of theirs on the next request.

A grant that only hits its own limits harms nobody else: the limits already contain it, and the ticket can wait for
the person to fix their agent.

### Limits too low

When many people are limited in normal use, raise `MCP_CALLS_PER_HOUR_PER_GRANT`, `MCP_WRITES_PER_HOUR_PER_GRANT` or
`MCP_CALLS_PER_HOUR_PER_USER` in the deployment's configuration and redeploy, and record the new values in
[limits.md](../cloud/limits.md) through the limits catalogue. The product's own agents (Ask the agent, the helpers of a
run that writes a specification) count apart, against `MCP_AGENT_CALLS_PER_HOUR_PER_USER`: raise that one when a run
with six helpers is limited.

`mcp_inflight_refusals_total` counts requests refused because too many of one caller's requests ran at once on an
instance (`MCP_CONCURRENT_REQUESTS_PER_GRANT`, 4): a client or an Ask the agent answer that sends hundreds of tool calls
together. The others waited their turn and were answered. Raise the setting only with the database pool in mind: each
running request holds about one connection of `DATABASE_POOL_MAX`, and a caller that takes the pool makes every other
request of the instance answer 503.

### Database errors

Fix the database as [api-availability.md](api-availability.md) says; tool calls recover by themselves, and agents retry.

## When to escalate

- To the security owner at once when the audit log shows calls the person did not make (an unknown client name on their
  grant, calls from addresses they do not use), or a token in any log: follow
  [security-incident.md](security-incident.md) and revoke the client.
- To the owner of HND-01 when `SpecsMcpToolFailures` pages without a database problem, when a tool returns data the
  person should not see, or when turning `specs.mcp` off did not stop the calls.
- To the owners of SPC-10, SPC-05 or SPC-04 when the failing tool's errors come from their services (work items,
  comments, suggestions).
