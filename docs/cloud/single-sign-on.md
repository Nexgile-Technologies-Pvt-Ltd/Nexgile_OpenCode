# Single sign-on

Companies sign their people in to Nexgile Cloud and Specs with their own identity provider (Okta, Microsoft Entra ID,
Google Workspace and others). An organisation first proves it owns its email domains; the identity providers, the
routing of sign-ins by domain and the enforcement build on those domains.

This page grows with PLT-18 (issue #479), which lands in four parts:

| Part | What it adds | State |
|---|---|---|
| M1 | Verified domains, the daily re-check, `org.sso.manage`, the plan feature `features.sso` | on `main` |
| M2 | OpenID Connect providers, sign-in routing by domain and by organisation, just-in-time membership | on `main` |
| M3 | SAML 2.0 providers (the library choice is recorded here) | coming |
| M4 | Enforcement with the owners' break-glass, the settings page `/o/<slug>/settings/sso`, setup guides | coming |

The code is `apps/platform-api/src/modules/sso/`: `domains.ts` (the name rules, the token and its record),
`public-email-domains.ts`, `dns.ts` (`DomainTxtResolver`), `service.ts`, `store.ts` (`org_domains`), `handlers.ts`
(the domain routes), `jobs.ts` (the daily re-check and the hourly cleanup) and `hooks.ts` (a deleted organisation's
domains and providers); for the providers `providers-store.ts` (`org_identity_providers`), `provider-handlers.ts`
(their routes), `oidc-provider.ts` (`OrgOidcProvider`), `outbound.ts` (every call to a provider),
`attribute-map.ts`, `sign-in.ts` (starting a sign-in), `auth-handlers.ts` (the public sign-in routes) and `jit.ts`
(just-in-time membership). The routes' schemas are `packages/platform-client/src/schemas/sso.ts`.

- [Who can do what](#who-can-do-what)
- [Verifying a domain](#verifying-a-domain)
- [Which names can be verified](#which-names-can-be-verified)
- [One organisation per domain](#one-organisation-per-domain)
- [The daily re-check and lapsed domains](#the-daily-re-check-and-lapsed-domains)
- [Identity providers](#identity-providers)
- [Signing in through an organisation's provider](#signing-in-through-an-organisations-provider)
- [Accounts, membership and sessions](#accounts-membership-and-sessions)
- [Calls to the provider](#calls-to-the-provider)
- [Routes](#routes)
- [Limits](#limits)
- [DNS lookups](#dns-lookups)
- [Records, audit events, logs and metrics](#records-audit-events-logs-and-metrics)
- [Trying it locally](#trying-it-locally)

## Who can do what

Single sign-on is configured by the organisation's **owners** only: the action `org.sso.manage`
([organisations-and-roles.md](organisations-and-roles.md)). Admins, editors and viewers get 403 on every route here;
someone outside the organisation gets 404.

Every change (of a domain or an identity provider, and a provider's Test) needs a sign-in within the last 5 minutes: otherwise the answer
is 401 `reauth_required` with `details.signInUrl`, which signs the owner in again and comes back. Reading the list does
not.

Single sign-on is a plan feature: the organisation's plan needs `"features": { "sso": true }`
([usage-and-quotas.md](usage-and-quotas.md)). Without it every route answers 402 `quota_exceeded` with
`details.limitKey: 'features.sso'`. Which plans include it is a product decision recorded in the plans file; the test
plan `sso-test` in `apps/platform-api/test/fixtures/plans/dev-plans.json` has it.

## Verifying a domain

1. An owner adds the domain (`POST /api/v1/orgs/:orgId/domains` with `{ "domain": "acme.com" }`). It is `pending`,
   and the answer holds the record to publish:

   | Type | Name | Value |
   |---|---|---|
   | `TXT` | `_nexgile-verification.acme.com` | `nexgile-domain-verification=<token>` |

2. The owner adds that TXT record at the domain's DNS provider. Other TXT records of the name may stay.
3. Verify (`POST …/domains/:domainId/verify`) looks the record up. When one of the name's TXT records holds the value,
   the domain is `verified`. The answer always says what the check found in `check.result`:
   - `found`: verified (or, for a domain already verified, the check is recorded);
   - `missing`: no record with this value yet. DNS changes can take minutes to hours to reach every server; try again
     later;
   - `unavailable`: DNS did not answer. Nothing changed; try again later.

The token is 32 random bytes. The database keeps its SHA-256, which a record is compared with, and the token encrypted
with the organisation's data key ([secrets-and-keys.md](secrets-and-keys.md)), so an owner can see the record again in
the list. The token proves nothing by itself: what proves the organisation owns the domain is that it could publish
the record.

A domain also verifies the names under it only if they are added and verified themselves: `acme.com` and
`eu.acme.com` are two domains.

## Which names can be verified

A domain is a DNS name an email address can end in. It is stored in lower case, international names in punycode
(`bücher.de` is `xn--bcher-kva.de`), without a trailing dot. These are refused with 400 `validation_failed`
(`details[0].path` is `body.domain`):

- an IP address, a wildcard (`*.acme.com`), an email address, a URL;
- a name of one label (`intranet`), or of more than 253 characters, or with a label that is not 1 to 63 of
  `a-z 0-9 -` (no `-` first or last), or that ends in a numeric label;
- a special-use name: `localhost`, `.local`, `.invalid`, `.onion`, `.arpa`, `.internal`, `.alt`;
- a common public suffix on its own (`co.uk`, `com.au`, `github.io` and a few more). Names under them are fine
  (`acme.co.uk`). This is not a full public suffix list; the record is what proves ownership.

Public email domains, where anyone can get an address (`gmail.com`, `outlook.com`, `icloud.com`, `proton.me` and the
others in `public-email-domains.ts`), and names under them are refused with 400 `domain_not_allowed`. Their addresses
belong to the provider's users, not to one company. The list is reviewed by the security owner (OPS-05); add a
provider there when it gives addresses to the public.

Adding a domain the organisation already has is 409 `conflict` with `details.reason: 'domain_exists'`. An
organisation has at most 20 domains in any state (`SSO_DOMAINS_MAX`): the next is 409 `conflict` with
`details.reason: 'domain_limit'`.

## One organisation per domain

Any organisation may add any domain and get its own token, but only one can have it `verified`. When another
organisation has verified it, Verify answers 409 `domain_taken`, which never names that organisation. Two
organisations verifying one domain at the same moment end with one `verified`: a partial unique index on
`org_domains (domain) where state = 'verified'` decides, across organisations, whatever row-level security shows.

When the domain changes hands, its new owner removes the old record and publishes their own. The old organisation's
domain lapses after 7 days without its record (below), or its owner removes it; the new organisation can then verify
it.

## The daily re-check and lapsed domains

`sso.domains.recheck` runs every day on the worker. It lists the verified domains of every organisation and queues
one `sso.domains.recheck_one` per domain, which looks the record up again:

- found: the domain stays verified, and any count of missing days starts again;
- missing: one more day without the record (at most one per UTC day, so a job that runs twice counts once). After
  **7 days in a row** without it, the domain is `lapsed`: it no longer counts for single sign-on, the event
  `sso.domain.lapsed` is audited, and every owner gets one `sso.domain_lapsed` notification
  ([notifications.md](notifications.md)), by email too;
- DNS did not answer: nothing changes. A DNS outage never lapses a domain.

An owner verifies a lapsed domain again with Verify once the record is back; it is then verified afresh.

## Identity providers

An organisation has at most 5 identity providers and at most one `active` one. M2 adds OpenID Connect providers
(`kind: 'oidc'`); SAML comes with M3. An owner registers Nexgile as a web application (a confidential client) at the
provider, with the redirect URI the provider's answer shows (`redirectUri`, always
`<PLATFORM_PUBLIC_URL>/api/v1/auth/sso/oidc/callback`), and gives:

| Field | What |
|---|---|
| `displayName` | 1 to 80 characters |
| `oidcIssuer` | the issuer URL (at most 2,048 characters): `https:` outside `development` and `test`, no user name, query or fragment; stored without a trailing `/` |
| `oidcClientId`, `oidcClientSecret` | at most 512 characters each. The secret is stored only encrypted with the organisation's data key (PLT-09 `encryptForOrg`, label `idp-secret`, the provider's id in the authenticated data) and never answered: a provider shows `hasClientSecret: true` |
| `attributeMap` | `{ email, name }`: the claim names for the person's email and name (at most 128 characters each); `email` and `name` by default. Microsoft Entra ID without an `email` claim: `{ "email": "upn" }` |
| `jitEnabled`, `defaultRole` | just-in-time membership (off by default) and its role, `viewer` (default) or `editor` |
| `sessionMaxHours` | 1 to 168 (default 24): how long a session made through the provider lasts at most |

A provider goes `draft` → `tested` → `active`, and any state → `disabled`:

- **Test** (`POST …/sso/providers/:providerId/test`) reads the issuer's discovery document, checks the endpoints the
  server will call (see [Calls to the provider](#calls-to-the-provider)) and answers `{ url }`: the provider's sign-in
  page for this browser, with the owner's email as `login_hint`. An unreachable or refused issuer answers 400
  `validation_failed` naming `oidcIssuer` and why. The test changes no session: back from the provider, the browser
  goes to `/o/<slug>/settings/sso?test=succeeded` or `?test=failed&reason=<code>`, a draft becomes `tested`, and the
  provider shows what it received (`lastTest.attributes`, every claim but the protocol ones, at most 50 of 512
  characters) for 10 minutes; the hourly `sso.cleanup` job clears them. A test started before the issuer, client id or
  secret changed fails with `config_changed`.
- **Activate** works only from `tested` (409 `not_tested`); a second active provider is refused (409
  `active_provider_exists`), also when two owners activate two providers at the same moment (a unique index decides).
- **Update** of the issuer, client id or secret makes a tested provider a draft again; for the active provider it is
  refused (409 `provider_active`: disable it first). Other fields change in any state.
- **Disable** and **delete** revoke every session the provider made (`revoked_reason: 'sso_provider_disabled'`; those
  people sign in again through the default provider); a disabled provider cannot be tested again (409
  `provider_disabled`): add it again. A deleted organisation's providers are deleted by its `onOrgDeleted` hook, after
  their sessions are revoked.

## Signing in through an organisation's provider

- **By email domain.** `GET /api/v1/auth/sign-in?loginHint=<email>` ([sign-in.md](sign-in.md)) starts the sign-in at
  the organisation's provider when the email's domain is `verified` by an organisation whose provider is `active`;
  any other email signs in through the default provider as before. The lookup is one query by the domain.
- **By organisation.** `GET /api/v1/auth/sso/:orgSlug?returnTo=<path>` (a "Sign in with your company" link) starts
  it at that organisation's active provider. An unknown slug and an organisation without an active provider both
  answer `/sign-in?error=sso_unavailable`, so slugs are not revealed.
- **Discover.** `POST /api/v1/auth/sso/discover` `{ email }` answers `{ method: 'sso' }` for an email that would go
  to an organisation's provider, `{ method: 'default' }` otherwise; never which organisation.

The attempt, its binding cookie, `returnTo` (a relative path, else `/`), PKCE S256, `state` and `nonce` are those of
the default sign-in ([sign-in.md](sign-in.md)); the attempt also names the organisation and the provider, and the
callback `GET /api/v1/auth/sso/oidc/callback` accepts only such attempts (and the default callback only its own). The
same lockout counts failed callbacks of both. The provider must still be `active` when the browser comes back
(otherwise `/sign-in?error=provider_unavailable`). Errors the person can see: those of [sign-in.md](sign-in.md), plus
`sso_unavailable`, `attribute_missing` (the provider sent no usable email) and `seats_full`.

## Accounts, membership and sessions

- The identity is stored as provider `org:<providerId>` with the ID token's `sub`.
- **Linking.** A person who already has an account with the same email is linked to the new identity only when the
  email's domain is verified by this organisation (its provider speaks for those mailboxes). Otherwise the default
  rule stands: `/sign-in?error=account_exists`. Outside the organisation's verified domains the provider's email
  counts as unverified, whatever its `email_verified` claim says, so it never accepts another organisation's
  invitation.
- **Just-in-time membership.** With `jitEnabled`, a person who is not a member gets one with `defaultRole`, under the
  same seat count as invitations (the plan's `members.max`): a full organisation refuses the sign-in with
  `seats_full` before any session is made. A person whom an owner or admin removed after they last joined gets no
  membership (`jit_skipped: 'removed'` in the audit row) until they accept a new invitation. The owners and admins
  hear of a new member as for an invitation.
- **Sessions** made through the provider record it (`user_sessions.identity_provider_id`) and end at most
  `sessionMaxHours` after they start, so a person removed at the company's provider loses access within that time.

## Calls to the provider

The issuer is customer input that the server fetches, so outside `development` and `test` every call (discovery,
token, keys, userinfo) goes through `safeFetch` (`apps/platform-api/src/http/safe-fetch.ts`): `https:` only, every
address the host resolves to must be public (no loopback, private, link-local such as `169.254.169.254`, or other
reserved ranges), no redirects, 10 s, an answer of at most 1 MiB. Test checks the token, keys and userinfo endpoints of
the discovery document the same way before a sign-in starts, whatever their host. In `development` and `test` the
fake providers run on this machine, so plain `http:` and loopback are allowed with the same time and size caps and no
redirects.

The code is exchanged with the client secret as `client_secret_basic`. The ID token is checked by platform-api, not by
a remote key set: its signature against the provider's JWKS (read through the same rules, kept an hour, read again once
for an unknown key id), the issuer, the audience (the client id), the expiry with 60 s of skew, the nonce and a
subject. When the ID token has no email, userinfo of the same subject fills it. Discovery is kept an hour per
configuration, and the last good copy is used when a refresh fails.

## Routes

The owner's routes are all `session` routes (an API token cannot change single sign-on), `scope: 'org'`:

| Route id | Method and path | Answer |
|---|---|---|
| `sso.domains.list` | `GET /api/v1/orgs/:orgId/domains` | 200 `{ items }`: every domain with its state, record and times |
| `sso.domains.create` | `POST /api/v1/orgs/:orgId/domains` `{ domain }` | 201, the domain (`pending`) with its record. `Idempotency-Key` is refused: the answer holds the token |
| `sso.domains.verify` | `POST /api/v1/orgs/:orgId/domains/:domainId/verify` | 200 `{ domain, check: { result, at } }`; 409 `domain_taken` |
| `sso.domains.delete` | `DELETE /api/v1/orgs/:orgId/domains/:domainId` | 204 |
| `sso.providers.list` | `GET /api/v1/orgs/:orgId/sso/providers` | 200 `{ items }` |
| `sso.providers.create` | `POST /api/v1/orgs/:orgId/sso/providers` | 201, the provider (`draft`); 409 `provider_limit`. `Idempotency-Key` is refused: the request holds the secret |
| `sso.providers.get` | `GET /api/v1/orgs/:orgId/sso/providers/:providerId` | 200 |
| `sso.providers.update` | `PATCH /api/v1/orgs/:orgId/sso/providers/:providerId` | 200; 409 `provider_active` |
| `sso.providers.delete` | `DELETE /api/v1/orgs/:orgId/sso/providers/:providerId` | 204 |
| `sso.providers.test` | `POST /api/v1/orgs/:orgId/sso/providers/:providerId/test` | 200 `{ url }` and the sign-in cookie; 400 naming `oidcIssuer`; 409 `provider_disabled` |
| `sso.providers.activate` | `POST /api/v1/orgs/:orgId/sso/providers/:providerId/activate` | 200; 409 `not_tested`, `active_provider_exists` |
| `sso.providers.disable` | `POST /api/v1/orgs/:orgId/sso/providers/:providerId/disable` | 200 |

The sign-in routes are public (`scope: 'none'`):

| Route id | Method and path | Answer |
|---|---|---|
| `sso.auth.start` | `GET /api/v1/auth/sso/:orgSlug?returnTo` | 302 to the provider, or `/sign-in?error=sso_unavailable` |
| `sso.auth.discover` | `POST /api/v1/auth/sso/discover` `{ email }` | 200 `{ method: 'sso' \| 'default' }` |
| `sso.auth.oidcCallback` | `GET /api/v1/auth/sso/oidc/callback` | 302 to `returnTo` with the session cookie, to the settings page after a test, or to `/sign-in?error=<code>` |

A provider has `id`, `kind`, `displayName`, `state` (`draft`, `tested`, `active`, `disabled`), `oidc` (`issuer`,
`clientId`, `hasClientSecret`, `redirectUri`), `attributeMap`, `jitEnabled`, `defaultRole`, `enforced` (M4),
`sessionMaxHours`, `testedAt`, `lastTest` (`at`, `outcome`, `reason`, `attributes`; null after 10 minutes),
`createdAt` and `updatedAt`.

A domain has `id`, `domain`, `state` (`pending`, `verified`, `lapsed`), `record` (`type`, `name`, `value`),
`createdAt`, `verifiedAt`, `lastCheckedAt` (the last check that found the record or found it missing),
`missingSince` (while a verified domain's record is missing) and `lapsedSince`. Every answer is sent with
`Cache-Control: no-store`.

The checks run in this order: authorization (404, 403), the domain or provider of the path (404), the plan (402), a
recent sign-in for the writes (401), the counts below (429).

## Limits

| What | Per | Limit | Over it |
|---|---|---|---|
| Reads of the list | person | 60 a minute | 429 `rate_limited` with `Retry-After` |
| Writes (domains: add, verify, remove; providers: create, update, delete, test, activate, disable) | person | 30 a minute | 429 |
| The same writes, counted once the checks above passed | organisation | 30 an hour | 429 |
| Verify of one domain | domain | 10 an hour | 429 |
| Domains of one organisation | organisation | 20 | 409 `conflict`, `domain_limit` |
| Identity providers of one organisation | organisation | 5 | 409 `conflict`, `provider_limit` |
| Sign-in starts (`sso.auth.start`), `discover`, callbacks | IP address | 20 a minute each (callbacks also 200 a minute in all) | 429 |
| Failed callbacks | IP address | 10 in 10 minutes, shared with the default callback | 429 |

[limits.md](limits.md) lists them with every other limit.

## DNS lookups

Every lookup goes through one `DomainTxtResolver` (`dns.ts`), chosen by `PLATFORM_SSO_DNS_RESOLVER`
([platform-api.md](platform-api.md)):

- `system` (the default): `node:dns/promises`' `Resolver` (c-ares in Bun) with 5 s per try, 2 tries and 12 s in all.
  `PLATFORM_SSO_DNS_SERVERS` (a comma list of IP addresses, `<IPv4>:<port>` or `[<IPv6>]:<port>`) sends the lookups
  to those servers instead of the system's.
- `dev-test-tld` (development and test only; startup stops elsewhere): answers the expected record for any name under
  the reserved `.test` top-level domain and nothing for any other name, so the local stack and the end-to-end tests
  verify `acme.test` without DNS.

What a lookup means: TXT records (compared with the token), no record (NXDOMAIN, or a name without TXT data), or
unavailable (a timeout, `SERVFAIL`, a refused or unreachable server). On Bun 1.3.10, checked against a DNS server on
the same machine for this issue: a name without TXT data answers `ENOTFOUND` (Node answers `ENODATA`), and a TXT
record of several strings comes back as one record per string (Node joins them). The resolver treats both codes as
"no record", and the comparison tries each string and each record's strings joined. The value fits in one string, as
providers' forms publish it.

## Records, audit events, logs and metrics

- `org_domains` (migration `0032_sso_domains.sql`), one row per domain of an organisation, under the tenant
  convention ([database.md](database.md)). When an organisation is deleted, its `onOrgDeleted` hook (`hooks.ts`,
  [organisations-and-roles.md](organisations-and-roles.md)) deletes its domains, each audited `sso.domain.removed`
  with `reason: 'org_deleted'`, so a domain it had verified is free for another organisation at once.
- `org_identity_providers` (migration `0033_sso_providers.sql`), one row per provider, under the tenant convention;
  `config_version` grows with each change of the issuer, client id or secret. `user_sessions.identity_provider_id`
  (null: the default provider) and the provider, organisation and purpose of `sign_in_attempts`.
- Audit events ([audit-log.md](audit-log.md)), target `org_domain`: `sso.domain.added`, `sso.domain.verified`
  (`previous_state`), `sso.domain.lapsed` (actor `system`; `missing_days`, `missing_since`) and `sso.domain.removed`
  (the `state` it was in; `reason` `removed` by an owner or `org_deleted`). Their details hold the domain, never the
  token.
- Audit events of providers, target `org_identity_provider`: `sso.provider.created` (`kind`, the issuer's `host`),
  `.updated` (the names of the fields; `reset` when it became a draft again), `.tested` (null or the failure
  `reason`), `.activated`, `.disabled` (`previous_state`) and `.removed` (`kind`, `state`, `reason` `removed` or
  `org_deleted`). Of sign-ins, in the organisation's log: `auth.sso.sign_in.succeeded` (target the session;
  `provider_id`, `user_id`, `created`, `linked`, `jit` and `jit_skipped`) and `auth.sso.sign_in.failed` (`provider_id`,
  the sign-in error code as `reason`), besides the `auth.sign_in.*` rows of every sign-in; `sso.member.jit_added`
  (`role`, `provider_id`; in the activity feed as `member.joined`). Never the secret, a token or a claim.
- Logs: `sso_domain_check` (organisation, domain id, domain, outcome, `via` `verify` or `recheck`, the DNS error code
  when unavailable), `sso_domain_taken`, `sso_domain_lapsed` (warn), `sso_domains_recheck_queued`. Never the token.
- Logs of providers: `sso_sign_in_failed` (warn: organisation, provider, the reason; never a token, the ID token or
  the secret), `sso_provider_tested`, `sso_provider_test_refused` (why the issuer was refused),
  `sso_provider_sessions_revoked`, `sso_org_deleted`; a sign-in's `auth_sign_in` line names the provider
  `org:<providerId>`.
- Metric `sso_domain_checks_total{outcome}` (`found`, `missing`, `unavailable`). Many `unavailable` checks in a row
  point at the DNS servers of `PLATFORM_SSO_DNS_SERVERS` or the system's.
- Metric `sso_sign_in_total{kind,outcome}`: sign-ins through organisation providers (`kind` `oidc`), `succeeded` or
  the sign-in error code; an owner's test is not counted. On-call answers "why can't this person sign in" from the
  organisation's `auth.sso.sign_in.failed` rows.
- Metric `sso_issuer_requests_total{outcome}`: calls to providers, `ok`, `http_error` (500 or more) or why the call
  was refused or lost (`address_blocked`, `scheme`, `dns_failed`, `timeout`, `redirect`, `too_large`, `network`, …).

## Trying it locally

On the local stack ([local-stack.md](local-stack.md)), with `PLATFORM_SSO_DNS_RESOLVER=dev-test-tld` in
`infra/.env.local`:

```bash
cd apps/platform-api
bun --env-file=../../infra/.env.local scripts/plans.ts upsert --file test/fixtures/plans/dev-plans.json
bun --env-file=../../infra/.env.local scripts/plans.ts assign --org acme-dev --plan sso-test --operator manual
```

Then, signed in as the owner with the terminal recipe of [sign-in.md](sign-in.md) (`JAR`, `CSRF`, `ORG`):

```bash
curl -s -b $JAR -H "x-csrf-token: $CSRF" -H "origin: $BASE" -H 'content-type: application/json' \
  -d '{"domain":"acme.test"}' "$BASE/api/v1/orgs/$ORG/domains"          # 201, state pending, the TXT record
curl -s -b $JAR -H "x-csrf-token: $CSRF" -H "origin: $BASE" -X POST \
  "$BASE/api/v1/orgs/$ORG/domains/<id>/verify"                          # 200, state verified, check found
```

Then Acme's own provider: a second development identity on another port, which requires the client secret
`dev-only` like the first.

```bash
bun scripts/dev-oidc.ts --port 9401                                    # prints PLATFORM_OIDC_ISSUER=http://127.0.0.1:9401
curl -s -b $JAR -H "x-csrf-token: $CSRF" -H "origin: $BASE" -H 'content-type: application/json' \
  -d '{"kind":"oidc","displayName":"Acme dev","oidcIssuer":"http://127.0.0.1:9401","oidcClientId":"nexgile-web-dev","oidcClientSecret":"dev-only","attributeMap":{"email":"email","name":"name"}}' \
  "$BASE/api/v1/orgs/$ORG/sso/providers"                               # 201, draft, hasClientSecret: true
URL=$(curl -s -b $JAR -c $JAR -H "x-csrf-token: $CSRF" -H "origin: $BASE" -X POST \
  "$BASE/api/v1/orgs/$ORG/sso/providers/<id>/test" | jq -r .url)
curl -s -b $JAR -c $JAR -L "$URL" -o /dev/null -w '%{url_effective}\n'  # ends on /o/acme-dev/settings/sso?test=succeeded
curl -s -b $JAR -H "x-csrf-token: $CSRF" -H "origin: $BASE" -X POST \
  "$BASE/api/v1/orgs/$ORG/sso/providers/<id>/activate"                  # 200, active
curl -s -c /tmp/nexgile-editor.jar -b /tmp/nexgile-editor.jar -L \
  "$BASE/api/v1/auth/sign-in?loginHint=editor@acme.test&returnTo=/api/v1/me"   # signed in through port 9401
```

The integration suites are `apps/platform-api/test/sso-domains.integration.ts` and `sso-oidc.integration.ts` (`bun
run test:platform` with `TEST_DATABASE_URL`); the unit tests are `bun test apps/platform-api/src/modules/sso`.
