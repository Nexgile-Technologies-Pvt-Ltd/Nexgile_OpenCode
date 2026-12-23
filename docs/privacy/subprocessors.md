# Subprocessors

Every third party that processes customer data for Nexgile Cloud: what for, which data, where, and since when (OPS-07
step 9). OPS-14 publishes this list on the public site and the privacy policy points to it. The data categories are
those of the [data inventory](data-inventory.md#how-to-read-the-tables).

**Status: providers chosen, none in use yet.** The owner chose the providers on 2026-12-03 (decisions D2, D9 and D10 of
#378, delegated to dev209; [#383](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/383#issuecomment-7363075729)). None of them processes customer data yet: the accounts are on Aryan's list (#378) and
the production environment does not exist. A row's "Added" date is set in the pull request that starts sending it
customer data, at least 30 days after the public list names it ([Changing a provider](#adding-or-changing-a-provider)).

The rows are Nexgile's own environments, on AWS. A deployment that runs on Google Cloud, Azure or Oracle Cloud (D2)
lists that cloud in place of AWS for hosting, and its own email service in place of Amazon SES (D9).

## The register

| Role | Provider | Purpose | Data categories | Location | Added | Client in the code |
|---|---|---|---|---|---|---|
| Hosting: compute, PostgreSQL, object storage, workspace volumes and snapshots, backups, secrets and key management | AWS (Amazon Web Services), decision D2 ([ADR 0002](../adr/0002-runner-hosting.md)) | runs the service and stores everything the inventory lists | personal, customer-content, credential (encrypted or hashed), operational | United States: `us-east-2` (Ohio), backup copies in `us-west-2` (Oregon) ([backups.md](../cloud/backups.md)) | not yet | `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` in `apps/platform-api` (PLT-17, any S3-compatible store); `@aws-sdk/client-kms` in `apps/platform-api` (PLT-20's `aws-kms` key provider: KMS receives the data keys to wrap, never the data) |
| Email delivery | AWS: Amazon SES, in the AWS account of the environment, decision D9 ([ADR 0009](../adr/0009-billing-and-email.md)) | sends sign-in, invitation, notification, export and deletion emails (PLT-12) | personal (the recipient's address and name); customer-content (a notification can quote a comment's first words or name a workspace) | United States, in the environment's AWS region | not yet | `nodemailer` in `apps/platform-api` (PLT-12's `smtp` provider) |
| Incoming email, when used | Cloudflare: Email Routing and a Worker ([ADR 0030](../adr/0030-incoming-mail.md)) | receives the emails that people forward to a project (SRC-13), checks who sent them, and hands them to the service; keeps no copy | personal (the names and addresses in an email); customer-content (its text and the files attached to it) | the Cloudflare location nearest to the sender's mail server | not yet: off until `PLATFORM_INBOUND_MAIL_DOMAIN` is set | none (no SDK; `infra/cloudflare/worker/mail.ts` runs there) |
| Telemetry: logs, traces, metrics and synthetic checks | Grafana Labs: Grafana Cloud, decision D10 ([ADR 0010](../adr/0010-observability.md)) | stores the service's logs (30 days), traces (14 days) and metrics (13 months), and runs the synthetic checks, as [observability.md](../cloud/observability.md) says | operational (logs carry user, organisation, workspace and request ids, never an email, name, prompt, file content or token) | the region of the Grafana Cloud stack, chosen when the account is created | not yet | none in the apps: the OpenTelemetry collector exports to it (OPS-04) |
| Error tracking, servers | Functional Software: Sentry, decision D10 ([ADR 0010](../adr/0010-observability.md)) | exceptions of platform-api, the gateway, co-editing and the runners, scrubbed as [observability.md](../cloud/observability.md#error-tracking) says; kept 90 days | operational (the user and organisation as ids only; no request body, query string, local variables, email or name) | the data region of the Sentry organisation for the cloud services, chosen when the account is created | not yet | none yet: OPS-04 M2 wires it with `beforeSend` of `apps/platform-api/src/observability/error-tracking.ts` |
| Error tracking, web app | as the row above | browser error reports, sent only after the person turns them on in Account settings → Data and privacy (OPS-07 step 7) | operational (the account as an id only), with the person's consent | as above | not yet | `@sentry/react` in `apps/web` (FND-03's adapter; sends nothing without `NEXGILE_WEB_PUBLIC_SENTRY_DSN` and consent) |
| Status page | Atlassian: Statuspage, decision D10 ([ADR 0010](../adr/0010-observability.md)) | publishes incidents and maintenance at `status.cloud.nexgile.com`, outside every production cloud; keeps the addresses of people who subscribe | personal (a subscriber's email address) | where Atlassian hosts Statuspage | not yet | none (no SDK; incidents are posted by people) |
| Paging | Grafana Labs: Grafana IRM, in the same Grafana Cloud account, decision D10 ([ADR 0010](../adr/0010-observability.md)) | wakes the on-call person for an alert | operational (alert names and labels, which carry no person or organisation id) | as the telemetry row | not yet | none (Grafana Cloud's alerting calls it) |
| Git hosting | GitHub, through the GitHub App an organisation installs (PLT-05) | clones the organisation's repositories into its workspaces, pushes branches and opens pull requests for it, and reads the pull requests Specs links | customer-content (the repositories, branches and pull requests the organisation gives the App); personal (GitHub user names and the commit author of a person's work) | where GitHub hosts it | not yet | the GitHub App's REST calls in `apps/platform-api` (PLT-05) and the runners' Git |
| Payments, when used | not chosen yet: decision D9 ([ADR 0009](../adr/0009-billing-and-email.md)) keeps the billing provider `none` until plan names and prices exist | takes payment and keeps the payment method (PLT-16) | personal (billing contact, billing address, payment method held by the provider); operational (usage totals for invoices) | chosen with the provider | not yet | none yet (PLT-16's `none` and `fake` providers send nothing) |

## Not subprocessors

- **AI model providers** an organisation or person connects with their own key (WEB-06): the runner sends prompts and
  files to the provider the customer chose, under the customer's own agreement with it. If Nexgile ever offers a model
  on its own account, that provider gets a row above before it is offered.
- **The Nexgile account server** (sign-in, [ADR 0004](../adr/0004-identity.md)): run by Nexgile, not a third party.
- **The desktop app's own crash reports and OpenTelemetry export**: opt-in, from the person's computer to Nexgile's
  error tracker or to the customer's own collector; not part of the cloud service.

## Adding or changing a provider

1. A pull request that adds a provider's SDK to `apps/platform-api`, `apps/cloud-runner` or `apps/web` `package.json`, or
   starts sending customer data to a new third party any other way, adds or changes its row here in the same pull
   request ([security review checklist](../security/review-checklist.md)). `scripts/__tests__/subprocessors.test.ts`
   fails when one of those apps depends on a known provider package that this page does not name.
2. The row says what the provider receives, matching the inventory's categories, where it processes it and the date it
   was added; a provider that is replaced keeps its row with the date it was removed until the notice period of the
   terms (OPS-14) has passed.
3. OPS-14 republishes the public list from this page, and a new provider's notice goes to the email list of changes at
   least 30 days before it starts (`bun run admin subprocessors notify`, [publishing.md](../legal/publishing.md#the-subprocessor-list)).
