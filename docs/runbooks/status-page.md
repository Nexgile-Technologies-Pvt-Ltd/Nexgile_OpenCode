---
owner: OPS-04
last_reviewed: 2026-12-10
alerts: [StatusPageUpdaterFailing, StatusPageUpdaterSilent]
---
# Status page

Status: Draft (OPS-04 M3, #463). Alerts: `StatusPageUpdaterFailing` and `StatusPageUpdaterSilent` (tickets), in
`infra/observability/alerts/synthetics.yaml`. The page is Atlassian Statuspage at `status.cloud.nexgile.com` (D10),
outside every production cloud; the account is an owner item (#580 D). The web app's Help menu links it
(`NEXGILE_WEB_PUBLIC_STATUS_URL`).

## What it means

The page has seven components: Web app, Sign-in, API, Agent tasks, Git integration, Specs editing and MCP endpoint
(`infra/observability/statuspage/components.js`, which also says which alerts move each one: only alerts that clear
within about 15 minutes of a fix, so never a slow burn; Git integration has none). Two things change them:

- **The updater** (`statuspage/updater.js`): Synthetic Monitoring runs it every 60 seconds from each location, outside
  the hosting provider, as the check `nexgile-statuspage` of production. It reads production's Alertmanager and sets a
  component "Degraded performance" while one of its alerts fires (for example `SyntheticCheckFailing` for
  `nexgile-web` moves Web app), and back to "Operational" when none does. A silenced alert does not count. It only ever
  switches between those two: a component a person set to partial outage, major outage or maintenance, and every
  component an open incident or maintenance names, is left alone.
- **People**, during an incident ([incident-response.md](incident-response.md)): open an incident from the page's
  templates ("Incident start", "Incident update", "Resolved", "Planned maintenance", made from
  [comms-templates.md](comms-templates.md)) and set the components it affects. To hold a component at "Degraded
  performance" against the updater, name it in an open incident.

`StatusPageUpdaterFailing` (ticket): most of the updater's runs failed for 10 minutes. `StatusPageUpdaterSilent`
(ticket): it ran in the last 3 days but has reported no run for 30 minutes (its check was deleted or disabled, or
Synthetic Monitoring stopped running it). Either way the page itself still works and people can still update it, but
components no longer turn degraded by themselves.

## Dashboard

Synthetic Monitoring's page of the check `nexgile-statuspage` in production's Grafana (Testing & synthetics >
Synthetics > Checks): each run's log names what failed (`Alertmanager answered 401`, `Statuspage components answered
420`, `the page has no component …`) and every change it made (`Web app: operational -> degraded_performance
(SyntheticCheckFailing)`). In Explore: `probe_success{job="nexgile-statuspage"}` by `probe`.

## First 5 minutes

1. `StatusPageUpdaterSilent`: look for the check `nexgile-statuspage` in Synthetic Monitoring. Missing or disabled:
   see "The updater check missing" below. There and enabled: Synthetic Monitoring itself is in trouble (Grafana
   Cloud's status page); update components by hand meanwhile (step 6).
2. Otherwise read the last failed run's log. What it says decides the step below.
3. `Alertmanager answered 401` or `403`: the secret `nexgile-alerts-read-token` (an access policy token with
   `alerts:read`) expired or was revoked.
4. `Statuspage … answered 401`: the secret `nexgile-statuspage-token` (a Statuspage API key) was revoked;
   `420` or `429`: Statuspage's rate limit (one request a second per key), usually someone else's script using the
   same key.
5. `the page has no component …`: a component was renamed or deleted on the page. Run
   `bun infra/observability/apply.ts statuspage --env production --dry-run` to see what differs.
6. While it is down, update components by hand for any incident (incident-response.md, step 3).

## Mitigations

- **A token expired**: make a new one (Grafana Cloud access policy with `alerts:read`, or a Statuspage API key) and
  replace the secret in Synthetic Monitoring (Testing & synthetics > Synthetics > Configuration > Secrets). The next
  run uses it.
- **A component renamed or missing**: run `apply.ts statuspage --env production`; it makes the missing component again
  (a renamed one keeps its history under the old name: rename it back on the page instead).
- **The updater check missing or changed by hand**: the next production promotion's `apply.ts all` puts it back, or
  run `apply.ts synthetics --env production` now.
- **An incident template differs from comms-templates.md** (apply.ts says so): Statuspage's API cannot change a
  template, so edit it on the page, or delete it there and run `apply.ts statuspage` again.

## When to escalate

- During a SEV1 or SEV2 with the updater down: nothing to escalate; the incident lead updates the page by hand.
- Statuspage itself down (its own status page): tell customers by email from the support address
  ([comms-templates.md](comms-templates.md), "Email to organisation owners") for a SEV1.
