---
owner: OPS-04
last_reviewed: 2026-12-10
alerts: []
---
# Game days

Status: OPS-04 M3 (#463). Started by people: the on-call rota runs one before the first external user and at least every
90 days after, on staging. The launch gate's G12 ([checklist.md](../launch/checklist.md)) reads the log below and
fails when its newest row is older than 90 days, so only game days go in that table. The first one waits for the rota
and staging (#580 sections A and E).

## How to run one

1. **Prepare** (the secondary, a day before, without telling the primary): choose a scenario that pages, for example
   "the synthetic workspace's image pull is blocked" (`RunnerStartFailures`, SEV2) or "platform-api answers 503"
   (`ApiAvailabilityBudgetBurnFast`, SEV1). Write down how to cause it, how to undo it and the time limit (one hour).
   Tell the rest of the team when it happens so nobody else takes the page. Staging only; never production.
2. **Start** at the agreed time: cause the failure and note the time (UTC).
3. **Handle it** (the primary): only from the page, the alert's runbook and [incident-response.md](incident-response.md):
   acknowledge, declare, open the incident channel, update the status page's staging components, mitigate. The
   secondary watches and notes the times; they help only when asked, as they would in a real incident.
4. **Stop** when the SLIs are back within target, or at the time limit: undo the failure if it is still there.
5. **Record** a row below the same day, and fill in [postmortem-template.md](postmortem-template.md) for it within 5
   business days. Every gap the game day found (a runbook step that was missing or wrong, a page that did not arrive, a
   dashboard that did not help) gets an issue, listed in the row.

Targets: the page acknowledged within 15 minutes, and the status page updated within 15 minutes of declaring.

## Log

| Date | Environment | Scenario | People (roles) | Acknowledged after | Status page after | Mitigated after | What the runbook lacked | Issues |
|---|---|---|---|---|---|---|---|---|

## Other exercises

Exercises of single runbooks keep their record in the runbook itself and are not game days:

- the leaked secret case of [security-incident.md](security-incident.md#exercises) (OPS-05);
- the breach tabletop of [data-breach.md](data-breach.md#exercises) (OPS-07);
- restore drills in [dr-drill-log.md](dr-drill-log.md) (OPS-06);
- the alert drill (`bun run infra/observability/drill/drill.ts`, [observability.md](../cloud/observability.md)): every
  paging rule fires once against local Prometheus and Alertmanager and its page arrives at a webhook, in and outside
  business hours. It checks the rules and the routing, not the people.
