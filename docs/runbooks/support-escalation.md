---
owner: OPS-09
last_reviewed: 2026-12-03
alerts: []
---
# When a support ticket becomes an incident

Status: Draft (OPS-09, #407). Started by people: whoever answers support decides, ticket by ticket, whether it is a
question for support or a problem for on-call. The support process (channels, priorities, response targets) is
[docs/support/process.md](../support/process.md); the checks for each common case are in
[docs/support/playbook.md](../support/playbook.md). OPS-04's incident process (`incident-response.md`, the severities
and paging) comes with OPS-04 M3; until then this page uses the severities the runbooks already use (SEV1, SEV2).

## When to use it

For every ticket of priority P1 (an organisation cannot use the product), and for any ticket where one of the
signals below shows up.

## Signals that make it an incident

Page on-call (and say so in the ticket) when any of these holds:

- **Many customers.** Two or more organisations report the same failure within an hour, or one report matches a
  firing alert (Grafana's alert list) or a status page notice.
- **Everyone, one feature.** The failure is not tied to the customer's data or settings: it happens in your own test
  organisation too.
- **Data.** Something a customer wrote is missing or wrong (a document, a thread, a file, a secret), or a customer
  sees another organisation's data. The second is a security incident: [security-incident.md](security-incident.md),
  SEV2 at least, at once.
- **Security.** A report of a vulnerability, a leaked credential, an account taken over, abuse coming from our
  runners: [security-incident.md](security-incident.md) or [abuse.md](abuse.md). Vulnerability reports from outside go
  through `SECURITY.md`'s route; if one arrives as a ticket, move it there and tell the reporter.
- **Money.** Customers charged wrongly, or a plan that does not match its invoice (when billing is on).

Otherwise it stays a support ticket: one customer, a workaround exists, or a question.

## Steps

1. **Collect the facts** before paging, in two minutes at most: the organisation id, the workspace id when there is
   one, the request id (shown with an error as its reference, and filled in by **Report a problem**), the time and
   what the person did. Never ask for passwords, keys or tokens, and never copy file or chat contents into the page.
2. **Page** on-call through OPS-04's paging (Grafana IRM) with a one-line summary: what fails, for whom, since when,
   and the ticket's link. Until OPS-04 M3 sets up the rota, call the owner of the issue whose runbook fits (the
   runbook index, [README.md](README.md), names each owner).
3. **Name the severity** with on-call: SEV1 when the product is down for everyone or many customers' data is exposed or
   lost; SEV2 when a feature is broken for many customers, one customer cannot work at all, or any security incident.
4. **Link the ticket** to the incident. Every other ticket about it gets the same link and the status page's text
   ([comms-templates.md](comms-templates.md)); answer them with "Incident update" rather than one by one.
5. **After the incident,** answer each linked ticket with what happened and what the customer needs to do (often
   nothing, sometimes **Resume** a thread or redo a push), within the ticket's response target.

## When to escalate further

- On-call does not acknowledge within 15 minutes: page the second person; then the repository owner.
- A security or data incident: the security owner (OPS-05) and, for personal data, [data-breach.md](data-breach.md).
- A customer asks for compensation, a contract exception or legal answers: the account's owner at Nexgile, never
  promised in the ticket.
