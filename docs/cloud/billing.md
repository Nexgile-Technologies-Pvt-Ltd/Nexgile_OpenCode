# Billing

An owner pays for a plan, and the platform changes the organisation's plan when a payment succeeds, fails or a
subscription ends (PLT-16). No provider is chosen yet (decision D9). The flow runs behind a small interface, and a
`fake` provider exercises every path, so the real adapter is a contained change later.

- Code: `apps/platform-api/src/modules/billing/`.
- Tables: migration `0027_billing.sql`.
- Webhook route: `packages/platform-client/src/schemas/billing.ts`.
- Plans and their limits: [usage-and-quotas.md](usage-and-quotas.md).

Card data never reaches the platform: it is entered only on the provider's hosted pages.

## Providers

| `PLATFORM_BILLING_PROVIDER` | What it is |
| --- | --- |
| `none` (default) | Billing is off. Plans come from `scripts/plans.ts` only, and the billing webhook answers 404. |
| `fake` | Development and tests: hosted pages simulated by platform-api itself, and signed webhooks. Startup fails outside `development` and `test`. |
| a real adapter id | The adapter of the provider chosen under D9 (a follow-up issue). |

`PLATFORM_BILLING_PROVIDER=none` turns billing off and leaves assigned plans as they are.

### The interface

`BillingProvider` (`provider.ts`):

| Call | What the platform passes | What it gets |
| --- | --- | --- |
| `ensureCustomer` | the organisation's id, name and billing address; idempotency key `customer:<orgId>` | `{ customerRef }`, the same for the same key |
| `createCheckout` | customer, price, success and cancel URLs (built by the server), idempotency key | `{ url }` of a hosted checkout page |
| `createPortal` | customer, return URL | `{ url }` of the provider's portal |
| `verifyWebhook` | the raw body and the headers | normalised `BillingEvent`s, or `BillingSignatureError` / `BillingBodyError` |
| `reportUsage` | subscription, meter, quantity, day, idempotency key | — |
| `cancelSubscription` | subscription, idempotency key | — |

**Each call:**
- gets an `AbortSignal`;
- is given up after 10 s;
- is counted in `billing_provider_calls_total{call,outcome}` and logged as `billing_provider_call`.

A timeout, an abort or a provider outage is `BillingUnavailableError`. A route answers it with 503 `unavailable`; a
job retries with the queue's backoff.

### Events

| Type | Fields | Applied as |
| --- | --- | --- |
| `subscription.updated` | `customerRef`, `subscriptionRef`, `priceRef`, `status` (`trialing`, `active`, `past_due`, `canceled`, `incomplete`), `currentPeriodStart`, `currentPeriodEnd`, `cancelAtPeriodEnd` | see the mapping below |
| `invoice.paid`, `invoice.payment_failed` | `customerRef`, `subscriptionRef`, `amountMinor`, `currency` | recorded; the state comes with the provider's `subscription.updated` |
| `customer.deleted` | `customerRef` | the customer's subscriptions `canceled`, the organisation to `default` at once |

**Every event also carries:**
- `eventId`;
- `occurredAt`, the provider's time of the event;
- optionally `orgId`, the organisation the provider's metadata names.

## Webhook

`POST /api/v1/webhooks/billing/:provider` (`billing.webhook`, `auth: 'webhook'`).

| Request | Answer |
| --- | --- |
| `:provider` unknown, or not the configured provider (always, with `none`) | 404 |
| Body over 1 MiB | 413 `payload_too_large`; nothing stored |
| No signature, a wrong one, or a timestamp more than 5 minutes off | 400 `bad_request`, `details.reason`: `signature_missing`, `signature_invalid` or `timestamp_out_of_window` |
| Correctly signed, but not JSON or not an event the adapter knows | 400, `details.reason: 'invalid_body'` |
| A valid event | 200 `{}`: stored in `billing_webhook_events` and its `billing.apply` job enqueued, in one transaction |
| The same event id again | 200 `{}`; nothing new is stored or applied |

- **Order of checks.** The signature is checked on the raw bytes before anything is parsed.
- **Refusals.** Each one logs `billing_webhook_rejected` with the provider and the reason, never the body or the
  signature. It is audited `billing.webhook_rejected` at most once a minute per provider.
