# Runner gateway

The runner gateway (PLT-08) is the one door from a person's browser to their workspace's runner. The browser speaks
the same RPC protocol as the desktop app (`WsRpcClient`, `packages/server-core/src/transport/client.ts`) over a
WebSocket to platform-api; the gateway checks who the person is and what they may do, wakes a stopped runner, opens
its own connection to the runner, and relays messages both ways. Code: `apps/platform-api/src/modules/gateway/`.

```
browser ──wss──▶ platform-api (public listener)  ──ws(s)──▶ runner (WsRpcServer, RUN-01)
                 upgrade checks · runner token · relay · limits · revocation
```

## The route

`GET /api/v1/orgs/:orgId/workspaces/:workspaceId/rpc` on the public listener, route id `workspaces.rpc`
(`packages/platform-client/src/schemas/workspaces.ts`). Build the URL with `workspaceRpcUrl(baseUrl, orgId,
workspaceId)` from `@nexgile/platform-client` (`wss://` for an `https://` base). The browser authenticates with its
session cookie. The desktop app (HND-05) adds `?auth=token` and sends an OAuth access token in its handshake instead:
see "Token connections" below. API tokens are not accepted here.

## Checks before the upgrade

Each is answered as plain HTTP with the usual error body (`{ error: { code, message, requestId, details } }`) before
any upgrade, in this order:

