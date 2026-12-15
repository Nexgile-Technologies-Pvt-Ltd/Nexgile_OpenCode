---
owner: OPS-04
last_reviewed: 2026-12-10
alerts: []
---
# Postmortem template

Status: OPS-04 M3 (#463). Started by people: the incident's lead writes one within 5 business days of every SEV1 and
SEV2 ([incident-response.md](incident-response.md)), and of every game day ([game-days.md](game-days.md)). Copy the
part below the line into `docs/postmortems/<yyyy-mm-dd>-<short-name>.md`; the people who handled the incident read it
before it lands on `main`.

Rules:

- **Blameless.** Describe what the system and the process allowed, not who made a mistake. "The deploy went out without
  the migration" rather than a person's name. People appear only in the "Who" line, by their role in the incident.
- **No secret, token, customer data, email address, organisation or workspace name**, as in every runbook. Refer to a
  customer as "one organisation" and to logs by `request_id` or `trace_id`.
- Times in UTC with the date, taken from the incident channel, the alert and the status page, not from memory.
- Every action item is an issue before the postmortem is merged, with an owner and a due date.

---

```markdown
# <yyyy-mm-dd>: <what customers noticed, in a few words>

Severity: SEV<n> · Lead: <role> · Who: <roles of the people who handled it> · Status page incident: <link>

## Summary

<Three sentences: what customers noticed, for how long, what fixed it.>

## Impact

- Customers: <how many organisations or people, what they could not do; "none" for a game day>
- Duration: <start> to <end> UTC (<minutes>), of which customers felt <minutes>
- Error budget: <the SLOs whose budget it spent, and how much of the 30 days (docs/cloud/slo.md)>
- Data: <lost, exposed or changed: none, or what and the data-breach.md decision>

## Timeline (UTC)

| Time | What happened |
|---|---|
| <hh:mm> | <first symptom, deploy, change> |
| <hh:mm> | <alert fired: name> |
| <hh:mm> | <acknowledged by the primary> |
| <hh:mm> | <declared SEV<n>, incident channel opened> |
| <hh:mm> | <status page updated> |
| <hh:mm> | <mitigation: what was done> |
| <hh:mm> | <SLIs back within target> |
| <hh:mm> | <resolved> |

| Measure | Minutes |
|---|---|
| Time to detect (first symptom to alert or report) | |
| Time to acknowledge (page to acknowledgement) | |
| Time to the status page (declared to first update) | |
| Time to mitigate (declared to customers no longer affected) | |

## Detection

<How we found out: which alert, synthetic check or customer report. Did the right alert fire at the right severity? If a
customer told us first, which alert should have fired and why it did not.>

## Cause

<What happened in the system, step by step, down to the conditions that allowed it. Ask "why" until the answer is a
change we can make, not a person.>

## What went well, what went badly, where we were lucky

- Went well: <...>
- Went badly: <...>
- Lucky: <what would have made it worse>

## Runbooks

<Which runbooks were used; what was missing, wrong or unclear in each, and the change (link the pull request).>

## Action items

| Action | Kind (prevent, detect, mitigate, process) | Issue | Owner | Due |
|---|---|---|---|---|
| <...> | | #<n> | | <yyyy-mm-dd> |
```
