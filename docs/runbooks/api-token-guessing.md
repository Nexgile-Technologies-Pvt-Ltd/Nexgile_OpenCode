---
owner: PLT-14
last_reviewed: 2026-12-10
alerts: [ApiTokenGuessing]
---
# API token guessing

Status: Draft (OPS-04 M2, #463, for PLT-14). Alert: `ApiTokenGuessing` (page), in
`infra/observability/alerts/platform.yaml`. A revoked token still in use is the ticket `RevokedTokenInUse`
([platform-tickets.md](platform-tickets.md#revoked-token-in-use)); tokens themselves are
[docs/cloud/api-tokens.md](../cloud/api-tokens.md).

## What it means

More than 300 requests in 5 minutes carried a bearer token nobody issued (`api_token_auth_failures_total{reason="unknown"}`).
Someone is guessing tokens, or trying a list of leaked ones (from another service, a public repository, a breach).
Each such request answers 401; an address with more than 30 failed bearer authentications in a minute gets 429 for
every bearer request, even with a valid token, so most guessing stops itself per address. Many addresses at once is
the case this alert is for.

Tokens are long random strings stored as hashes, so guessing one is not practical; a leaked list is the real risk.

## Dashboard

The service overview's security row. In Explore:

- `sum by (reason) (rate(api_token_auth_failures_total{job="nexgile-platform-api"}[5m]))` (`malformed`, `unknown`,
  `expired`, `revoked`).
- `sum by (route) (rate(http_requests_total{status="401"}[5m]))`: which routes are tried.
- Logs: `{service_name="nexgile-platform-api"} | event="api_token_auth_failed"` (the reason, and the token id when
  one matched), and the same requests' `request` lines with status 401 for the addresses:
  `sum by (client_ip) (count_over_time({service_name="nexgile-platform-api"} | event="request" | status="401" [5m]))`.
  Logs never hold a token.

## First 5 minutes

1. How many addresses, and which networks? A handful of addresses is already held by the per-address limit; hundreds
   across one cloud provider or a residential proxy network is a distributed attempt.
2. Do any requests from the same addresses succeed (`request` lines with `principal="api_token"` and a 2xx status)?
   That would mean a valid token is among the list.
3. Do the tried tokens have our prefix and format (`malformed` low, `unknown` high)? A list of our own format points
   at a leak of real tokens from somewhere; `malformed` high is generic scanning.
4. Did a token appear in a public place (a GitHub secret-scanning alert to PLT-14's address, a report)?

## Mitigations

- **Distributed guessing with nothing succeeding**: block the networks at the edge (OPS-02's WAF rules or the load
  balancer's deny list) and keep watching the failures fall.
- **A real token in the list**: revoke it at once (an admin's `DELETE …/api-tokens/:tokenId`), read what it did (the
  audit log filtered by `actor_type = api_token` and its id) and tell the organisation's owners
  ([docs/cloud/api-tokens.md](../cloud/api-tokens.md#when-a-token-leaks)).
- **Load from the attempt hurting the API**: the per-address limit answers cheaply; if the database suffers, the edge
  block is the fix, not a feature switch.

## When to escalate

- A valid token used by the attacker: follow [security-incident.md](security-incident.md), SEV2 at least.
- Failures above 10,000 in 5 minutes or the API's availability falling ([api-availability.md](api-availability.md)):
  page the second person.
- Tell the owner of PLT-14 the next working day in every case.