- **Rate limit.** 100 a second, all callers together ([limits.md](limits.md)). The provider retries what we do not
  acknowledge.

### What is stored

`billing_webhook_events` is global: an event arrives before its organisation is known. It is reached only through
the system task `billing.webhook` (and `billing.sweep` for the cleanup); the request role has no grant.
- `event` holds the normalised event only: references, statuses, times and amounts. The raw body is never stored.
- `status` is `queued`, `processed`, `ignored` or `failed`.
- `error` holds a reason or the error of the last attempt, redacted, at most 2,000 characters.
- Rows are deleted after 90 days (the daily `billing.cleanup` job).

## Applying events

The `billing.apply` job (payload `{ provider, eventId }`, dedupe key `billing:<provider>:<eventId>`) applies one event.
- **Finding the organisation.** It is found only through `billing_customers.customer_ref`.
- **Unknown customer.** The event is `ignored` (`unknown_customer`). A deleted organisation's event is also
  `ignored` (`org_deleted`).
- **Metadata naming another organisation.** If the metadata names an organisation other than the customer's, the
  event is `failed` (`org_mismatch`) and changes nothing. It is never trusted on its own.
- **Ordering.** Events of one subscription are applied in the order of `occurredAt`. An event older than the last
  applied one is `ignored` (`stale_event`): an older `past_due` never overwrites a newer `active`.
- **Unknown price.** A `subscription.updated` whose `priceRef` is no plan's `features.billing.priceRef` is `failed`
  (`unmapped_price`), changes no plan, and logs `billing_event_failed` at error. Add the price to a plan with
  `scripts/plans.ts upsert`, then replay the event.
- **Errors.** An unexpected error is retried with the queue's backoff. After the 8th attempt the event is `failed`
  with the error.

### Mapping

| Subscription | Plan |
| --- | --- |
| `active` or `trialing` | the plan of its price; `assigned_by = 'billing:<provider>'`; `period_anchor_day` from `currentPeriodStart` (days 29 to 31 become 28); the organisation's overrides stay |
| `past_due` | kept for `PLATFORM_BILLING_GRACE_DAYS` (7) from the first `past_due`; then `default` |
| `canceled` | kept to `currentPeriodEnd`; then `default` (at once when it has passed) |
| `active` with `cancelAtPeriodEnd` | `default` once `currentPeriodEnd` has passed without a newer event |
| `incomplete` | unchanged |

**Downgrades:**
- A downgrade moves the organisation only while it is still on the subscription's plan. A plan an operator assigned
  since stays.
- It deletes nothing. PLT-11's limits then stop new creates and, past their grace, running workspaces.
- A subscription that is paid again later puts the plan back.

**Grace notices.** `billing.payment_failed` (PLT-12, mandatory, in the app and by email) goes to every owner:
- when the subscription becomes `past_due`;
- again 2 days before the grace ends (no reminder for a grace of 2 days or less).

A new past-due spell is told again.

The `billing.grace` job (every 15 minutes) sends the reminder and moves organisations whose grace or period has ended.
It is idempotent.

### Kill switch

With `PLATFORM_BILLING_APPLY_PAUSED=1`:
- webhooks are still verified, stored and acknowledged;
- the worker does not take `billing.apply` and `billing.grace` jobs, so no plan changes.

Unset it and restart the worker: the queued jobs run, and the events apply in their order. This stops a faulty adapter
from changing plans without losing events.

### Audit

| Action | When |
| --- | --- |
| `billing.subscription_changed` | an event changed the subscription's status or the plan (from and to; system actor) |
| `billing.plan_downgraded` | the organisation went back to `default` (`reason`: `canceled` or `past_due`) |
| `plan.assigned` | every plan change billing makes, with `operator: 'billing:<provider>'`, as for an operator's change |
| `billing.webhook_rejected` | a refused webhook (platform log, at most once a minute per provider) |

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `PLATFORM_BILLING_PROVIDER` | `none` | `none`, `fake` (development and test only), or a real adapter's id |
| `PLATFORM_BILLING_FAKE_SECRET` | — | Required with `fake`: the HMAC key of its webhooks (any string in development, for example `dev-only`); `_FILE` works |
| `PLATFORM_BILLING_GRACE_DAYS` | `7` | Days a `past_due` subscription keeps its plan, 0 to 60 |
| `PLATFORM_BILLING_ALLOWED_ORIGINS` | empty; the origin of `PLATFORM_PUBLIC_URL` with `fake` | Comma list of the provider's checkout and portal origins. They must be `https`; `http` is allowed in development and test |
| `PLATFORM_BILLING_APPLY_PAUSED` | `0` | `1`: events are stored, not applied |

