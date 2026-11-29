# 0009. Billing and email providers

- Status: Proposed
- Date: 2026-11-29
- Decision: D9
- Decided by: Aryan or the approver he names
- Decision record:

## Context

Cloud and Specs need usage limits from the first launch (AI tokens, runner hours, storage), email for invitations and notifications, and later paid plans. Nothing for this exists in the repository: `bun.lock` on `cc05c931` has no billing or email SDK (searched for `stripe`, `resend`, `postmark`, `nodemailer`, `@sendgrid`: none). The desktop app's licence comes from the Nexgile account server (`docs/nexgile-account.md`), not from a billing provider. The local stack has Mailpit for development mail (SMTP 1025, UI 8025; #367 conventions).

The implementing issues already assume interfaces:

- PLT-11 meters usage and enforces quotas in platform-api (the runner reports `usage.ai_tokens`, RUN-12).
- PLT-12 defines an `EmailProvider` with `log`, `memory` and `smtp` providers (`smtp` works with Mailpit and with any production provider that offers SMTP; `nodemailer` proposed, MIT-0), and refuses `log` and `memory` when `NEXGILE_ENV=production`.
- PLT-16 (P1) defines a `BillingProvider` with `none` and `fake` providers and `PLATFORM_BILLING_PROVIDER` defaulting to `none`; a real adapter needs no SDK if the provider has an HTTPS API reachable with `fetch`.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| Usage metering built in, with `BillingProvider` and `EmailProvider` interfaces and development implementations that send nothing | Metering and quota code in platform-api (PLT-11); two small interfaces | Quotas and cost limits from day one; any billing or email provider can be added later without touching callers | The real providers still need adapters, accounts and DNS records before paid plans or high-volume mail |
| A billing provider from day one | Provider account, tax settings, checkout and webhooks before the first launch | Paid plans at launch | Delays launch; plan names and prices are not decided yet |
| No billing at launch, quotas only | No billing code | Fastest launch for invited users | Retrofitting usage records later loses history; no cost limits per organisation without metering |

## Recommendation

Metering built in (PLT-11), with `BillingProvider` and `EmailProvider` interfaces and development implementations that send nothing: PLT-16's `none` and `fake` billing providers and PLT-12's `log` and `memory` email providers. Production mail goes out through PLT-12's `smtp` provider to the email provider Aryan picks; that provider's SPF, DKIM and DMARC records are set in OPS-02. The billing provider, its account and keys come with a later decision, when plan names and prices exist.

## Decision

Not decided yet; build the default under Until accepted.

## Consequences

- Every product writes usage through PLT-11 and sends mail and in-app notifications through PLT-12's `Notifier`; no issue calls a provider directly.
- OPS-02 reserves the secret names for the email provider (`PLATFORM_SMTP_URL` or its API key) and for the billing provider's key and webhook secret, empty until a provider is chosen.
- The chosen providers are subprocessors and appear on OPS-14's subprocessors page.

## Issues this unblocks

PLT-11, PLT-12, PLT-16.

## Until accepted

Metering built in; providers behind interfaces. Run with PLT-16's `none` billing provider and PLT-12's `log` or `memory` email provider in development and tests (Mailpit through `smtp` in the local stack), and choose no paid provider until this ADR is accepted.

## How to revisit

Look at this again before the first paid plan, or before staging must send real email (invitations to outside addresses). Each chosen provider is recorded in a new ADR that supersedes this one.
