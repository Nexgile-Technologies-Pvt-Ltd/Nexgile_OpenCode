---
owner: HND-05
last_reviewed: 2026-12-10
alerts: [GatewayTokenHandshakeFailuresHigh]
---
# Desktop app: token connections to cloud workspaces refused

Status: Draft (HND-05, #470). Alert: `GatewayTokenHandshakeFailuresHigh` (ticket), in
`infra/observability/alerts/gateway-token.yaml`. How it works: [runner-gateway.md](../cloud/runner-gateway.md),
"Token connections".

The desktop app opens a cloud workspace through the runner gateway like the web app, but without a session cookie: it
upgrades `GET /api/v1/orgs/:orgId/workspaces/:workspaceId/rpc?auth=token` and sends, in its first message (the
`handshake`), an OAuth access token of its grant for the resource `<PLATFORM_PUBLIC_URL>/gateway` with the scope
`workspaces:connect` ([oauth.md](oauth.md); only the first-party client `nexgile-desktop-cloud` can get one). The
gateway checks the token, then the person's access to the workspace as for the web app. The token lives an hour
(`OAUTH_ACCESS_TOKEN_TTL_SECONDS`): the connection closes with 4106 at its expiry, and the desktop opens a new one with a
fresh token a minute before. Revoking the grant on Connected apps closes its connections within 5 seconds.

## What it means

### Handshakes refused

`GatewayTokenHandshakeFailuresHigh` is a ticket: more than 50 token handshakes were refused within 10 minutes, timeouts
left out (`gateway_token_handshake_failures_total{reason!="timeout"}`). The reasons:

- `invalid_token`: unknown, expired or revoked token, a grant revoked, the person disabled; closed 4106.
- `wrong_resource`: a token of `/mcp` or `/api`, not `/gateway`; closed 4106. Only a client that is not the desktop app,
  or a desktop build with a bug, sends one.
- `missing_scope`: a `/gateway` token without `workspaces:connect`; closed 4106.
- `disabled`: `cloud.desktop_workspaces` is off (the upgrade answers 403 `feature_disabled`); expected while it is off.
- `timeout` (not in the alert): no handshake within 5 seconds (4104).

People see "Sign in again" in the desktop app for 4106 and "Workspace unavailable" for 4102. The web app is not
affected: its connections use the session cookie.

## Dashboard

- Grafana Explore: `sum by (reason) (increase(gateway_token_handshake_failures_total[10m]))`, by instance.
- `sum by (kind, outcome) (rate(gateway_upgrades_total[5m]))` and `sum by (kind, code) (increase(gateway_closes_total[15m]))`:
  token connections are `kind="token"`.
- `gateway_token_connections_open` (also counted in `gateway_connections_open`).
- `oauth_verify_total{outcome}` ([oauth.md](oauth.md)): the token checks behind `invalid_token`.
- Logs: `gateway_upgrade_refused` with `connection_kind: token`, `gateway.token_closed` (close code and reason, never the
  token), `gateway_token_check_failed` (the check itself failed). Audit: `gateway.token_connected` (person, workspace,
  grant, client) for each accepted token connection.

## First 5 minutes

1. Which reason? `invalid_token` and `wrong_resource` from one or a few addresses (`gateway_upgrade_refused` and
   `gateway.token_closed` lines by `client_ip` of the request) is someone trying tokens; the gateway costs them a
   token check each, and the upgrade rate (60 a minute per address) holds them.
2. From many desktops at once after a desktop release: the release sends the wrong token (`wrong_resource`,
   `missing_scope`) or none. Check the desktop's `[cloud-workspace]` log lines of a reporter.
3. `invalid_token` with `oauth_verify_total{outcome="error"}` rising: the OAuth tables are failing; follow
   [oauth.md](oauth.md).
4. `disabled`: someone turned `cloud.desktop_workspaces` off (`bun run admin flags list`); nothing to do unless that was
   a mistake.

## Mitigations

### Turn token connections off

`bun run admin flags kill cloud.desktop_workspaces --reason "<why>" --operator <you>` (or `--deny-org <slug>` for one
organisation): token upgrades answer 403 `feature_disabled`, open token connections close with 4102 within 30 seconds,
and the web app keeps working ([kill-switches.md](kill-switches.md#clouddesktop_workspaces)). Back on with
`bun run admin flags set cloud.desktop_workspaces --enabled true …`.

### A stolen or misused grant

Revoke it: the person on Connected apps (`/account/connected-apps`), or an operator with
`bun run admin oauth revoke-client` for a whole client ([oauth.md](oauth.md)). Its token connections close with 4106
within 5 seconds (the `oauth_grant_revoked` notification of migration 0077), or at the next 60-second re-check.

### A desktop release sends the wrong token

Turn the switch off for the affected organisations, or for everyone, until a fixed desktop build is out; the web app is
unaffected.

## When to escalate

- To the HND-05 owner: a desktop release behind the failures, or token connections that stay open after a revocation.
- To the HND-06 owner: `oauth_verify_total{outcome="error"}` above 1 percent, or tokens of `/gateway` issued to a
  client other than `nexgile-desktop-cloud` (`oauth.token_issued` audit rows).
- Security (OPS-05): a token used from an address its person never used, or many grants of different people trying
  the same workspaces.
