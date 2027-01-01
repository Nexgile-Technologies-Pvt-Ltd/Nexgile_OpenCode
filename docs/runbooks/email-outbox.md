---
owner: PLT-12
last_reviewed: 2026-12-10
alerts: [EmailOutboxBacklog, EmailSendFailures, EmailComplaints]
---
# Email outbox backlog, send failures and complaints

Status: Draft (OPS-04 M2, #463, for PLT-12). Alerts in `infra/observability/alerts/platform.yaml`:
`EmailOutboxBacklog` (page), `EmailSendFailures` and `EmailComplaints` (ticket). One person's missing email and
removing a suppression are [email-delivery.md](email-delivery.md); how sending works is
[docs/cloud/notifications.md](../cloud/notifications.md#email).

## What it means

`EmailOutboxBacklog`: more than 1,000 emails have waited to be sent for 15 minutes (`email_outbox_pending`, set by
each run of the `email.send` job every 5 seconds). Invitations, sign-in related mail and notifications arrive late;
none are lost (a row still unsent after 7 days ends `cancelled`, `expired`). Causes: the provider is down or slow, the
worker is not running, or a burst bigger than the limits (`PLATFORM_EMAIL_MAX_PER_MINUTE`, default 600 a minute;
1,000 an hour per organisation).

### Email failures

`EmailSendFailures`: more than 5% of send attempts ended `failed` over 30 minutes (`emails_sent_total{result}`): the
provider refused them for good (`invalid_address`, `rejected`, `bounced`) or a row failed 32 attempts, about a day
of them. A spike of `rejected` usually means the provider blocked the sender (domain authentication, reputation).

### Email complaints

`EmailComplaints`: spam complaints were more than 0.1% of the emails sent in a day (`email_suppressed_total{reason="complaint"}`).
Providers suspend senders above about that rate; every complaint already suppressed its address.

## Dashboard

The service overview's notifications row. In Explore:

- `max(email_outbox_pending)`; `sum by (result) (rate(emails_sent_total[10m]))`; `sum by (template, result) (increase(emails_sent_total[1h]))`.
- Provider time: `histogram_quantile(0.95, sum by (le) (rate(email_send_seconds_bucket[10m])))`.
- `sum by (reason) (increase(email_suppressed_total[1d]))`.
- Logs: `{service_name="nexgile-platform-api"} | event="email_send"` (outbox id, template, provider, attempt, result;
  never the address or the content).

## First 5 minutes

1. **Backlog**: are rows being sent at all? `emails_sent_total{result="sent"}` rising slowly is the limits or a slow
   provider; flat is the provider down or the worker stopped (`jobs_claimed_total{kind="email.send"}`).
2. Is `cloud.email` off (`bun run admin flags list`)? With it off, email stays in the outbox on purpose.
3. What do the `email_send` lines with `result` other than `sent` say? `retry` with timeouts is the provider; a burst
   of one `template` is a feature sending too much (a loop, a bulk action).
4. **Failures**: which `template`, and which kind? One template only is its content or headers; every template is the
   provider or the sender's domain.
5. **Complaints**: which template drew them (the `email.suppressed` audit rows on the platform chain and the provider's
   own report)? A new template or a digest that went out too often?

## Mitigations

- **The provider down**: nothing is lost; say so on the status page if invitations and sign-in mail are late. If it
  stays down, OPS-02 can point `PLATFORM_SMTP_URL` at the second provider of D9 (when there is one).
- **A feature flooding the outbox**: turn that feature off with its kill switch, or `cloud.email`
  ([kill-switches.md](kill-switches.md)) to hold every email while the cause is fixed; the outbox drains when it is
  back on (mandatory emails wait too).
- **The limit too low for a real burst**: raise `PLATFORM_EMAIL_MAX_PER_MINUTE` within what the provider allows.
- **Sender blocked or complaints high**: hold non-mandatory email (above), check the sender domain's SPF, DKIM and
  DMARC records, and ask the provider why.

## When to escalate

- Invitations and sign-in related mail late for more than an hour: SEV2, the owner of PLT-12.
- The provider suspended the sender: SEV2; the owner of PLT-12 and Aryan, who holds the provider account.
- A template sending mail it should not (to the wrong people): stop it at once (`cloud.email`) and follow
  [data-breach.md](data-breach.md).
