---
owner: PLT-18
last_reviewed: 2026-12-02
alerts: [SsoSignInFailuresHigh, SsoBreakGlassFrequent, SsoCertificateExpiring]
---
# Single sign-on

Status: Draft (PLT-18, #479). Alerts: `SsoSignInFailuresHigh`, `SsoBreakGlassFrequent` and `SsoCertificateExpiring`
(tickets), in `infra/observability/alerts/sso.yaml`. How single sign-on works:
[single-sign-on.md](../cloud/single-sign-on.md).

Organisations sign their people in through their own identity provider (OpenID Connect or SAML). An organisation can
enforce it: members at its verified email domains must then sign in through the provider, and owners can still get in
through the default sign-in (the break-glass), which is recorded and told to the other owners. The three alerts are
about one organisation each; metrics never name an organisation, so the organisation is in the log line each alert
points at.

## What it means

### Many failed sign-ins

More than 20 sign-ins through one organisation's provider failed within 10 minutes
(`sso_sign_in_failures_excess_total`, log `sso_sign_in_failures_high`). Its people cannot sign in, and if it enforces
single sign-on they cannot use the organisation at all; its owners still can, through the break-glass. The likely
causes, most likely first:

- the organisation changed something at its identity provider (a rotated SAML certificate or client secret, a removed
  email attribute, an expired app registration): `signature_invalid`, `token_invalid`, `attribute_missing`. After the last day of
  its client secret (`oidc.clientSecretEndsOn`) every sign-in ends with `token_invalid`; an owner enters a new one at the provider,
  which stays on ([a new client secret](../cloud/single-sign-on.md#a-new-client-secret));
- its people are not assigned to the app at the provider, or its plan has no free seat for just-in-time membership:
  `denied`, `seats_full`;
- the provider is down or unreachable from platform-api: `provider_unavailable` (also in
  `sso_issuer_requests_total{outcome}`);
- clocks or a replay: `expired`, `replayed`, `not_in_response_to` (SAML);
- a bug of ours after a deploy, which shows as many organisations failing with the same reason.

It does not mean anyone got in who should not have: every one of these sign-ins was refused.

### Frequent break-glass

Owners of one organisation reached it without its enforced provider more than 3 times within 24 hours
(`sso_break_glass_excess_total`, log `sso_break_glass_frequent`). Each break-glass is one session or personal API token
of an owner; the other owners got an `sso.break_glass_used` notification each time. Usually the provider is broken and
the owners work around it; it can also mean an owner's account is being used by someone else, who has no access to the
provider.

### Certificate expiring

A signing certificate of an organisation's active SAML provider expires within 7 days (`sso_certificates_expiring_total`,
log `sso_certificate_expiring` with `days: 7`). The owners got an `sso.certificate_expiring` notification at 30 and at 7
days. When the certificate expires, every sign-in through the provider fails with `signature_invalid` unless the
provider already signs with a newer certificate that the organisation added.

## Dashboard

Until OPS-04 M2's dashboards exist, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Sign-ins through organisation providers by outcome:
  `sum by (kind, outcome) (increase(sso_sign_in_total{job="nexgile-platform-api"}[1h]))`.
- Calls to providers: `sum by (outcome) (increase(sso_issuer_requests_total{job="nexgile-platform-api"}[1h]))`.
- Enforcement: `sum(increase(sso_enforcement_refusals_total{job="nexgile-platform-api"}[1h]))` and
  `sum by (via) (increase(sso_break_glass_total{job="nexgile-platform-api"}[1d]))`.
- Which organisation: Loki `{service_name="nexgile-platform-api"} | json | event =~ "sso_sign_in_failures_high|sso_break_glass_frequent|sso_certificate_expiring"`
  (`org_id`, `provider_id`; never a token, an assertion or an email address). The individual failures are
  `event = "sso_sign_in_failed"` with `reason`, and `event = "sso_saml_refused"` for SAML with the check that refused.
- The organisation's audit log ([audit-log.md](../cloud/audit-log.md#searching)): `auth.sso.sign_in.failed`
  (`details.reason`), `sso.break_glass_used`, `sso.provider.*` and `sso.settings.changed` (who changed what, and when).

## First 5 minutes

1. Take `org_id` and `provider_id` from the alert's log line.
2. Many failed sign-ins: group that organisation's `auth.sso.sign_in.failed` rows of the last hour by
   `details.reason`. One reason that started at one time points at a change at the provider; compare with its
   `sso.provider.updated` rows (a change of ours) and with `sso_issuer_requests_total` (the provider unreachable). Check
   whether other organisations fail the same way (`sso_sign_in_total` by `outcome`): many at once is a bug or a network
   problem on our side.
3. Frequent break-glass: list the organisation's `sso.break_glass_used` rows (which owners, `via` session or token) and
   its failed sign-ins next to them. Failed sign-ins of the same owners: the provider is broken. No failed sign-ins and
   an owner who does not recognise the sessions (`me.sessions.list` shows them to that owner): treat it as an account
   takeover.
4. Certificate expiring: read the provider's certificates on `GET /api/v1/orgs/<org>/sso/providers/<provider>`
   (`saml.certificates`, with `notAfter`), and whether another certificate in the list is newer.

## Mitigations

- **A change at the organisation's provider:** nothing to change on our side. Tell the organisation's owners what the
  failures say (the reason, never a person's data) and point them at the setup guide of their provider
  ([single-sign-on.md](../cloud/single-sign-on.md)). Until it is fixed, an owner can turn enforcement off on
  `/o/<slug>/settings/sso`, or turn the provider off (its sessions end; members sign in through the default provider).
- **The provider is down or unreachable:** if only from us, check the outbound rules and DNS (`sso_issuer_requests_total`
  by `outcome`: `dns_failed`, `timeout`, `address_blocked`). If it locks members out of an enforcing organisation and
  its owners cannot act, `PLATFORM_SSO_ENFORCEMENT_OFF=1` on platform-api turns enforcement off for every organisation
  without a code change ([kill-switches.md](kill-switches.md); single sign-on itself keeps working). Remove it again
  once the provider is back.
- **A bug of ours (many organisations, one reason, since a deploy):** deploy the previous platform-api release again
  ([deploy.md](../cloud/deploy.md)); the kill switch above keeps enforcing organisations usable meanwhile.
- **Break-glass by an owner who does not recognise it:** follow [security-incident.md](security-incident.md): revoke
  that owner's sessions and personal tokens, then check the organisation's audit log for what they did.
- **Certificate expiring:** the owners add the provider's new certificate before the old one expires (a provider update
  that keeps one current certificate is a rotation and leaves the provider active). If it expires first, sign-ins fail
  until they do; turning enforcement off lets members use the default sign-in meanwhile.

## When to escalate

- To the security owner (SEV2 at least) at once when a break-glass looks like someone else using an owner's account,
  or when a sign-in that should have been refused appears as `auth.sso.sign_in.succeeded`.
- To the owner of PLT-18 when many organisations fail with the same reason, when the kill switch is needed, or when the
  alert keeps firing for an organisation whose owners say nothing changed.
