# Support for Cloud and Specs

Status: Draft (OPS-09, #407). The support address is the owner's answer on #377 (3 December): `support@nexgile.com`,
and Aryan makes sure the mailbox exists and is read. The priorities, response targets and hours below are **Proposed**:
Aryan confirms them on #407 before the issue closes, and chooses the help-desk tool. The checks and reply templates for
common cases are in [playbook.md](playbook.md); when a ticket becomes an incident,
[support-escalation.md](../runbooks/support-escalation.md).

People who use Nexgile Cloud or Nexgile Specs (D6's working names, [0006-product-names.md](../adr/0006-product-names.md))
need one place to ask, with a stated response time, and the person answering needs written procedures, so the answer
does not depend on who is on shift. This page is that process. The desktop app's **Help > Get Help** page
([get-help.md](../../packages/agent-resources/resources/docs/get-help.md)) sends its reports to the same address, so the
same rota answers them.

## Channels

| Channel | For | Where it is |
|---|---|---|
| The support mailbox, `support@nexgile.com` (the address the desktop app's Get help page, its Linux packages and the terms already name) | Everything | The help pages (`cloud-help.md`), the welcome message, every support reply |
| **Report a problem** in the web app's Help menu | Something that went wrong in the app | Opens an email draft to the support mailbox with the organisation id, the workspace id (on a workspace's page), the last request id, the browser and the web build's version filled in, and nothing the person wrote or worked on (OPS-09 M3, `apps/web/src/shell/report-problem.ts`); hidden while the build has no support address (`NEXGILE_WEB_PUBLIC_SUPPORT_EMAIL`, set to `support@nexgile.com` in `infra/deploy/web-env/`) |
| The beta's shared channel | Closed-beta organisations | Named in OPS-10's onboarding ([beta-onboarding.md](../launch/beta-onboarding.md#support-during-the-beta)); answered by the same person on support duty |
| `SECURITY.md`'s route | Vulnerability reports | Never through support; a report that arrives as a ticket is moved there |

Naming the mailbox lets RUN-10 turn on the `feedback` channels it keeps hidden until then.

## Priorities and response targets (Proposed, Aryan confirms)

The response target is the time to the **first human reply** (not an automatic acknowledgement), counted in business
hours.

| Priority | When | During the beta | At general availability |
|---|---|---|---|
| P1 | An organisation cannot use the product at all (no one can sign in, no workspace starts, documents do not load) | 1 business day | 4 business hours, and on-call is paged when it matches an incident ([support-escalation.md](../runbooks/support-escalation.md)) |
| P2 | A feature is broken and a workaround exists | 1 business day | 1 business day |
| P3 | Questions, requests, feedback | 1 business day | 3 business days |

- Whoever answers sets the priority from the report, not from the subject line; the customer can ask for a higher one,
  and the answer says why when it is not raised.
- A security report, a data loss or one organisation seeing another's data is never P2 or P3: it is an incident.

## Hours

Proposed: Monday to Friday, 09:00 to 18:00 India Standard Time (Asia/Kolkata), except Indian public holidays. The
help page (`cloud-help.md`) states the hours and the time zone. Outside the hours the mailbox still receives; alerts
still page on-call (OPS-04), so an incident does not wait for support hours.

## Who answers

- One team member is on support duty each week (the beta rota of [beta-onboarding.md](../launch/beta-onboarding.md));
  the handover note lists open tickets and their next steps.
- The help-desk tool (Aryan chooses it) keeps the tickets. Until it exists, the mailbox is the record.
- Each ticket is answered from the playbook's templates and closed only after the customer confirms, or 5 business days
  after the last answer with no reply.

## What support may see

Support works from what the customer shares and from the service's records, never from the customer's content:

- **May see:** the organisation, its members and their roles, workspace states, request ids and the log lines and audit
  rows found by those ids, job and email states, usage and plan.
- **Never:** workspace files, chats, threads, documents, comments, secrets or keys, unless the customer pastes them into
  the ticket themselves. Nexgile staff have no access to a customer's workspace at launch (#407, out of scope).
- **Never ask for** a password, an API key, a token, a recovery code or a one-time code. If a customer sends one,
  tell them to replace it at once, and delete it from the ticket.
- Before acting on an account (a restore, a suppression removed, anything that changes access), verify the requester
  ([playbook.md](playbook.md#verifying-a-requester)).

## Escalation

1. The playbook's checks first (a few minutes).
2. A ticket that matches an incident's signals goes to on-call: [support-escalation.md](../runbooks/support-escalation.md).
3. A bug that is not an incident becomes a GitHub issue in this repository with the ticket's ids only (no customer
   names, no content), labelled for the owning area; the ticket links it and the customer hears when it is fixed.
4. Security: the security owner (OPS-05) at once ([security-incident.md](../runbooks/security-incident.md)).

## Records and privacy

- Tickets hold what the customer wrote. They are kept for the retention the OPS-07 table sets for support records, and
  OPS-07 adds the help-desk tool to the subprocessor list when it is chosen.
- Log lines and ids pasted into a ticket must not include another organisation's data.

## Reviews

- **Monthly:** the number of tickets by priority, the first-reply times against the targets, and the most common cases
  (a line in the on-call handover; Proposed). A case that comes up three times a month gets a help page or a fix.
- **Each quarter:** this page and the playbook are read against the product; the runbook review issue
  ([README.md](../runbooks/README.md#reviews)) covers the runbooks.