| # | Check | Answer when it fails |
|---|---|---|
| 1 | `Origin` is exactly one of `PLATFORM_ALLOWED_ORIGINS` (a missing `Origin` fails too); `Sec-Fetch-Site`, when sent, is `same-origin` or `same-site` | 403 `forbidden` (cross-site WebSocket hijacking) |
| 2 | The method is `GET` with `Upgrade: websocket` | 405, or 400 |
| 3 | A valid session cookie (PLT-03) | 401 `unauthenticated` (a bad cookie is cleared) |
| 3a | The person accepted the current terms of service, acceptable use policy and privacy notice (OPS-14's `requireLegalAcceptance`) | 403 `legal_not_accepted` with `details.required` |
| 4 | Upgrades: 30 a minute per person, 1,200 per address (sliding window, `PLATFORM_RATE_LIMIT_STORE`) | 429 `rate_limited` with `Retry-After` and `details.reason` `too_many_upgrades_user` or `too_many_upgrades_ip` |
| 5 | `workspace.connect` (PLT-04, PLT-07's grant) | 404 `not_found` for a non-member or another organisation's workspace; 403 `forbidden` for a member without access; 403 `org_suspended` while the organisation is suspended (OPS-13), 403 `own_key_refused` while its own key does not open its data (CTL-9) |
| 6 | The workspace is not being deleted, deleted or failed | 404; 409 `conflict` with `details.reason: 'workspace_failed'` |
| 7 | Open connections: per person (`GATEWAY_MAX_CONNECTIONS_PER_USER`, 10), per workspace (20), per organisation (200), counted in `gateway_connections` across every instance | 429 `rate_limited` with `details: { reason: 'too_many_connections', limit: 'user' \| 'workspace' \| 'org', max }` |

The connection's row is inserted with check 7, in the authorisation transaction, under advisory locks on the person,
the workspace and the organisation, so two instances cannot both take the last place. A refusal of check 5 is
audited `authz.denied`; every refusal is logged `gateway_upgrade_refused` (status, reason, route id, user id when
known) and counted in `gateway_upgrades_total{outcome}`.

## Token connections

The desktop app opens a cloud workspace with an OAuth access token (HND-05; [oauth.md](oauth.md) for the
OAuth server) instead of a session cookie. The code is `apps/platform-api/src/modules/gateway/token.ts` and the
`admitToken` part of `index.ts`.

- **Upgrade.** `GET …/rpc?auth=token`, with or without cookies (they are ignored). Any upgrade with a `token` or
  `access_token` query parameter, token connection or not, answers 400 `bad_request` before anything else: the token
  travels only in the handshake message, never in an address a proxy or a log could keep. Then: no Origin rule (a page
  of another site cannot use the token, which the browser never sends by itself); the method and `Upgrade` as in check
  2; the kill switch `cloud.desktop_workspaces` (403 `feature_disabled` with `details.flag` while it is off for the
  organisation); the upgrade rate by address only (60 a minute; the person is not known yet). An upgrade without a
  session cookie and without `?auth=token` stays 401, so the web app shows its sign-in at once.
- **Handshake.** The first message must arrive within 5 s (else 4104 `handshake_timeout`), be at most 8 KB (else 4104
  `handshake_too_large`) and pass check 4 of "The connection" with a token in `token` (else 4106 `invalid_token`).
  The token must pass `verifyAccessToken(token, '<PLATFORM_PUBLIC_URL>/gateway')` with the scope `workspaces:connect`:
  4106 `wrong_resource` for a token of `/mcp` or `/api`, `missing_scope` without the scope, `invalid_token` for
  anything else (unknown, expired, revoked, the grant revoked, the person disabled). Only the first-party client
  `nexgile-desktop-cloud` may ask for that resource and scope (migration 0077, `resolveScopes`).
- **Then checks 3a and 5 to 7 with the token's person**, answered with close codes: 4106 `legal_not_accepted`; 4106
  `access_removed` for a non-member, another organisation's workspace or a member without access (each audited
  `authz.denied`); 4102 `workspace_deleted` or `workspace_failed`; an `error` envelope `RATE_LIMITED` then 4105
  `too_many_connections`. The row of `gateway_connections` holds `grant_id` instead of `session_id`. Messages sent
  after the handshake while the token is checked wait (at most 64; else 4104 `queue_full`). Accepted, the handshake is
  rewritten for the runner exactly as a browser's (its token becomes the runner token, and the client capabilities
  are cut to the web app's, so `client:browser:invoke` never reaches the runner), and one `gateway.token_connected`
  audit event is written (person, workspace, grant, client).
- **End.** At the token's expiry (`expires_at`, an hour by default) the connection closes 4106 `token_expired`; the
  desktop opens a new one with a fresh token a minute before, so this close is seen only when the refresh failed. A
  revoked grant (Connected apps, an operator, account deletion, refresh token reuse) closes its connections 4106
  `grant_revoked` within seconds (`oauth_grant_revoked`, sent by migration 0077's trigger), and the 60 s re-check
  closes them too (`grant_revoked`, `grant_gone`, `user_inactive`, `token_expired`). While `cloud.desktop_workspaces`
  is off, open token connections close 4102 `feature_disabled` within 30 s (each instance reads the flag every 10 s);
  cookie connections are untouched. Every other rule of this page (relay, limits, role re-checks, workspace states)
  applies as to a browser.
- **Observability.** `gateway_upgrades_total` and `gateway_closes_total` carry `kind` (`cookie`, `token`);
  `gateway_token_connections_open` beside `gateway_connections_open` (the total);
  `gateway_token_handshake_failures_total{reason}` (`timeout`, `invalid_token`, `wrong_resource`, `missing_scope`,
  `disabled`) with the alert `GatewayTokenHandshakeFailuresHigh` ([gateway-token.md](../runbooks/gateway-token.md)).
  Logs: `gateway_upgrade_refused` with `connection_kind`, `gateway.token_closed` (close code and reason). Never the
  token: `gateway-token.integration.ts` searches every line for it.

## Close codes

The gateway closes with codes of its own range, 4100 to 4199, so they never clash with `WsRpcServer`'s 4001 to 4008.
`GATEWAY_CLOSE_CODES` and `gatewayCloseInfo(code)` in `packages/platform-client/src/gateway.ts` hold the same table
for clients (WEB-05, HND-05); `close-codes.test.ts` fails when this table, that one and the gateway's own names
(`close-codes.ts`) differ. The close reason (at most 123 bytes) says more, for example `role_changed`.

| Code | Key | When | Client should |
|---|---|---|---|
| 4101 | `workspace_starting` | The runner was not running within 5 s of the handshake; the wake goes on | Reconnect with backoff; show "Starting your workspace" (poll `GET …/workspaces/:id`) |
| 4102 | `workspace_unavailable` | The wake was refused (reason `workspace_` + `failed`, `quota`, `capacity` (OPS-13: the environment's cap on running runners), `timeout`, `no_provider`, `owner_left`, `suspended` (OPS-13: an operator suspended the workspace or its organisation), `machine_away` (MCH-9: the customer's machine on which it lies has no connection; one that runs goes on there), `machine` (that machine cannot take it now), `deleted` or `not_found`), or the workspace stopped while connected (`workspace_stopping`, `workspace_stopped`, `workspace_failed`, `workspace_deleting`, `workspace_deleted`) | Reconnect later; show the workspace state |
| 4103 | `runner_disconnected` | The runner connection closed or failed (`upstream_failed`, `runner_closed`, `runner_not_json`, `runner_message_failed`), or did not open or answer the handshake within 5 s. A runner also refuses connections until it has the workspace's repositories | Reconnect at once (the runner replays missed events); before its first connection the page waits as for 4101 |
| 4104 | `protocol_violation` | No `handshake` within 5 s, a token connection's handshake over 8 KB, not JSON, a `request` first, another protocol major version, a second handshake, an unknown type, a forged response id, 20 refused calls in a minute | Do not reconnect automatically |
| 4105 | `rate_limited` | Over a message limit (`messages`, `bytes`, `user_messages`); a final `error` envelope `RATE_LIMITED` with `data.retryAfterSeconds` comes first | Reconnect after `retryAfterSeconds` |
| 4106 | `session_ended` | The session was revoked (`session_revoked`) or expired (`session_expired`, `session_idle_expired`), the person disabled (`session_user_disabled`), the role changed (`role_changed`), the access or membership removed (`access_removed`), the organisation deleted (`org_deleted`) or suspended by an operator (`org_suspended`, OPS-13), or its own key taken away (`own_key_refused`, CTL-9); for a token connection (HND-05) a token that may not connect (`invalid_token`, `wrong_resource`), its expiry (`token_expired`) or its grant revoked (`grant_revoked`) | Go to sign-in or the workspace list; after `role_changed`, reconnect (the next token carries the new role) |
| 4107 | `too_slow` | The browser does not read (`browser_too_slow`: more than `GATEWAY_MAX_OUTBOUND_QUEUE_BYTES` waiting), or the runner does not (`runner_too_slow`: more than 8 MiB waiting toward it) | Reconnect (replay, or `stale` and a refresh) |
| 4108 | `gateway_restarting` | platform-api is shutting down (SIGTERM) | Reconnect (another instance answers) |

Other codes a browser can see: 1000 (a normal close), 1009 (a message over `GATEWAY_MAX_MESSAGE_BYTES`; Bun 1.3
dropped the connection instead, 1006), 1006 (two missed pongs, reason `heartbeat`), 1011 (an internal error, such as
a runner token the gateway could not sign).

## The connection

1. **Handshake.** The browser's first message must come within 5 s and be a `handshake` whose protocol major version
   is the runner's (`PROTOCOL_VERSION`), else 4104 and no runner connection is opened.
2. **Wake.** A workspace that is not running is woken (PLT-07 `wake(…, 'connect')`, audited `workspace.started` with
   the person as actor). The gateway waits up to 5 s; then it closes 4101 and the wake goes on in the background.
   With the Docker provider and RUN-02's image a stopped workspace accepts a connection within 30 s at the 95th
   percentile (numbers in #412).
3. **Runner token.** A runner access token per connection (PLT-09 `signRunnerToken`): `sub` the person, `org`,
   `ws`, `rid` the runner instance, `role` the workspace role, `name` the display name (at most 200 characters),
   `cid` the connection id, a fresh `jti`, `aud = nexgile-runner:<workspaceId>`, 60 s. The browser never holds one.
4. **Runner connection** to the provider's `rpcUrl`, opened within 5 s (retried while the runner instance warms up).
   `wss://` checks the runner's certificate against `RUNNER_TLS_CA_FILE` and never turns the check off.
5. **Handshake rewrite.** The runner gets the browser's handshake with `token` = the runner token, `workspaceId`,
   `reconnectClientId` and `lastSeq` passed through unchanged (`workspaceId` names the engine workspace inside the
   runner), `timeZone` passed when it is a time zone, `webContentsId` removed, and `clientCapabilities` cut to those
   RUN-10's `CLOUD_CLIENT_CAPABILITIES` marks `providedBy: 'web'` (`client:browser:invoke` is not). The runner's
   `handshake_ack` reaches the browser with `registeredChannels` cut to the channels the policy lets this role call
   and `maxMessageBytes` = min(runner value, `GATEWAY_MAX_MESSAGE_BYTES`), and with `member`: the connection's person
   (`id`) and their workspace role (`role`), which the desktop app has from nowhere else. Browser messages sent
   meanwhile wait in a queue of at most 64.
6. **Open.** Logged `gateway_connection_opened`, audited `workspace.connected` (`connection_id`,
   `runner_instance_id`, `role`), one trace span `gateway.connection` with ids only.

## Relay rules

Each message is parsed once (`type`, `id`, `channel` are read) and the original text forwarded unchanged.

**Browser to runner**

- `request` on a channel RUN-10's table (`CLOUD_CHANNELS`) routes to the runner, is `available`, is not
  `callers: 'platform'` and whose `minRole` the connection's role meets: forwarded. Otherwise answered by the gateway
  with `{ id, type: 'response', channel, error: { code, message } }`, code `CHANNEL_NOT_FOUND` (not in the table),
  `NOT_OFFERED_IN_CLOUD` or `FORBIDDEN_ROLE`, and never forwarded. The 20th refusal within a minute closes 4104.
- `response` and `error` are forwarded when their `id` is a pending server-to-client request of this connection
  (kept for 30 s, or the dialog timeout for the dialog capabilities); an id the runner never sent closes 4104.
- `sequence_ack` is forwarded; anything else closes 4104.

**Runner to browser**

- `response`, `event` and `error` are forwarded; a second `handshake_ack` is dropped.
- `request` (a server-to-client call) is forwarded only for a capability the runner was told about (step 5); for any
  other the gateway answers the runner itself with a `response` carrying `CAPABILITY_UNAVAILABLE`.

Nothing of a payload is logged or stored: counters only (`gateway_messages_total`, `gateway_bytes_total`).
`channel-policy.ts` holds no channel name (its test fails on a string literal): every decision comes from RUN-10.

## Limits

| What | Default | Env | Over it |
|---|---|---|---|
| Messages from a browser, per connection | 50 a second, burst 200 | `GATEWAY_MESSAGES_PER_SECOND` | final `RATE_LIMITED` envelope, 4105 `messages` |
| Bytes from a browser, per connection | 8 MiB a second (burst one second's worth or one largest message) | `GATEWAY_BYTES_PER_SECOND` | 4105 `bytes` |
| Messages from one person, across their connections on an instance | 200 a second, burst 800 | — | 4105 `user_messages` |
| One message, either way | 16 MiB | `GATEWAY_MAX_MESSAGE_BYTES` | the connection ends (1009); the message is never relayed |
| Bytes waiting for a browser that does not read | 16 MiB | `GATEWAY_MAX_OUTBOUND_QUEUE_BYTES` | 4107 `browser_too_slow` |
| Bytes waiting toward a runner that does not read | 8 MiB | — | 4107 `runner_too_slow` |
| Open connections | 10 per person, 20 per workspace, 200 per organisation | `GATEWAY_MAX_CONNECTIONS_PER_USER`, `_PER_WORKSPACE`, `_PER_ORG` | 429 before the upgrade |
| Upgrades | 30 a minute per person, 1,200 per address (times `PLATFORM_RATE_LIMIT_FACTOR`, development and test only, `RateLimit-Limit` included) | — | 429 with `Retry-After` |

The web app keeps under the first limit by itself: beyond 150 calls at once, or 40 a second, a call waits its turn
(`GATEWAY_PACE`, `apps/web/src/host/create-web-host.ts`). A deployment that lowers `GATEWAY_MESSAGES_PER_SECOND` below 40 has
to lower that too.

Bun's server-wide WebSocket options (`apps/platform-api/src/server.ts`): `maxPayloadLength =
GATEWAY_MAX_MESSAGE_BYTES`, `idleTimeout` 120 s, `closeOnBackpressureLimit: false`, and `backpressureLimit =
GATEWAY_MAX_OUTBOUND_QUEUE_BYTES + 16 MiB + 64 KiB`. On Bun 1.3.10 `ws.send` returns -1 (queued) until
`backpressureLimit` bytes wait and then 0 (dropped), and a close frame sent past it is dropped too, so the browser
would see 1006 instead of 4107. The gateway closes 4107 itself once more than `GATEWAY_MAX_OUTBOUND_QUEUE_BYTES` wait
(`getBufferedAmount()`), and the headroom of one largest message plus 64 KiB keeps that last send and the close frame.

## Reconnects, heartbeat, shutdown

- A browser that disconnects closes the runner connection with 1000; the runner keeps the client for 60 s
  (`DISCONNECTED_CLIENT_TTL_MS`) and a reconnect with `reconnectClientId` and `lastSeq`, through any instance (the
  gateway keeps no session state), replays the missed events with the same `seq`. A wake after a stop always answers
  `stale: true` (the runner restarted), which the app handles with a full refresh.
- A call that was under way when the connection broke got no answer. The web app asks what a page only reads once more when
  the connection is back, for up to 15 seconds after the break (`apps/web/src/host/reads-again.ts`); every other call fails
  with "The connection to the workspace was interrupted", because the runner may have done it.
- The gateway pings every browser every 30 s and ends one that missed two pongs (1006, reason `heartbeat`); the runner
  pings the gateway as it pings any client.
- On SIGTERM (PLT-01's shutdown hooks, `gateway.connections`) every browser connection closes 4108 and its runner
  connection 1001, then the instance's rows get `closed_at`.

## Live revocation

Each instance listens (PLT-02 `Db.listen`) on:

- `session_revoked` (PLT-03): that session's connections close 4106 `session_revoked`;
- `membership_changed` (`{ org_id, user_id }`, sent by PLT-04's member removal, role change and owner transfer; with
  `user_id` null by the organisation's deletion, or with `user_id` null and `reason: 'org_suspended'` by an operator's
  suspension, OPS-13): that person's connections are re-checked (4106 `role_changed` or `access_removed`), or every
  connection of the organisation closes 4106 `org_deleted`, `org_suspended` or `own_key_refused` (CTL-9: its own key was taken away);
- `workspace_access` (PLT-07, `{ org_id, workspace_id, user_id, role }`): a removal closes 4106 `access_removed`, a
  change re-checks the effective role (an editor whose organisation role is viewer is a viewer);
- `workspace_state` (PLT-07): `stopping`, `stopped`, `failed`, `deleting`, `deleted` close 4102;
- `oauth_grant_revoked` (HND-05, migration 0077's trigger; the payload is the grant id): that grant's token connections
  close 4106 `grant_revoked`.

Notifications are hints: as a safety net every connection re-checks its session (revoked, expired, idle, person
disabled or suspended) and its role, and whether its organisation is suspended (4106 `org_suspended`) or locked (`own_key_refused`), every 60 s, and after each reconnect of the listener. An open connection is use of its
session: the re-check moves the session's idle expiry as a request would (at most every 5 minutes).

## Connection registry

`gateway_connections` (migration `0015_gateway.sql`, [database.md](database.md)): one row per accepted connection
with ids and times only. The instance touches its rows every 10 s (one update per organisation); a row not touched for
25 s counts as closed (its instance crashed or was killed) for the limits and for PLT-07's idle stop, which asks `openConnections` through the
workspace activity source: a workspace with an open connection is never stopped for idleness. The daily job
`gateway.connections.cleanup` (worker role) deletes rows closed more than 30 days ago and closes stale open rows with
1006. A connection's end is written to the activity feed (`workspace.disconnected`: connection id, close code,
reason, duration), not to the audit log.

## Observability

- Metrics: `gateway_connections_open`, `gateway_token_connections_open`, `gateway_upgrades_total{kind,outcome}`,
  `gateway_messages_total{direction,type}`, `gateway_bytes_total{direction}`, `gateway_refused_channels_total`,
  `gateway_closes_total{kind,code}`, `gateway_token_handshake_failures_total{reason}`,
  `gateway_upstream_connect_seconds`, `gateway_wake_seconds`, `gateway_relay_latency_seconds{direction}` (1 in 100
  sampled).
- Logs: `gateway_upgrade_refused`, `gateway_connection_opened`, `gateway_connection_closed` (connection id,
  workspace id, close code and reason, duration, message and byte counts), `gateway_upstream_failed` (runner instance
  id, `timeout`, `refused` or the close code, the runner's error code), `gateway_wake_failed`,
  `gateway_token_failed`. Never envelopes, arguments, cookies or tokens; `gateway.integration.ts` searches every line
  for them.
- Alerts for OPS-04: `gateway_upgrades_total{outcome="error"}` over 5% for 5 minutes, a spike of
  `gateway_closes_total{code="4103"}`, `gateway_wake_seconds` p95 over 60 s.

## Testing against a local runner

- `cd apps/platform-api && bun test src/modules/gateway` runs the unit tests (relay, handshake, limits, close codes,
  channel policy, registry).
- `TEST_DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres bun test ./test/gateway.integration.ts`
  runs the gateway against PostgreSQL with a test runner (`test/helpers/test-runner.ts`, a real `WsRpcServer` that
  checks every runner token against the JWKS) and a raw WebSocket client (`scripts/lib/raw-ws.ts`); it is part of
  `bun run test:platform`.
- The probe, against the local stack with RUN-02's image (`NEXGILE_DEV_RUNNERS=provider`, `bun run cloud:dev`), after
  signing in with the terminal recipe of [sign-in.md](sign-in.md):

  ```sh
  bun apps/platform-api/scripts/gateway-probe.ts --base http://localhost:5180 --org $ORG --workspace $WS \
    --cookie-jar /tmp/nexgile-owner.jar [--channel sessions:get] [--count 1000] [--rate 40]
  ```

  The channel defaults to `server:getStatus` (else the first registered channel a viewer may call), called with no
  arguments. It prints the `handshake_ack` channel count, each call's status (a tally over 20 calls) and the p50 and p95
  latency; exit 0 when every call was answered, 1 when the upgrade was refused (`upgrade refused: HTTP 403
  forbidden`), 2 on a close (`closed: 4101 workspace_starting`), 64 for usage. It paces itself at `--rate` calls a
  second (default 40, under the 50 a connection may send). It reads no platform-api settings.
- The benchmark: `TEST_DATABASE_URL=… bun apps/platform-api/test/load/gateway.ts` (added latency over 1,000 calls at
  most 5 ms at p95; 1,000 idle connections under 300 MiB RSS; 200 connections with 100 events a second each under
  10 ms at p95). OPS-08 repeats it at scale.

## Runbook: a person cannot connect (OPS-09)

1. Ask for the close code their browser saw (WEB-05 shows it), or the HTTP status if the upgrade was refused.
2. Find their lines: `gateway_connection_closed` and `gateway_upgrade_refused` with their user id give the code,
   the reason and the time.
3. One person or everyone? `gateway_upgrades_total{outcome}` and `gateway_closes_total{code}` by instance.
4. By code:
   - 403 `origin`: the page's origin is not in `PLATFORM_ALLOWED_ORIGINS`;
   - 429: `details.reason` says which limit; `too_many_connections` with `limit: 'user'` usually means many tabs;
     rows of a killed instance stop counting 25 s after their `last_seen_at`, so its browsers may be refused for that
     long when they reconnect (OPS-08's L8: with the earlier 90 s every tab of a killed instance took up to 89 s);
   - 4101 that never turns into a connection: the wake is stuck; read PLT-07's `workspace_events` for that workspace
     ([workspaces-and-runners.md](workspaces-and-runners.md));
   - 4103: `gateway_upstream_failed` names the runner instance and `timeout`, `refused` or the runner's close code
     (4005 is a refused runner token: check the signing keys and the runner's clock, [secrets-and-keys.md](secrets-and-keys.md));
   - 4105 or 4107 repeatedly: a client bug or a very slow network; the reason says which limit;
   - 4106: expected after a revocation or role change; the reason says which.
5. `docker exec nexgile-pg psql -U nexgile -d nexgile -c 'delete from gateway_connections'` clears the registry in
   development (or `bun run cloud:reset --yes`).

## Where this differs from #412's text

- A refused call is answered as `{ id, type: 'response', channel, error }`, not `type: 'error'`: `WsRpcClient` treats
  an `error` envelope as a failed connection (`client.ts`), and `WsRpcServer` answers refused calls the same way. The
  gateway's `CAPABILITY_UNAVAILABLE` answer to the runner has the same shape.
- The upgrade rate limit (step 2.6) runs before `workspace.connect` and the connection limits, so a client stuck in
  a reconnect loop costs a counter, not a database transaction.
- The access channel is PLT-07's existing `workspace_access` (the issue says `workspace_access_changed`); PLT-08 adds
  `membership_changed`.
- OPS-14's `requireLegalAcceptance` (apps/platform-api/src/legal/acceptance.ts) runs right after the session check
  (check 3a), so a person who has not accepted the legal documents never gets a connection.
- `backpressureLimit` is the outbound queue limit plus headroom instead of 4 MiB (see [Limits](#limits)).
- The probe's default channel is `server:getStatus` when the runner registers it: the first viewer channel of the real
  runner's list (`auth:showDeleteSessionConfirmation`) asks the browser for a dialog, so it can only fail. The probe
  also paces itself (`--rate`, default 40 a second) so `--count 1000` stays under the 50 messages a second a
  connection may send.
