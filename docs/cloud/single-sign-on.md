# Single sign-on

Companies sign their people in to Nexgile Cloud and Specs with their own identity provider (Okta, Microsoft Entra ID,
Google Workspace and others). An organisation first proves it owns its email domains; the identity providers, the
routing of sign-ins by domain and the enforcement build on those domains.

This page grows with PLT-18 (issue #479), which lands in four parts:

| Part | What it adds | State |
|---|---|---|
| M1 | Verified domains, the daily re-check, `org.sso.manage`, the plan feature `features.sso` | on `main` |
| M2 | OpenID Connect providers, sign-in routing by domain and by organisation, just-in-time membership | coming |
| M3 | SAML 2.0 providers (the library choice is recorded here) | coming |
| M4 | Enforcement with the owners' break-glass, the settings page `/o/<slug>/settings/sso`, setup guides | coming |

The code is `apps/platform-api/src/modules/sso/`: `domains.ts` (the name rules, the token and its record),
`public-email-domains.ts`, `dns.ts` (`DomainTxtResolver`), `service.ts`, `store.ts` (`org_domains`), `handlers.ts`
(the routes), `jobs.ts` (the daily re-check) and `hooks.ts` (a deleted organisation's domains). The routes' schemas are `packages/platform-client/src/schemas/sso.ts`.

- [Who can do what](#who-can-do-what)
- [Verifying a domain](#verifying-a-domain)
- [Which names can be verified](#which-names-can-be-verified)
- [One organisation per domain](#one-organisation-per-domain)
- [The daily re-check and lapsed domains](#the-daily-re-check-and-lapsed-domains)
- [Routes](#routes)
- [Limits](#limits)
- [DNS lookups](#dns-lookups)
- [Records, audit events, logs and metrics](#records-audit-events-logs-and-metrics)
- [Trying it locally](#trying-it-locally)

## Who can do what

Single sign-on is configured by the organisation's **owners** only: the action `org.sso.manage`
([organisations-and-roles.md](organisations-and-roles.md)). Admins, editors and viewers get 403 on every route here;
someone outside the organisation gets 404.

Every change (adding, verifying or removing a domain) needs a sign-in within the last 5 minutes: otherwise the answer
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

## Routes

All `session` routes (an API token cannot change single sign-on), `scope: 'org'`:

| Route id | Method and path | Answer |
|---|---|---|
| `sso.domains.list` | `GET /api/v1/orgs/:orgId/domains` | 200 `{ items }`: every domain with its state, record and times |
| `sso.domains.create` | `POST /api/v1/orgs/:orgId/domains` `{ domain }` | 201, the domain (`pending`) with its record. `Idempotency-Key` is refused: the answer holds the token |
| `sso.domains.verify` | `POST /api/v1/orgs/:orgId/domains/:domainId/verify` | 200 `{ domain, check: { result, at } }`; 409 `domain_taken` |
| `sso.domains.delete` | `DELETE /api/v1/orgs/:orgId/domains/:domainId` | 204 |

A domain has `id`, `domain`, `state` (`pending`, `verified`, `lapsed`), `record` (`type`, `name`, `value`),
`createdAt`, `verifiedAt`, `lastCheckedAt` (the last check that found the record or found it missing),
`missingSince` (while a verified domain's record is missing) and `lapsedSince`. Every answer is sent with
`Cache-Control: no-store`.

The checks run in this order: authorization (404, 403), the domain of the path (404), the plan (402), a recent sign-in
for the writes (401), the counts below (429).

## Limits

| What | Per | Limit | Over it |
|---|---|---|---|
| Reads of the list | person | 60 a minute | 429 `rate_limited` with `Retry-After` |
| Writes (add, verify, remove) | person | 30 a minute | 429 |
| Writes (add, verify, remove), counted once the checks above passed | organisation | 30 an hour | 429 |
| Verify of one domain | domain | 10 an hour | 429 |
| Domains of one organisation | organisation | 20 | 409 `conflict`, `domain_limit` |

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
- Audit events ([audit-log.md](audit-log.md)), target `org_domain`: `sso.domain.added`, `sso.domain.verified`
  (`previous_state`), `sso.domain.lapsed` (actor `system`; `missing_days`, `missing_since`) and `sso.domain.removed`
  (the `state` it was in; `reason` `removed` by an owner or `org_deleted`). Their details hold the domain, never the
  token.
- Logs: `sso_domain_check` (organisation, domain id, domain, outcome, `via` `verify` or `recheck`, the DNS error code
  when unavailable), `sso_domain_taken`, `sso_domain_lapsed` (warn), `sso_domains_recheck_queued`. Never the token.
- Metric `sso_domain_checks_total{outcome}` (`found`, `missing`, `unavailable`). Many `unavailable` checks in a row
  point at the DNS servers of `PLATFORM_SSO_DNS_SERVERS` or the system's.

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

The integration suite is `apps/platform-api/test/sso-domains.integration.ts` (`bun run test:platform` with
`TEST_DATABASE_URL`); the unit tests are `bun test apps/platform-api/src/modules/sso`.
