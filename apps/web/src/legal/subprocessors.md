---
title: Subprocessors
version: 2026-12-02
requiresReacceptance: false
draft: true
---
<!-- OPS-14 (#475): the table is published from docs/privacy/subprocessors.md (OPS-07). Do not edit it here: change the register, run `bun apps/web/scripts/publish-subprocessors.ts` and set the version to the day it changes (docs/legal/publishing.md). -->

These are the companies that process customer data for Nexgile's hosted products, Cloud and Specs, on Nexgile's
behalf: what for, which data, where, and since when. The date at the top of this page is when the list last changed.

**No provider below is contracted yet.** While the Service is in beta, each row says which decision it waits for; when a
provider is chosen, its row gets the provider's name, where it processes data and the date it was added.

## The list

The data categories are those of the [privacy notice](/legal/privacy): personal data, customer content (what an
organisation puts into the Service), credentials (stored encrypted or hashed) and operational data (what the Service
needs to run, about no one in particular).

<!-- register:start -->
| Role | Provider | Purpose | Data categories | Location | Added |
| --- | --- | --- | --- | --- | --- |
| Hosting: compute, PostgreSQL, object storage, workspace volumes and snapshots, backups, secrets and key management | not chosen yet: decision D2 | runs the service and stores everything the inventory lists | personal, customer-content, credential (encrypted or hashed), operational | the region chosen with the provider; backup copies in a second region | not yet |
| Email delivery | not chosen yet: decision D9 | sends sign-in, invitation, notification, export and deletion emails | personal (the recipient's address and name); customer-content (a notification can quote a comment's first words or name a workspace) | chosen with the provider | not yet |
| Error tracking, servers | not chosen yet: decision D10 (ADR 0010 proposes Sentry) | exceptions of platform-api, the gateway, co-editing and the runners, scrubbed as observability.md says; kept 90 days | operational (the user and organisation as ids only; no request body, query string, local variables, email or name) | chosen with the provider | not yet |
| Error tracking, web app | as the row above | browser error reports, sent only after the person turns them on in Account settings → Data and privacy | operational (the account as an id only), with the person's consent | as above | not yet |
| Status page | not chosen yet: OPS-04 (ADR 0010) | publishes incidents and maintenance; may keep subscribers' addresses | personal (a subscriber's email address), if subscriptions are offered | chosen with the provider | not yet |
| Paging | not chosen yet: OPS-04 (ADR 0010) | wakes the on-call person for an alert | operational (alert names and labels, which carry no person or organisation id) | chosen with the provider | not yet |
| Payments, when used | not chosen yet: decision D9 | takes payment and keeps the payment method | personal (billing contact, billing address, payment method held by the provider); operational (usage totals for invoices) | chosen with the provider | not yet |
<!-- register:end -->

## Not subprocessors

- **AI model providers** that an organisation or a person connects with their own key: the Service sends prompts and
  files to the provider the customer chose, under the customer's own agreement with it. If Nexgile ever offers a model
  on its own account, that provider is listed above before it is offered.
- **GitHub and other services you connect**: the repositories and data there are yours, on your own account with them.
- **The Nexgile account server**, where you sign in: run by Nexgile, not a third party.

## Changes to this list

We give at least 30 days' notice before a new subprocessor starts processing customer data: it is listed here, with the
date it is added, and organisations that asked to be told get an email. To be told about changes, [TBD: how to subscribe
to changes, an email list to be set up with the email provider]. A provider that is replaced stays on this page, with
the date it was removed, until that notice period has passed.

If you object to a new subprocessor, tell us at [TBD: privacy contact] within the notice period. Organisations with a
[data processing agreement](/legal/dpa) have the rights it gives them.
