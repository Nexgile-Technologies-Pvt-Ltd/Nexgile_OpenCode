---
owner: OPS-04
last_reviewed: 2026-12-10
alerts: []
---
# Incident response

Status: OPS-04 M3 (#463). Started by people: whoever is paged, or whoever finds a problem customers feel, follows this
page from the first minute to the postmortem. The alert's own runbook ([README.md](README.md)) says what to check and
what to do; this page says how the incident is run around it. The on-call rota, the phones and Grafana IRM are owner
items on #580 (sections D and E): until they exist a page reaches nobody, and Aryan is on call.

## Severities

| Severity | What it is | Examples | Status page | Postmortem |
|---|---|---|---|---|
| SEV1 | The product is down, or data is exposed or lost, for many customers | the web app or the API answers errors for everyone; one organisation saw another's data; a database lost writes | within 15 min, then every 30 min | within 5 business days |
| SEV2 | A major feature is degraded, or one customer is fully down | workspaces do not start; tasks are lost; one organisation cannot sign in; a leaked secret someone may have used | within 15 min, then every 30 min | within 5 business days |
| SEV3 | A minor problem with a workaround | one page is slow; one Git provider's pushes retry; a ticket alert that needs a fix this week | only if customers ask | if it teaches something |

When in doubt, choose the higher severity: lowering it later costs nothing. A security incident is at least SEV2
([security-incident.md](security-incident.md)), and so is any possible exposure of personal data
([data-breach.md](data-breach.md)).

## On call

- **Rota:** at least two people, a primary and a secondary, each a week at a time, published in Grafana IRM's schedule
  `nexgile-primary` and `nexgile-secondary` (names and phone numbers live there, never in this repository; #580 E).
- **Paging:** Alertmanager sends `severity: page` to the IRM integration of `infra/observability/alertmanager/`
  (one notification per alert, repeated every hour while it fires). IRM's escalation chain for it notifies the
  primary on their phone (push, then a call), waits 15 minutes for an acknowledgement, then notifies the secondary, and
  repeats until someone acknowledges. `severity: ticket` goes to the second integration and pages nobody. Aryan sets
  up the schedules and the chain with the IRM account (#580 D and E).
- **Hours:** during the beta, 09:00 to 21:00 IST every day, nights best effort (D10). Rules labelled `hours: business`
  are held outside those hours and sent when they start; every other page goes out at once. At general availability:
  24 hours, a SEV1 acknowledged within 15 minutes.
- **Hand-over:** at the end of a shift, the outgoing person writes in the incident channel what is open, which alerts
  are silenced and until when.

## Running an incident

1. **Acknowledge** the page in IRM within 15 minutes (the secondary is paged after that). Open the alert's runbook
   from its `runbook_url`.
2. **Declare.** As soon as customers feel it, or might: choose the severity above and open an incident channel in the
   team's chat, one per incident, named `inc-<yyyymmdd>-<short-name>`. Its first message: severity, what customers notice,
   since when (UTC), who leads. Whoever declares leads until they hand it on in the channel.
3. **Status page** within 15 minutes of declaring, for SEV1 and SEV2: mark the affected components (Web app, Sign-in,
   API, Agent tasks, Git integration, Specs editing, MCP endpoint) and post the "Incident start" text of
   [comms-templates.md](comms-templates.md) (the page's "Incident start" template). The updater turns a component
   "degraded" by itself from the alerts and leaves the components of an open incident to you
   ([status-page.md](status-page.md)); the incident's own update is still posted by hand.
4. **Mitigate first.** Restore service before finding the cause: roll back the last deploy (`cloud-rollback.yml`,
   [deploy.md](../cloud/deploy.md#production-promotion-and-rollback-m3)), turn the feature off ([kill-switches.md](kill-switches.md)), scale, or fail over
   ([region-failover.md](region-failover.md)). Write each action and its time (UTC) in the channel as it happens: the
   channel is the incident's log.
5. **Update** the status page at least every 30 minutes, and whenever what customers notice changes ("Incident update"
   text). Say when the next update comes and keep that promise.
6. **Escalate** when the runbook's "When to escalate" says so, when the severity rises, or when nobody knows what to do
   next after 30 minutes: page the secondary from IRM, then the owner of the issue named in the alert's `owner` label.
7. **Pause the launch** when a cross-tenant exposure, confirmed data loss or a SEV1 longer than an hour happens, or the
   30-day error budget of any SLO is spent: stop sign-ups and invitations by [the pause rules](../launch/cloud.md#pausing).
   Personal data possibly seen by someone not entitled to it: follow [data-breach.md](data-breach.md) at once; it sets
   who is told and by when.
8. **Resolve** once the SLIs are back within target for 30 minutes: close the status page incident with the "Resolved"
   text, unmark the components, resolve the alert and say so in the channel.
9. **Follow up.** For SEV1 and SEV2, a blameless postmortem within 5 business days with
   [postmortem-template.md](postmortem-template.md), and an issue for each action item. A runbook that was missing or
   wrong is fixed in the same week ([README.md](README.md#reviews)).

A ticket raised by support becomes an incident by [support-escalation.md](support-escalation.md); a problem in a
provider (GitHub, an AI provider) by [github-outage.md](github-outage.md) and
[ai-provider-outage.md](ai-provider-outage.md).

## Exercises

The rota runs a game day on staging before the first external user and at least every 90 days after:
[game-days.md](game-days.md) says how and logs each one.