A real adapter adds its own keys as `_FILE`-capable secrets.

## The fake provider

`fake-provider.ts` signs its webhooks the way a real provider does:
- the header is `Nexgile-Fake-Signature: t=<unix seconds>,v1=<hex>`;
- the value is the HMAC-SHA256 of `<t>.<body>` with `PLATFORM_BILLING_FAKE_SECRET`;
- the signature is compared with `timingSafeEqual` after a length check;
- the timestamp must be within 5 minutes.

Its body is one normalised event.

For tests:
- it counts calls per idempotency key (`callCount`);
- `failNext(call, n)` makes the next `n` calls fail as an outage;
- `hang(call, ms)` makes calls hang;
- `usageReports` keeps what was reported.

## Operations

- **Metrics:**
  - `billing_webhooks_total{provider,result}` (`accepted`, `duplicate`, `rejected`);
  - `billing_events_applied_total{type}`;
  - `billing_events_failed_total{reason}`;
  - `billing_provider_calls_total{call,outcome}`;
  - `billing_usage_report_failures_total`;
  - `billing_past_due_orgs` (gauge, set by `billing.grace`).
- **Logs:**
  - `billing_webhook_rejected` (provider, reason);
  - `billing_event_applied` (organisation, type, from and to status and plan);
  - `billing_event_ignored` and `billing_event_failed` (event id, reason);
  - `billing_plan_downgraded`;
  - `billing_provider_call` (call, outcome, duration);
  - `billing_apply_paused` at startup while paused.
- **Suggested alerts (OPS-04):**
  - any increase of `billing_events_failed_total`: page during business hours;
  - `billing_webhooks_total{result="rejected"}` above 20 in 10 minutes: a wrong secret after a rotation, or probing;
  - `billing_usage_report_failures_total` above 0 in a day;
  - a dead `billing.apply` job (PLT-02's dead-job alert).
- **On-call** starts with the organisation's `billing.*` audit events and its rows in `billing_subscriptions` and
  `billing_webhook_events`.
- **Privacy.** Stored:
  - the billing address;
  - provider references, the plan, the status and period dates.

  Card data and raw webhook bodies are never stored. Events go after 90 days. Customer and subscription rows go with
  the organisation's hard deletion (OPS-07). Invoices stay at the provider under its own retention.

## A real adapter's checklist

An adapter for the provider chosen under D9 implements `BillingProvider` and:

1. **Signatures.** Checks the provider's signature on the raw bytes, with a constant-time compare after a length
   check, and its timestamp within 5 minutes where the provider sends one. Both happen before parsing.
2. **Normalising.** Translates the provider's events into `BillingEvent`, with the provider's event time as
   `occurredAt` and the organisation of its metadata as `orgId`. An event it does not know is `BillingBodyError`.
3. **Idempotency.** Passes the platform's idempotency keys to the provider: `customer:<orgId>`,
   `checkout:<orgId>:<planId>:<10-minute window>`, `<orgId>:<meter>:<day>` and `cancel:<subscription id>`.
4. **Timeouts.** Honours the `AbortSignal`, and maps the provider's 5xx and timeouts to `BillingUnavailableError`.
5. **No card data.** Takes no card data: checkout and portal are the provider's hosted pages.
6. **Dependencies.** Uses `fetch` against the provider's HTTPS API where possible. An SDK needs its licence and an
   exact version in its issue.
7. **Configuration.** Adds its secrets as `_FILE`-capable variables and its origins to
   `PLATFORM_BILLING_ALLOWED_ORIGINS`.
8. **Tests.** Is tested against the provider's sandbox, and its prices are entered with each plan: `displayPrice`
   must match the provider's price.
