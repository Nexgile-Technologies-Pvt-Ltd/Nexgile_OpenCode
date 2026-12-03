# Subprocessors

Every third party that processes customer data for Nexgile Cloud: what for, which data, where, and since when (OPS-07
step 9). OPS-14 publishes this list on the public site and the privacy policy points to it. The data categories are
those of the [data inventory](data-inventory.md#how-to-read-the-tables).

**Status: Proposed.** No provider below is contracted yet. Each row waits on the decision it names (the ADRs and #378);
when Aryan decides, the row gets the provider's name, where it processes the data and the date it was added, in the
same pull request that wires the provider in.

## The register

| Role | Provider | Purpose | Data categories | Location | Added | Client in the code |
|---|---|---|---|---|---|---|
| Hosting: compute, PostgreSQL, object storage, workspace volumes and snapshots, backups, secrets and key management | not chosen yet: decision D2 ([ADR 0002](../adr/0002-runner-hosting.md)) | runs the service and stores everything the inventory lists | personal, customer-content, credential (encrypted or hashed), operational | the region chosen with the provider; backup copies in a second region ([backups.md](../cloud/backups.md)) | not yet | `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` in `apps/platform-api` (PLT-17, any S3-compatible store) |
| Email delivery | not chosen yet: decision D9 ([ADR 0009](../adr/0009-billing-and-email.md)) | sends sign-in, invitation, notification, export and deletion emails (PLT-12) | personal (the recipient's address and name); customer-content (a notification can quote a comment's first words or name a workspace) | chosen with the provider | not yet | `nodemailer` in `apps/platform-api` (PLT-12's `smtp` provider) |
| Error tracking, servers | not chosen yet: decision D10 ([ADR 0010](../adr/0010-observability.md) proposes Sentry) | exceptions of platform-api, the gateway, co-editing and the runners, scrubbed as [observability.md](../cloud/observability.md#error-tracking) says; kept 90 days | operational (the user and organisation as ids only; no request body, query string, local variables, email or name) | chosen with the provider | not yet | none yet: OPS-04 M2 wires it with `beforeSend` of `apps/platform-api/src/observability/error-tracking.ts` |
| Error tracking, web app | as the row above | browser error reports, sent only after the person turns them on in Account settings → Data and privacy (OPS-07 step 7) | operational (the account as an id only), with the person's consent | as above | not yet | `@sentry/react` in `apps/web` (FND-03's adapter; sends nothing without `NEXGILE_WEB_PUBLIC_SENTRY_DSN` and consent) |
| Status page | not chosen yet: OPS-04 (ADR 0010) | publishes incidents and maintenance; may keep subscribers' addresses | personal (a subscriber's email address), if subscriptions are offered | chosen with the provider | not yet | none (no SDK; incidents are posted by people) |
| Paging | not chosen yet: OPS-04 (ADR 0010) | wakes the on-call person for an alert | operational (alert names and labels, which carry no person or organisation id) | chosen with the provider | not yet | none (the alerting backend D10 names calls it) |
| Payments, when used | not chosen yet: decision D9 ([ADR 0009](../adr/0009-billing-and-email.md)) | takes payment and keeps the payment method (PLT-16) | personal (billing contact, billing address, payment method held by the provider); operational (usage totals for invoices) | chosen with the provider | not yet | none yet (PLT-16's `none` and `fake` providers send nothing) |

## Not subprocessors

- **AI model providers** an organisation or person connects with their own key (WEB-06): the runner sends prompts and
  files to the provider the customer chose, under the customer's own agreement with it. If Nexgile ever offers a model
  on its own account, that provider gets a row above before it is offered.
- **GitHub**, through the GitHub App an organisation installs (PLT-05): the repositories are the customer's, on the
  customer's GitHub account. Nexgile keeps only what the inventory lists (installation ids, repository names, short-lived
  tokens in memory).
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
3. OPS-14 republishes the public list from this page.
