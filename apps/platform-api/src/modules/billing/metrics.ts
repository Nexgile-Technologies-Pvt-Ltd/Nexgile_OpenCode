/** Billing metrics (PLT-16, "Observability"). Labels take known values only: provider ids, event types, call names, reasons. */
import type { Counter, Gauge, MetricsRegistry } from '../../observability/metrics.ts'

export interface BillingMetrics {
  /** result: accepted, duplicate, rejected. */
  webhooks: Counter
  applied: Counter
  /** reason: unmapped_price, org_mismatch, error. */
  failed: Counter
  /** outcome: ok, unavailable, error. */
  providerCalls: Counter
  usageReportFailures: Counter
  pastDueOrgs: Gauge
}

const byRegistry = new WeakMap<MetricsRegistry, BillingMetrics>()

export function createBillingMetrics(registry: MetricsRegistry): BillingMetrics {
  let m = byRegistry.get(registry)
  if (!m) {
    m = {
      webhooks: registry.counter('billing_webhooks_total', 'Billing webhook deliveries, by provider and result (accepted, duplicate, rejected).', ['provider', 'result']),
      applied: registry.counter('billing_events_applied_total', 'Billing events applied, by type.', ['type']),
      failed: registry.counter('billing_events_failed_total', 'Billing events that could not be applied, by reason (unmapped_price, org_mismatch).', ['reason']),
      providerCalls: registry.counter('billing_provider_calls_total', 'Calls to the billing provider, by call and outcome (ok, unavailable, error).', ['call', 'outcome']),
      usageReportFailures: registry.counter('billing_usage_report_failures_total', 'Days of metered usage the provider still refused after the last attempt.'),
      pastDueOrgs: registry.gauge('billing_past_due_orgs', 'Organisations with a past_due subscription (set by billing.grace).'),
    }
    byRegistry.set(registry, m)
  }
  return m
}
