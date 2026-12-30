# Billing

An owner pays for a plan, and the platform changes the organisation's plan when a payment succeeds, fails or a
subscription ends (PLT-16). No provider is chosen yet (decision D9). The flow runs behind a small interface, and a
`fake` provider exercises every path, so the real adapter is a contained change later.

- Code: `apps/platform-api/src/modules/billing/`.
- Tables: migration `0028_billing.sql`.
- Routes: `packages/platform-client/src/schemas/billing.ts` (WEB-18's billing page and plan picker call them).
- The fake provider's pages: `apps/platform-api/src/modules/billing/dev-pages.ts`.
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

## Routes

Owners only (`billing.manage`): admins, editors and viewers get 403. A signed-out request gets 401 and another
organisation's member 404. The routes take a session only (no API token), the unsafe ones need the CSRF token
(PLT-03), and every body is a strict schema, so an extra field answers 400.

| Route | Answer |
| --- | --- |
| `GET /api/v1/orgs/:orgId/billing` (`billing.get`) | `{ provider, enabled, status, plan: { id, name }, currentPeriodEnd, cancelAtPeriodEnd, graceEndsAt, billingEmail, allowedRedirectOrigins }`; `status` is the newest subscription's, null before any; `graceEndsAt` is when the plan of a `past_due` one goes, else null |
| `GET …/billing/plans` (`billing.plans.list`) | `{ items: [{ id, name, limits, displayPrice, purchasable, current }] }` for every plan that is not archived, `default` first; `purchasable` when the plan has a `priceRef` and billing is on |
| `POST …/billing/checkout` (`billing.checkout`) `{ planId }` | `{ url }` of the provider's checkout; `Idempotency-Key` supported (the same key gives the same `url`) |
| `POST …/billing/portal` (`billing.portal`) | `{ url }` of the provider's portal |
| `PUT …/billing/email` (`billing.email.update`) `{ billingEmail }` | `{ billingEmail }`: at most 254 characters, an address (else 400); sent to the provider, and the customer is made when there is none yet |

**Refusals:**

| Situation | Answer |
| --- | --- |
| Billing off (`none`) | checkout, portal and the address: 409 `conflict`, `details.reason: 'billing_disabled'`. `billing.get` and the plan list answer with `enabled: false` and nothing purchasable, so the page can say so |
| An unknown or archived `planId` | 404 `not_found` |
| A plan without `priceRef` (such as `default`) | 409, `plan_not_purchasable` |
| A subscription that is `active`, `trialing` or `past_due` | checkout: 409, `already_subscribed` (plan changes go through the portal) |
| No customer yet | portal: 409, `no_customer` |
| No billing address known | 409, `no_billing_email` |
| The provider does not answer within 10 s, or is down | 503 `unavailable` with `Retry-After: 30`; nothing is stored |
| More than 10 checkouts, or 10 portal sessions, an hour for the organisation | 429 `rate_limited` ([limits.md](limits.md)) |

**Checkout:**
- The success and cancel URLs are built by the server: `<PLATFORM_PUBLIC_URL>/o/<slug>/settings/billing?checkout=success`
  and `?checkout=cancelled`.
- The provider's idempotency key is `checkout:<orgId>:<planId>:<10-minute window>`, on top of the client's
  `Idempotency-Key`.
- The customer is created on first use: `insert … on conflict do nothing`, then a read, with the provider's key
  `customer:<orgId>`. Two checkouts at the same moment leave one row and one provider customer. The insert names no
  conflict target on purpose: both inserts carry the same `org_id` and the same `customer_ref`, and with
  `on conflict (org_id)` alone the second could fail on unique `(provider, customer_ref)` while the first had not
  committed yet (#427). A reference another organisation already has is refused (500), never attached.

**Portal.** The portal's return URL is `/o/<slug>/settings/billing`.

**Billing address:**
- The address defaults to the owner's verified address.
- It is personal data: the audit row `billing.email_changed` does not hold it.

WEB-18 sends the browser to a returned `url` only when its origin is one of `allowedRedirectOrigins`.

Audited: `billing.checkout_started` (the plan), `billing.portal_opened` and `billing.email_changed`.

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
- the worker does not take `billing.apply` and `billing.grace` jobs, so no plan changes;
- usage reporting goes on: it changes no plan.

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

Its pages are routes of platform-api itself. They are in the route table only with `PLATFORM_BILLING_PROVIDER=fake`;
otherwise they answer 404.

| Route | What it does |
| --- | --- |
| `GET /api/v1/dev/billing/fake-checkout?session=…` | the plan and its price, with the buttons "Pay" and "Cancel" |
| `POST /api/v1/dev/billing/fake-checkout` (form: `session`, `action=pay\|cancel`) | Pay: a signed `subscription.updated` (`active`, one month from now), then the success URL. Cancel: the cancel URL |
| `GET /api/v1/dev/billing/fake-portal?session=…` | the subscription, with "Cancel subscription", "Payment failed" and "Resume" |
| `POST /api/v1/dev/billing/fake-portal` (form: `session`, `action=cancel\|payment_failed\|resume`) | `canceled`; `invoice.payment_failed` then `past_due`; or `active`. Then the return URL |

**Sessions and delivery:**
- A session is 32 random bytes, lasts 30 minutes and is used once; it is the pages' only credential. An unknown or
  used session shows "Session expired" with 404.
- The events are posted to the process's own listener, `http://127.0.0.1:<PLATFORM_PORT>/api/v1/webhooks/billing/fake`,
  so the signature path runs exactly as for a real provider.
- The pages have no card fields.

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

### Trying it locally

Sign in as an owner with PLT-03's terminal recipe (`BASE`, `JAR` and `CSRF` as there; `ORG` from
`curl -s -b $JAR $BASE/api/v1/orgs`).

1. Set up the fake provider:
   - set `PLATFORM_BILLING_PROVIDER=fake` and `PLATFORM_BILLING_FAKE_SECRET=dev-only` (in `infra/.env.local` with the
     stack, else in `apps/platform-api/.env.local`);
   - start platform-api;
   - load the test plans: `cd apps/platform-api && bun scripts/plans.ts upsert --file test/fixtures/plans/dev-plans.json`.
2. `curl -s -b $JAR $BASE/api/v1/orgs/$ORG/billing/plans` lists `default` (`purchasable: false`) and `team-test`
   (`displayPrice.amountMinor: 2000`, `purchasable: true`).
3. Start a checkout:

   ```bash
   curl -s -b $JAR -X POST -H "Origin: $BASE" -H "X-CSRF-Token: $CSRF" -H 'Content-Type: application/json' -H "Idempotency-Key: $(bun -e 'console.log(crypto.randomUUID())')" -d '{"planId":"team-test"}' $BASE/api/v1/orgs/$ORG/billing/checkout
   ```

   It answers `{"url":"<BASE>/api/v1/dev/billing/fake-checkout?session=…"}`.
4. Open the URL and press Pay: the browser goes to `/o/<slug>/settings/billing?checkout=success`. That is WEB-18's
   page; platform-api alone answers its JSON 404 there.
5. Within a few seconds `GET …/plan` shows `team-test`, and `GET …/billing` shows `"status":"active"`.
6. `POST …/billing/portal` (same headers, no body) gives the portal. Press "Payment failed": `GET …/billing` shows
   `past_due`, and the owners' `billing.payment_failed` email is in Mailpit or in `apps/platform-api/.data/emails/`.
7. Restart with `PLATFORM_BILLING_GRACE_DAYS=0` and run `bun scripts/billing.ts run-grace`: `GET …/plan` shows
   `default`, and the workspaces are still listed.

## Usage reporting

For a plan whose `features.billing.meteredMeters` lists meters, each day's total of each meter goes to the provider
once.
- **The sweep.** The hourly `billing.report_usage` job enqueues one `billing.report_usage_day` job per organisation,
  meter and day (dedupe key `billing.usage:<orgId>:<meter>:<day>`).
- **The days.** Yesterday is reported from 02:00 UTC, when its rollups are complete, and the day before as a
  catch-up. Days before the subscription are not reported.
- **What is sent.** The day's total (`usage_daily`, dimension `''`) with the provider's idempotency key
  `<orgId>:<meter>:<day>`. The day is recorded in `billing_usage_reports`, so the sweep and its jobs may run any
  number of times.
- **Which subscriptions.** `active`, `trialing` and `past_due` ones; cancelled or downgraded subscriptions report
  nothing.
- **Failures** retry with the queue's backoff. A day still failing after its 8th attempt is logged at error
  (`billing_usage_report_failed`) and counted in `billing_usage_report_failures_total`.

## Deleting an organisation

PLT-04's `org.on_deleted` job calls billing's hook:
- every subscription of the organisation that is not `canceled` is cancelled at the provider at once, with the key
  `cancel:<subscription id>`, and marked `canceled`;
- a provider failure fails the job, which the queue retries with backoff, and the subscriptions already cancelled
  are not asked again;
- the deletion itself is not held up, and the organisation answers 404 throughout.

`billing_customers` and `billing_subscriptions`, with the billing address, go with the organisation's hard deletion
(OPS-07).

## The operator script

From `apps/platform-api` (add `--env-file=../../infra/.env.local` after `bun` with the stack):

```bash
bun scripts/billing.ts run-grace
```

```bash
bun scripts/billing.ts show --org <id or slug>
```

```bash
bun scripts/billing.ts replay --event <provider>:<event id>
```

- **`run-grace`** runs `billing.grace` once now. It is refused while `PLATFORM_BILLING_APPLY_PAUSED=1`.
- **`show`** prints the customer reference, the subscriptions and the last 20 events (ids, types, status, error;
  never bodies or addresses).
- **`replay`** puts a `failed` or `ignored` event back and applies it now, for example after its price was added to
  a plan. While paused it only queues it.

Exit codes: 0 done, 1 refused, 2 usage.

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
- **Measured** (`bun apps/platform-api/test/load/billing-webhooks.ts --events 1000 --concurrency 50`; 4 vCPU,
  16 GiB, platform-api, PostgreSQL 16 in Docker and the load generator on one machine):
  - all 1,000 events acknowledged (200) in about 1.9 s, about 520 a second;
  - acknowledgement p50 about 90 ms, p95 129 to 134 ms, so the target of p95 under 100 ms is not met on this machine;
  - all 1,000 applied 12 to 13 s after the first delivery (target under 60 s).

  At 25 at a time the throughput is the same and p95 is 72 ms. The time is queueing behind one process's throughput:
  a stored delivery is one transaction of two inserts, an unsigned one that stores nothing answers at about 1,100 a
  second, and `GET /healthz` at about 5,000. More api instances raise it.
- **On-call** starts with `bun scripts/billing.ts show --org <slug>` and the organisation's `billing.*` audit events.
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
   `ensureCustomer` returns the organisation's existing customer (also after the provider's keys expire), and
   updates its address.
4. **Timeouts.** Honours the `AbortSignal`, and maps the provider's 5xx and timeouts to `BillingUnavailableError`.
5. **No card data.** Takes no card data: checkout and portal are the provider's hosted pages.
6. **Dependencies.** Uses `fetch` against the provider's HTTPS API where possible. An SDK needs its licence and an
   exact version in its issue.
7. **Configuration.** Adds its secrets as `_FILE`-capable variables and its origins to
   `PLATFORM_BILLING_ALLOWED_ORIGINS`.
8. **Tests.** Is tested against the provider's sandbox, and its prices are entered with each plan: `displayPrice`
   must match the provider's price.
