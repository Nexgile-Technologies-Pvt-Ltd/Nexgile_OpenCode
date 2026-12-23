---
title: Subprocessors
version: 2026-12-23
requiresReacceptance: false
draft: true
---
<!-- OPS-14 (#475): the table is published from docs/privacy/subprocessors.md (OPS-07). Do not edit it here: change the register, run `bun apps/web/scripts/publish-subprocessors.ts` and set the version to the day it changes (docs/legal/publishing.md). -->

These are the companies that process customer data for Nexgile's hosted products, Cloud and Specs, on Nexgile's
behalf: what for, which data, where, and since when. The date at the top of this page is when the list last changed.

**The providers below are chosen, and none of them processes customer data yet.** A provider's "Added" date is the day
it starts, at least 30 days after this list names it. The list is for Nexgile's own service, which runs on AWS; payments
have no provider yet.

## The list

The data categories are those of the [privacy notice](/legal/privacy): personal data, customer content (what an
organisation puts into the Service), credentials (stored encrypted or hashed) and operational data (what the Service
needs to run, about no one in particular).

<!-- register:start -->
| Role | Provider | Purpose | Data categories | Location | Added |
| --- | --- | --- | --- | --- | --- |
| Hosting: compute, PostgreSQL, object storage, workspace volumes and snapshots, backups, secrets and key management | AWS (Amazon Web Services), decision D2 | runs the service and stores everything the inventory lists | personal, customer-content, credential (encrypted or hashed), operational | United States: `us-east-2` (Ohio), backup copies in `us-west-2` (Oregon) | not yet |
| Email delivery | AWS: Amazon SES, in the AWS account of the environment, decision D9 | sends sign-in, invitation, notification, export and deletion emails | personal (the recipient's address and name); customer-content (a notification can quote a comment's first words or name a workspace) | United States, in the environment's AWS region | not yet |
| Incoming email, when used | Cloudflare: Email Routing and a Worker | receives the emails that people forward to a project, checks who sent them, and hands them to the service; keeps no copy | personal (the names and addresses in an email); customer-content (its text and the files attached to it) | the Cloudflare location nearest to the sender's mail server | not yet |
| Telemetry: logs, traces, metrics and synthetic checks | Grafana Labs: Grafana Cloud, decision D10 | stores the service's logs (30 days), traces (14 days) and metrics (13 months), and runs the synthetic checks, as observability.md says | operational (logs carry user, organisation, workspace and request ids, never an email, name, prompt, file content or token) | the region of the Grafana Cloud stack, chosen when the account is created | not yet |
| Error tracking, servers | Functional Software: Sentry, decision D10 | exceptions of platform-api, the gateway, co-editing and the runners, scrubbed as observability.md says; kept 90 days | operational (the user and organisation as ids only; no request body, query string, local variables, email or name) | the data region of the Sentry organisation for the cloud services, chosen when the account is created | not yet |
| Error tracking, web app | as the row above | browser error reports, sent only after the person turns them on in Account settings → Data and privacy | operational (the account as an id only), with the person's consent | as above | not yet |
| Status page | Atlassian: Statuspage, decision D10 | publishes incidents and maintenance at `status.cloud.nexgile.com`, outside every production cloud; keeps the addresses of people who subscribe | personal (a subscriber's email address) | where Atlassian hosts Statuspage | not yet |
| Paging | Grafana Labs: Grafana IRM, in the same Grafana Cloud account, decision D10 | wakes the on-call person for an alert | operational (alert names and labels, which carry no person or organisation id) | as the telemetry row | not yet |
| Git hosting | GitHub, through the GitHub App an organisation installs | clones the organisation's repositories into its workspaces, pushes branches and opens pull requests for it, and reads the pull requests Specs links | customer-content (the repositories, branches and pull requests the organisation gives the App); personal (GitHub user names and the commit author of a person's work) | where GitHub hosts it | not yet |
| Payments, when used | not chosen yet: decision D9 keeps the billing provider `none` until plan names and prices exist | takes payment and keeps the payment method | personal (billing contact, billing address, payment method held by the provider); operational (usage totals for invoices) | chosen with the provider | not yet |
<!-- register:end -->

## Not subprocessors

- **AI model providers** that an organisation or a person connects with their own key: the Service sends prompts and
  files to the provider the customer chose, under the customer's own agreement with it. If Nexgile ever offers a model
  on its own account, that provider is listed above before it is offered.
- **Other services you connect**: the data there is yours, on your own account with them.
- **The Nexgile account server**, where you sign in: run by Nexgile, not a third party.

## Changes to this list

We give at least 30 days' notice before a new subprocessor starts processing customer data: it is listed here, with the
date it is added, and everyone who asked to be told gets an email. To be told about changes, enter your email address in
the form at the end of this page: we send a link to confirm it, and each email about a change has a link to stop them.
A provider that is replaced stays on this page, with the date it was removed, until that notice period has passed.

If you object to a new subprocessor, tell us at [privacy@nexgile.com](mailto:privacy@nexgile.com) within the notice
period. Organisations with a [data processing agreement](/legal/dpa) have the rights it gives them.
