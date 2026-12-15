---
owner: OPS-04
last_reviewed: 2026-12-10
alerts: [SyntheticCheckFailing, SyntheticCheckSilent]
---
# Synthetic check failing

Status: Draft (OPS-04 M3, #463). Alerts: `SyntheticCheckFailing` (page) and `SyntheticCheckSilent` (ticket), in
`infra/observability/alerts/synthetics.yaml`. The checks are `infra/observability/synthetics/` (Grafana Synthetic
Monitoring; the stack is an owner item, #580 D).

## What it means

A synthetic check runs every 60 seconds from each of three public locations outside the hosting provider, as a person
would, and failed at least 3 times in 5 minutes, seen from at least 2 locations. One location failing alone is its own
network and never pages. The alert's `job` says which check:

- **`nexgile-web`**: the web app's `index.html` or its entry script did not load from the CDN. People cannot open the
  app at all. Its runs are the "Web app availability" SLI (docs/cloud/slo.md), whose error-budget alerts are
  [web-app-availability.md](web-app-availability.md).
- **`nexgile-api`**: `GET /api/v1/orgs` without a session did not answer 401 `unauthenticated` through the CDN: the CDN
  cannot reach platform-api, or platform-api is down. The app opens but nothing in it works.
- **`nexgile-workspace`**: the synthetic person could not sign in through the real sign-in page, find the workspace
  `synthetic-ping` of the organisation `nexgile-synthetic`, open it through the gateway and make one round trip. People
  cannot sign in, or cannot reach their workspaces.

All three failing at once is almost always the CDN, DNS or the whole API; the workspace check alone points at sign-in
(the account server), the gateway or the runners.

### No results

`SyntheticCheckSilent` (ticket): a check has reported no run at all for 30 minutes. Nothing tells you whether the
service works: the check was deleted or turned off in Synthetic Monitoring, its probes are all offline, or Synthetic
Monitoring itself is down. Run `bun infra/observability/apply.ts synthetics --env <env> --dry-run`: it lists what differs
from the repository, and the deploy's next run puts the checks back.

## Dashboard

**Nexgile: SLO overview** ("Web app availability": 30 days, budget left, error ratio), and Synthetic Monitoring's own pages in the stack's Grafana
(Testing & synthetics > Synthetics > Checks): each run's result per location, its logs and, for the browser check, its
screenshots and timings. In Explore:

- Failures by check and location: `nexgile:synthetic_failures:5m`.
- The runs of one check: `probe_success{job="nexgile-workspace"}` (1 passed, 0 failed), by `probe`.
- What the platform saw at the same time: **Nexgile: service overview** and **Nexgile: gateway**.

## First 5 minutes

1. Acknowledge the page and follow [incident-response.md](incident-response.md): a failing `nexgile-web` or `nexgile-api`
   check from 2 locations is a SEV1 until shown otherwise (nobody can use the product), `nexgile-workspace` a SEV1 when
   people report it too, else a SEV2.
2. Open the failed run's log in Synthetic Monitoring: every check fails with the step it stopped at (`workspace check
   failed at gateway: closed 4102`, `index.html: status 503`, `GET /api/v1/orgs: status 502`).
3. Open the app yourself from a browser. If it works for you, compare the failing locations with where you are (a
   regional CDN or DNS problem shows at some locations only).
4. Was there a deploy in the last hour (the deploy markers on the dashboards)? A new web release whose entry script is
   missing from the bucket fails `nexgile-web` everywhere at once: roll back (below).
5. For `nexgile-workspace`, the step says where:
   - `signed in` failed: the sign-in page or the account server (look at `SignInFailuresHigh`,
     [sign-in-failures.md](sign-in-failures.md)); `legal` or `me` answering 403 is a platform-api problem;
   - `the synthetic workspace is listed` failed with "no organisation" or "no workspace": someone removed them; run
     `bun run scripts/ops/synthetic-setup.ts --env <env>` (with the synthetic person's NEXGILE_SYNTHETIC_USER) to make
     them again;
   - `the gateway handshakes` or `a round trip` failed: [gateway-connect.md](gateway-connect.md) for the gateway,
     [runner-start.md](runner-start.md) when it closed `4101 workspace_starting` for longer than its wake time.

## Mitigations

- **A bad web release or API deploy**: roll back (OPS-03's rollback: `deploy.ts` with the previous release), then let
  the check pass twice before resolving.
- **The CDN or DNS**: the provider's status page; the incident's status page update says the app is unreachable.
- **The synthetic person cannot sign in** (password rotated or the account locked): it is the check, not the product,
  when people can still sign in. Reset the person's password on the account server, update the secrets
  `nexgile-synthetic-email` and `nexgile-synthetic-password` in Synthetic Monitoring (Testing & synthetics > Synthetics
  > Configuration > Secrets), and silence the alert until the next run passes.
- **One location keeps failing alone**: it never pages; if it stays so for a day, swap it in `PROBES`
  (`infra/observability/synthetics/checks.ts`) and let the deploy apply it.

## When to escalate

- `nexgile-web` or `nexgile-api` failing for more than 15 minutes: SEV1, the incident lead and the status page now.
- The account server down (sign-in fails for people as well): its provider's support, with the time it started.
- Synthetic Monitoring itself down (every check silent): Grafana's status page; until it is back, the platform's own
  alerts still page.
