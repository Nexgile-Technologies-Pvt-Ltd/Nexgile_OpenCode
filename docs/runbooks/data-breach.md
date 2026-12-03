---
owner: OPS-07
last_reviewed: 2026-12-03
alerts: []
---
# Personal data breach

Status: Draft, waiting for counsel's deadlines (OPS-07, #383)
Last changed: 2026-12-03

Use this runbook when personal data Nexgile Cloud holds may have been seen by someone not entitled to it, sent to the
wrong place, changed, lost or deleted by mistake. It is reached from the [security incident](security-incident.md)
runbook (a cross-tenant exposure, a leaked secret someone used, an exploited vulnerability) and from OPS-04's incident
process (`incident-response.md`, which comes with OPS-04 M3 and will link here). It decides who is told, by when, and
keeps a record of every decision; containment and evidence stay in the security incident runbook.

**Notification deadlines: not yet confirmed.** Counsel confirms in a comment on #383 which laws apply and their
deadlines (for example the GDPR's 72 hours from awareness to a supervisory authority, Article 33, where it applies);
this section then states them. Until then, nobody may assume a deadline is longer than the 24 hours to Aryan and
counsel below.

## 1. Is it a personal data breach?

Answer these in the incident timeline, with the evidence each answer rests on. "Unknown" is an answer; it is never
"no".

| Question | How to find out |
|---|---|
| Was personal data involved? | Which stores and rows the incident reached, against the [data inventory](../privacy/data-inventory.md): rows marked `personal`, and `customer-content` (an organisation's documents, code and prompts can hold personal data of anyone). `operational` rows with ids only are personal when joined to a person. |
| Did someone not entitled to it see it, or could they have? | The audit log (PLT-10) and the logs by `org_id`, `workspace_id` and `request_id` for the time window: requests from another organisation, an export link used by someone else, a runner reached from another workspace (OPS-12's cases). |
| Was it sent somewhere it should not go? | Emails to the wrong person (PLT-12's sent log), an export to the wrong organisation, personal data in logs, traces or error reports that left for a third party ([subprocessors.md](../privacy/subprocessors.md)); `scan-logs.ts` finds addresses and secrets in exported logs. |
| Was it changed, lost or deleted when it should not have been? | A deletion job that took the wrong organisation (privacy-requests.md), a restore that overwrote newer data (OPS-06), a volume or backup that is gone. |
| Was it unreadable to whoever got it? | Encrypted values (PLT-09's envelope encryption) whose keys were not exposed, hashed tokens. Say which keys were and were not reachable. |

If personal data was involved in any of these ways, or it is unknown, it is a personal data breach: continue. If it was
not, write the reasons in the decision log (step 5) and go back to the security incident runbook.

## 2. Collect the facts

Write each fact in the timeline as soon as it is known, and correct it there when it changes. Never paste personal
data, a customer's content or a secret: name organisations and people by id, data by its inventory row, and secrets by
name and version.

| Fact | What to write |
|---|---|
| Organisations | the organisation ids, and for each its owners' user ids (the notice in step 4 goes to them) |
| People | how many people are affected, by user id where known, and whether any are not members of an organisation (a person's own data, invitations, the waitlist) |
| Data | the inventory rows and categories (`personal`, `customer-content`, `credential`), and whether any of it is sensitive by its content (health, financial, children's data) as far as the organisations can tell us |
| When | when it started, when it ended (or that it has not), and when Nexgile first knew of it: the discovery time starts every deadline |
| How | the cause, and who or what received the data (another organisation, the public, a third party, unknown) |
| Containment | what was done to stop it and when (the security incident runbook's steps), and whether the data can be got back or deleted at the recipient |
| Likely consequences | what the people affected could suffer (fraud, account takeover, loss of confidentiality of their work) and what they can do about it (rotate a key, watch for phishing) |

## 3. Tell Aryan and counsel within 24 hours of discovery

The incident lead (security-incident.md, "Who does what") writes to Aryan, the security owner, and counsel within 24
hours of discovery (confirmed by the owner's decision of 2026-12-03 on [#383](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/383#issuecomment-7363075729)), even if the facts are incomplete: what is known, what is not,
and when the next update comes. Counsel is reached the way Aryan names in the private incident channel; their contact
details are never written in this repository.

Aryan decides, with counsel:

- whether a supervisory authority must be told, which one and by when (the confirmed deadlines above);
- whether the people affected must be told directly, and by whom: for an organisation's content Nexgile is its
  processor, so the organisation's owners are told without undue delay and they inform their own people;
- what the notices say and when they go.

## 4. Tell the affected organisations' owners

1. The text: OPS-09's `docs/support/comms-templates.md` has the breach notice. Until OPS-09 lands it, Aryan approves the
   text for this incident. It says what happened, which data, when, what Nexgile has done, what the owner may need to do,
   and whom to contact; never another organisation's name or data.
2. The email, through PLT-12 to every owner of each affected organisation, from a machine with the production database
   settings. First without `--send`, which prints how many owners each organisation has and sends nothing:

   ```bash
   bun run admin breach-notice --org <orgId> [--org <orgId> ...] --incident <reference> --detected <ISO time> --data <category>[,<category>] --operator <your email>
   bun run admin breach-notice ... --send
   ```

   Each owner gets the mandatory notification `privacy.breach_notice` (in-app and email, which no preference turns off):
   the incident's reference, when it was discovered and the data categories, and that a message with the details
   follows. Each organisation gets the audit row `admin.breach_notice_sent` (the operator, the reference, how many
   owners). Then support sends the approved text to the same owners, quoting the reference.
3. When many customers are affected, the status page (OPS-04) says so too, without any customer's name.

## 5. Keep the decision log

Every decision goes in this table in the incident timeline, at the time it is made, including decisions not to notify
and why. It is kept with the incident's evidence (security-incident.md, "Keep the evidence first") for as long as
counsel says.

| Time (UTC) | Decision | Decided by | The facts it rests on | Who was told, and when |
|---|---|---|---|---|
| | It is (or is not) a personal data breach | | | |
| | Aryan and counsel told | | | |
| | A supervisory authority is (or is not) told; which one | | | |
| | Organisations' owners told (`breach-notice` sent; text sent by support) | | | |
| | People told directly, or why not | | | |
| | Closed: what was changed so it cannot happen again | | | |

## After the breach

- The postmortem (security-incident.md, "After the incident") includes the decision log and the times from discovery
  to each notice.
- If the inventory, the subprocessor register or the retention periods were wrong, fix them in the same week.
- Add a test that would have caught it (OPS-12's isolation suites, `scan-logs.ts`'s patterns, the privacy tests).

## Exercises

A tabletop of one breach scenario is run before launch with Aryan, counsel and the on-call engineer, and recorded in
OPS-04's `docs/runbooks/game-days.md`. That page comes with OPS-04 M3; until it exists the record is kept here.

Scenario: a staging export link (OPS-07's organisation export, valid 24 hours) is pasted into a public issue by an
admin of the synthetic organisation and opened from an unknown address before it expires. Walk steps 1 to 5: find the
download in the audit log (`privacy.export_downloaded`) and the object route's logs, decide whether it is a breach,
time the message to Aryan and counsel, run `breach-notice` without `--send` against staging, and fill the decision log.

| Date | Who took part (roles) | Time from "discovery" to Aryan and counsel | What was unclear or missing | Changes made |
|---|---|---|---|---|
| not run yet: needs Aryan, counsel and staging (OPS-03) | | | | |
