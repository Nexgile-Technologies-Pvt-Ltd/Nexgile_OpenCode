---
owner: OPS-04
last_reviewed: 2026-12-10
alerts: [WebAppAvailabilityBudgetBurnFast, WebAppAvailabilityBudgetBurnSlow, WebAppAvailabilityBudgetBurnTicket]
---
# Web app availability

Status: Draft (OPS-04 M3, #463). Alerts: `WebAppAvailabilityBudgetBurnFast`, `WebAppAvailabilityBudgetBurnSlow` (page)
and `WebAppAvailabilityBudgetBurnTicket` (ticket), in `infra/observability/alerts/synthetics.yaml`.

## What it means

The web app is failing to load often enough to spend its error budget too fast. The SLI is the synthetic check
`nexgile-web` (`infra/observability/synthetics/web.js`): every 60 seconds, from each of three public locations outside
the hosting provider, it loads `index.html` and the entry script it names through the CDN. The SLO is 99.9% of runs
over 30 days at the beta (docs/cloud/slo.md), counted as most locations see it: each location's share of failed runs,
and of those the middle one, so one location's own network never spends the budget.

- **Fast** (page): 2% of the 30-day budget in an hour, about one minute in sixty with the app down for most locations.
- **Slow** (page): 5% in 6 hours.
- **Ticket**: 10% in 3 days, the SLO's own rate.

It can page while [`SyntheticCheckFailing`](synthetic-check-failing.md) does not: that one needs 3 failed runs within 5
minutes, and an app that fails now and then (a flapping CDN edge, a release whose assets are only partly uploaded,
a slow origin that sometimes times out) spends the budget without ever failing 3 times in the same 5 minutes. People
see a blank page or a page that does not load, then a reload works.

## Dashboard

**Nexgile: SLO overview**, "Web app availability": 30 days, budget left and the error ratio. In Explore:

- The error ratio over each window: `nexgile:web_errors:ratio_rate5m`, `nexgile:web_errors:ratio_rate1h`.
- Each location's runs: `probe_success{job="nexgile-web"}` by `probe` (1 passed, 0 failed).
- Synthetic Monitoring's pages in the stack's Grafana (Testing & synthetics > Synthetics > Checks > `nexgile-web`): each
  failed run's log names the step (`index.html: status 503`, `entry script: status 404`) and its timings.

## First 5 minutes

1. Acknowledge the page and follow [incident-response.md](incident-response.md): the fast burn is a SEV2 (some people
   cannot open the app some of the time), a SEV1 when `SyntheticCheckFailing` fires for `nexgile-web` too.
2. Open the failed runs' logs in Synthetic Monitoring. Which step fails, and is it the same each time?
   - `index.html` with a 5xx or a timeout: the CDN or its origin (the web bucket);
   - `index.html holds the app` failing: the CDN answers with something else (an error page, a stale or empty object);
   - `entry script` with a 404: index.html names assets the CDN does not have, so a release went out half uploaded or
     the CDN still serves an old index.html for some edges.
3. Was there a web deploy in the last hours (the deploy markers)? A release that fails now and then at some edges often
   is the cache: some edges hold the new index.html before the assets.
4. Which locations fail? All three now and then points at the origin or the release; two of three at a CDN region.

## Mitigations

- **A bad or half-uploaded release**: roll back (OPS-03's rollback: `deploy.ts` with the previous release), or upload
  the missing assets and invalidate `/index.html` at the CDN; then watch two more runs pass at every location.
- **The CDN or its origin**: the provider's status page; the status page update says the app does not load for some
  people. Nothing in the platform needs to restart, since the web app is static files.
- **The check itself** (every person can open the app, but runs fail at one step only for the probes): fix the script
  in `infra/observability/synthetics/` and let the deploy apply it. Do not silence the slow burn for longer than the
  fix takes: it is the budget people feel.

## When to escalate

- The fast burn for more than 30 minutes, or with `SyntheticCheckFailing` for `nexgile-web`: SEV1, the incident lead
  and the status page now.
- The ticket: the budget runs out within the 30 days at this rate. Once it is spent, the error-budget policy of
  [slo.md](../cloud/slo.md#error-budget-policy) applies: only fixes and reliability work go to production.
