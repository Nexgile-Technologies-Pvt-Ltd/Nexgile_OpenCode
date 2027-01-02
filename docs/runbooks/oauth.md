---
owner: HND-06
last_reviewed: 2026-12-02
alerts: [OAuthRegistrationsHigh, OAuthRefreshReuseHigh, OAuthVerifyErrors]
---
# OAuth sign-in for MCP clients and the desktop app

Status: Draft (HND-06, #497). Alerts: `OAuthRegistrationsHigh` and `OAuthRefreshReuseHigh` (tickets) and
`OAuthVerifyErrors` (page), in `infra/observability/alerts/oauth.yaml`. How it works: [oauth.md](../cloud/oauth.md).

platform-api is the OAuth authorization server of the MCP endpoint (`/mcp`) and of the desktop app's REST calls
(`/api`). Apps register themselves (`POST /api/v1/oauth/register`) or describe themselves in a client ID metadata
document, a person allows each one on the consent page, and the app gets an access token (an hour) and a refresh token
that rotates on every use. A person sees and revokes their apps on `/account/connected-apps`. Tokens are checked
against the database on every request, without a cache, so a revoked grant, a turned-off client or a disabled person
stops working on the next request.

## What it means

### Registration flood

More than 5,000 registrations were tried within a day (`oauth_registrations_total{result=~"created|rate_limited"}`):
the daily limit of everyone together is reached, and every new app is refused with 429 until the day's window passes,
except the first 20 a day of each address
(log `oauth_registration_flood`). Apps that already registered keep working. The likely causes: someone scripting
registrations (each needs nothing but an HTTP request), or a client with a bug that registers again on every start
instead of keeping its client id (many registrations with the same `client_name` and `software_id`).

### Refresh token reuse

More than 10 rotated refresh tokens came back within an hour (`oauth_refresh_reuse_total`). Each one revoked its grant
(`oauth.refresh_reuse` and `oauth.grant_revoked` with `reason` `refresh_reuse`), so the person must connect that app
again. A refresh token is used once; one that comes back more than 10 seconds after it was rotated was either copied
(stolen from the machine or a log) or the client keeps an old copy after a crash or a race. Many from one client id
points at that client; many across clients points at us (a deploy that changed rotation) or at a leak.

### Token checks failing

`OAuthVerifyErrors` pages: more than 1 percent of `verifyAccessToken` calls failed on a database error for 5 minutes
(`oauth_verify_total{outcome="error"}`, log `oauth_verify_failed`). MCP clients and the desktop app get errors on every
call that carries an OAuth token; the token endpoint answers 503 `temporarily_unavailable` with `Retry-After: 5`.
Refusals (expired, revoked, wrong resource) are not errors and never page.

## Dashboard

Until OPS-04 M2's dashboards exist, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Registrations: `sum by (result) (increase(oauth_registrations_total{job="nexgile-platform-api"}[1h]))`.
- Tokens issued: `sum by (grant_type, client_kind) (increase(oauth_tokens_issued_total{job="nexgile-platform-api"}[1h]))`.
- Token checks: `sum by (outcome) (rate(oauth_verify_total{job="nexgile-platform-api"}[5m]))`.
- Reuse: `sum(increase(oauth_refresh_reuse_total{job="nexgile-platform-api"}[1h]))`.
- Log lines: Loki `{service_name="nexgile-platform-api"} | json | event =~ "oauth_.*"`: `oauth_client_registered`,
  `oauth_registration_refused` (`error`), `oauth_registration_flood`, `oauth_token_refused` (`client_id`, `reason`),
  `oauth_token_issued` (`client_id`, `grant_id`), `oauth_auth_failed`, `oauth_verify_failed` (`err`). No line holds a
  token, a code, a code verifier or an email address.

The audit rows of OAuth belong to no organisation, so no owner's audit log shows them; read them on a read replica
(they are ids and codes, never a token):

```sql
select occurred_at, action, actor_type, target_id, details, host(ip) as ip
from audit_events
where action in ('oauth.refresh_reuse', 'oauth.grant_revoked', 'oauth.client_registered', 'oauth.client_changed')
  and occurred_at > now() - interval '1 day'
order by occurred_at desc
limit 200;
```

## First 5 minutes

1. **Registration flood**: count registrations by address and name over the day:
   `select host(registered_ip), client_name, count(*) from oauth_clients where kind = 'registered' and created_at > now() - interval '1 day' group by 1, 2 order by 3 desc limit 20`.
   A few addresses with many clients is abuse; one `client_name` from many addresses is a client's bug.
2. **Refresh token reuse**: group the day's `oauth.refresh_reuse` rows by `details->>'client_id'`. One client: read its
   `oauth_token_refused` lines (`reason` `refresh_reused` versus `refresh_race`, which is two requests within the
   grace and harmless). Several clients, starting at one time: check what was deployed then.
3. **Token checks failing**: check the database first (`/readyz` `checks.database`, `db_pool_waiting`), as in
   [api-availability.md](api-availability.md); the `oauth_verify_failed` lines carry the database error.

## Mitigations

### Turn registration off

`bun run admin flags kill specs.oauth_registration --reason "<incident>" --operator <your email>`
([kill-switches.md](kill-switches.md#specsoauth_registration)). New registrations answer 503 and new metadata-document
apps get the error page; the desktop app and every app already set up keep working, so nobody is signed out. Turn it
back on with `bun run admin flags set specs.oauth_registration --enabled true …` once the flood stops.

### Revoke a client's grants

One app is leaking tokens or misbehaving:

```bash
bun run admin oauth revoke-client --client <client id> --reason "<incident>" --operator <your email>            # sign everyone out of it
bun run admin oauth revoke-client --client <client id> --disable --reason "<incident>" --operator <your email>  # and keep it out
bun run admin oauth enable-client --client <client id> --reason "<incident>" --operator <your email>           # let it sign in again
```

Every live grant of the client is revoked with its tokens (`oauth.grant_revoked`, `reason` `admin`, one per grant)
and the change is recorded with your reason (`oauth.client_changed`). With `--disable` the client cannot sign anyone
in (authorize shows the error page `client_disabled`) and its tokens are refused until `enable-client`; people connect
it again afterwards. Nexgile's own client `nexgile-desktop-cloud` cannot be turned off this way (that would sign
everyone out of the desktop app until a deploy); its grants can be revoked when its tokens leaked.

### A person's app

A person who lost a machine or does not recognise an app revokes it on `/account/connected-apps` themselves; their
other apps keep working. Disabling or deleting the person (OPS-13, OPS-07) stops all of their tokens on the next
request.

### Database errors

Fix the database as [api-availability.md](api-availability.md) says; OAuth recovers by itself, and clients retry the
token endpoint after its `Retry-After`.

## When to escalate

- To the security owner (SEV2 at least) at once when refresh token reuse spans many clients or people, when a token
  shows up anywhere it should not (a log, a ticket, a public repository), or when a registration flood comes with
  consent pages that imitate a known app: follow [security-incident.md](security-incident.md).
- To the owner of HND-06 when `OAuthVerifyErrors` pages without a database problem, when one client's reuse comes
  back after it was revoked, or when turning registration off did not stop the flood.
