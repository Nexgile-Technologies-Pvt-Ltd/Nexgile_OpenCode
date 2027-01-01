---
owner: PLT-12
last_reviewed: 2026-12-03
alerts: []
---
# Email delivery: a backlog, bounces and suppressions

Status: Draft (OPS-09, #407), from PLT-12's [notifications.md](../cloud/notifications.md#email). Started by people: a
person who did not get an email (an invitation, a notification, a digest), a growing outbox, or a bounce or complaint
the email provider reported. PLT-12 suggests alerts on `email_outbox_pending` and the failed share
([notifications.md](../cloud/notifications.md#metrics)); until OPS-04 adds them, watch those metrics here.

Every email goes through the `email_outbox` table: `notify()` queues one row per address, and the worker's `email.send`
job (every 5 seconds) checks each row again, applies the limits, renders it and hands it to the provider
(`PLATFORM_EMAIL_PROVIDER`). A row ends `sent`, `failed`, `cancelled` (with the reason in `last_error`) or `suppressed`.
Commands run from `apps/platform-api` with the deployment's environment. The address is never printed or logged by
them; do not paste addresses into tickets' public replies or logs either.

## When to use it

- "I never got the email" (an invitation, a notification).
- `email_outbox_pending` above 1,000 for 15 minutes, or `emails_sent_total{result="failed"}` above 5% of sends.
- The provider reports a bounce or a complaint for an address.
- A person who unsubscribed from everything wants email again.

## "I never got the email"

1. Find the person (`select id from users where primary_email = '<address>'`), then their recent emails:

   ```sql
   select id, template, status, attempts, last_error, created_at, sent_at, provider_message_id
   from email_outbox where user_id = '<user id>' order by created_at desc limit 20;
   ```

   An invitation to someone without an account has no user id: ask the organisation for the invitation's time and look
   for `template = 'invitation.received'` rows around it.
2. By status:
   - `sent` with a `provider_message_id`: the provider accepted it. Look the message id up in the provider's log; the
     rest is the person's mailbox (spam folder, a filter, their company's gateway).
   - `cancelled`: `last_error` says why, and each reason is expected: `not_a_member`, `address_changed`,
     `address_not_verified`, `email_turned_off` (their own email switches for that type), `no_access`,
     `invitation_closed`, `invitation_resent` (only the newest invitation is sent), `daily_invitation_limit` (3
     invitations to one address a day), `expired` (unsent after 7 days).
   - `suppressed`: the address is on the suppression list (a bounce, a complaint, or a link that stopped every email before
     2026-12-24). See below. "Unsubscribe from all emails" now turns off the person's switches in that organisation, so
     nothing is queued for them there.
   - `pending` with attempts: the provider is refusing for now; it retries with backoff, 32 attempts in about a day.
   - `failed`: the provider refused it for good (`invalid_address`, `rejected`, `bounced`).
3. Rows older than 30 days are deleted (retention): for an older email there is nothing to find.

## A backlog

1. Is the provider refusing? `sum by (result) (rate(emails_sent_total[5m]))`: many `retry` is the provider (its status
   page, its credentials, `PLATFORM_SMTP_URL`). Loki `| event = "email_send"` lines carry the provider's error code.
   `SMTP 535` is the login: repair it, and what waits goes out by itself. `535 5.7.139` is Microsoft 365, which takes no
   password any more ([A mailbox of Microsoft 365](../cloud/notifications.md#a-mailbox-of-microsoft-365)).
2. Is it our limit? Many `deferred` with a healthy provider means `PLATFORM_EMAIL_MAX_PER_MINUTE` (default 600) is too
   low for a burst (a large organisation's invitations); raise it with a deploy if the provider's own limit allows.
3. Is the worker running? `email_outbox_pending` that never moves and no `email_send` lines: the worker role is down
   (`jobs` rows of `email.send` not running); see [api-availability.md](api-availability.md) for the service.
4. Nothing is lost while it waits: rows stay `pending` for 7 days, and a worker that died after the provider accepted a
   message resends it with the same idempotency key.

## Bounces and complaints

Until the D9 provider's adapter records them itself, an operator records what the provider reported:

```bash
cd apps/platform-api && bun scripts/emails.ts suppress <address> --reason bounce      # or --reason complaint
```

Queued emails to that address end `suppressed`. Each change is audited (`email.suppressed`) with the address's hash,
never the address. Complaints above 0.1% of a day's sends hurt the sender's reputation: tell the PLT-12 owner with the
templates the complaints came from.

## Removing a suppression

Only at the request of the address's owner, verified (they write from that address, or sign in and ask through
**Report a problem**), and after the cause is gone (a mailbox that bounced exists again):

```bash
cd apps/platform-api && bun scripts/emails.ts unsuppress <address>
```

A person who unsubscribed from everything before that meant one organisation (`unsubscribed_all`) turns email back on themselves in their account's
notification settings; do not remove that suppression for them.

## When to escalate

- `email_outbox_pending` above 1,000 for 15 minutes with the provider refusing: page the PLT-12 owner; invitations and
  sign-in-related emails are delayed for everyone. Post on the status page if it lasts an hour
  ([comms-templates.md](comms-templates.md)).
- Complaints rising, or the provider warns about our sending: the PLT-12 owner and whoever owns the provider account.
