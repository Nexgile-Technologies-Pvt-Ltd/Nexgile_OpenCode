---
owner: PLT-03
last_reviewed: 2026-12-10
alerts: [SignInFailuresHigh]
---
# Sign-in failures

Status: Draft (OPS-04 M2, #463, for PLT-03). Alert: `SignInFailuresHigh` (page), in
`infra/observability/alerts/infrastructure.yaml`. Single sign-on for one organisation is [sso.md](sso.md); one
person who cannot get in is [account-recovery.md](account-recovery.md).

## What it means

More than 20% of sign-ins ended somewhere other than signed in, for 15 minutes, with at least 20 sign-ins in the
window (`auth_sign_in_total{outcome}`: `succeeded`, or the `/sign-in?error=` code). People land back on the sign-in
page with an error, so they cannot reach the product at all; people already signed in keep working until their
session expires.

The codes are listed in [docs/cloud/sign-in.md](../cloud/sign-in.md#errors-on-sign-inerror). Some failures are
people, not the system: `denied` (they declined at the provider), `signup_limited` and `domain_not_allowed`. A burst
of those is abuse or a misconfigured organisation, not an outage.

## Dashboard

The service overview's sign-in row. In Explore:

- By outcome: `sum by (outcome) (rate(auth_sign_in_total{job="nexgile-platform-api"}[15m]))`.
- The callback route: `sum by (status) (rate(http_requests_total{route="auth.callback"}[15m]))` and its latency.
- Logs: `{service_name="nexgile-platform-api"} | event=~"auth_callback_failed|auth_provider_failed|sso_sign_in_failed"`
  around the time it started.

## First 5 minutes

1. Which outcome grew?
   - `provider_unavailable` or `provider_error`: the account server (the OIDC provider) is down or slow (15 s per
     call), or `PLATFORM_OIDC_CLIENT_ID` and its secret changed. Check the provider's status page.
   - `token_invalid`: the provider's signing keys or issuer changed, or this service's clock is off.
   - `state_invalid` or `binding_mismatch`: cookies. A web deploy that changed the domain, a proxy that drops
     `__Host-` cookies, or many people pressing back and retrying.
   - `rate_limited` or `signup_limited`: one address or many hammering the callback; see
     [abuse.md](abuse.md). A company that begins from one office is not that: ask whether its domain is confirmed or its
     people were invited ([one network address](../cloud/organisations-and-roles.md#one-network-address)).
2. Did a platform-api or web deploy go out just before? A change of `PLATFORM_OIDC_*` or of the public URL?
3. Is it one organisation's single sign-on (`sso_unavailable`, `attribute_missing`, `seats_full`)? That is
   [sso.md](sso.md), and not every customer's problem.
4. Try it yourself, in a private window, against production.

## Mitigations

- **The provider down**: nothing to fix here; say so on the status page. People already signed in are not affected.
- **A changed client secret or setting**: put the right `PLATFORM_OIDC_*` values back and restart the instances.
- **A bad deploy**: roll it back (OPS-03's `cloud-rollback.yml`).
- **Abuse driving the ratio**: `cloud.signup` ([kill-switches.md](kill-switches.md)) stops new accounts while existing
  people still sign in; OPS-13's suspension for the addresses or organisations behind it.

## When to escalate

- Nobody can sign in for 15 minutes: SEV1, page the second person.
- One organisation's single sign-on: a ticket for the owner of PLT-18 and the customer's admin.
- Signs of credential stuffing (many `token_invalid` or `state_invalid` from few addresses): follow
  [security-incident.md](security-incident.md).
