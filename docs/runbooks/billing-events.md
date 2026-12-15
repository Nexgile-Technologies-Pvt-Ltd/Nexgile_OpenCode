---
owner: PLT-16
last_reviewed: 2026-12-10
alerts: [BillingEventsFailed, BillingWebhooksRejected, BillingUsageReportFailures]
---
# Billing events, webhooks and usage reports

Status: Draft (OPS-04 M2, #463, for PLT-16). Alerts in `infra/observability/alerts/platform.yaml`:
`BillingEventsFailed` (page, business hours only: `hours: business`), `BillingWebhooksRejected` and
`BillingUsageReportFailures` (ticket). How billing works is [docs/cloud/billing.md](../cloud/billing.md).

## What it means

`BillingEventsFailed`: a billing event the provider sent could not be applied (`billing_events_failed_total{reason}`).
The organisation's plan did not change when it should have: a customer who paid is still on the old plan, or one who
cancelled still has the paid one. Reasons: `unmapped_price` (a price no plan carries), `org_mismatch` (the metadata
names another organisation; never trusted, nothing changed), or an error after the 8th attempt. The event is stored
and can be replayed; nothing is lost.

It pages only during business hours (09:00 to 21:00 IST): out of hours it waits, because a plan a few hours late harms
no one and the provider keeps the record.

### Billing webhooks

`BillingWebhooksRejected`: more than 20 deliveries refused in 10 minutes (`billing_webhooks_total{result="rejected"}`):
a wrong signing secret after a rotation (the provider's real events are refused, and it retries them), or someone
probing the endpoint.

### Usage reports

`BillingUsageReportFailures`: the provider refused a day of metered usage after the 8th attempt
(`billing_usage_report_failures_total`). That day is not invoiced until it is sent again.

## Dashboard

The service overview's billing row. In Explore:

- `sum by (reason) (increase(billing_events_failed_total[1d]))`; `sum by (provider, result) (rate(billing_webhooks_total[10m]))`.
- `sum by (call, outcome) (rate(billing_provider_calls_total[30m]))`.
- Logs: `{service_name="nexgile-platform-api"} | event=~"billing_event_failed|billing_webhook_rejected|billing_usage_report_failed"`
  (event id, reason; never bodies or addresses).

## First 5 minutes

1. **Events failed**: read the reason in `billing_event_failed`, then `cd apps/platform-api && bun scripts/billing.ts
   show --org <id or slug>` for the organisation's subscriptions and last 20 events.
2. `unmapped_price`: a new price in the provider that no plan carries yet (`bun scripts/plans.ts list` shows each
   plan's `priceRef`).
3. `org_mismatch`: someone edited the subscription's metadata in the provider. Find out who before changing anything.
4. **Webhooks rejected**: which `reason` (`signature_missing`, `signature_invalid`, `timestamp_out_of_window`)? Was
   the webhook secret rotated today? Do the refusals come from the provider's published addresses?
5. **Usage reports**: `billing_provider_call` lines with `outcome` not ok for `report_usage`: the provider down, or a
   subscription it no longer knows.

## Mitigations

- **`unmapped_price`**: add the price to its plan (`bun scripts/plans.ts upsert --file <plans file>`), then
  `bun scripts/billing.ts replay --event <provider>:<event id>`.
- **A faulty adapter or provider changing plans wrongly**: set `PLATFORM_BILLING_APPLY_PAUSED=1` and restart the
  workers: webhooks are still stored and acknowledged, no plan changes. Unset it when fixed; events apply in order.
- **A wrong secret**: put the provider's current signing secret in the service's settings and restart; the provider
  retries the refused deliveries by itself.
- **Probing**: nothing to do unless it is heavy; the route is limited to 100 a second.
- **Usage reports**: once the provider answers, the next hourly sweep sends the missing days again (each day is sent
  once, with the provider's idempotency key).

## When to escalate

- Plans changed wrongly for many organisations: pause applying (above), then SEV2 with the owner of PLT-16.
- `org_mismatch`: tell the owner of PLT-16 and OPS-05 (security): it may be an attempt to move a paid plan.
- The provider down for more than a day: the finance contact, so invoices can be adjusted.
