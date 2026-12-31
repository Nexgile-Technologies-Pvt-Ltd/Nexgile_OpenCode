/** Usage and quota metrics (PLT-11 step 13). Labels take the known meter and limit names only (bounded). */
import type { Counter, Gauge, MetricsRegistry } from '../../observability/metrics.ts'

export interface UsageMetrics {
  recorded: Counter
  duplicate: Counter
  rejected: Counter
  quotaRefusals: Counter
  quotaStops: Counter
  drift: Counter
  /** CTL-1: what runners were answered when they asked for money, and workspaces that used some and never reported it. */
  budgetAsks: Counter
  budgetGaps: Counter
  runnerSecondsLastHour: Gauge
}

const byRegistry = new WeakMap<MetricsRegistry, UsageMetrics>()

export function createUsageMetrics(registry: MetricsRegistry): UsageMetrics {
  let m = byRegistry.get(registry)
  if (!m) {
    m = {
      recorded: registry.counter('usage_events_recorded_total', 'Usage events recorded, by meter and source.', ['meter', 'source']),
      duplicate: registry.counter('usage_events_duplicate_total', 'Usage events not recorded because their idempotency key was (a retried producer), by meter.', ['meter']),
      rejected: registry.counter('usage_events_rejected_total', 'Usage events refused, by meter and reason (over_cap, not_an_integer, negative, unknown_meter).', ['meter', 'reason']),
      quotaRefusals: registry.counter('quota_refusals_total', 'Requests refused by a plan limit, by limit key.', ['limit']),
      quotaStops: registry.counter('quota_stops_total', 'Workspaces stopped because their organisation passed a monthly limit plus its grace.'),
      drift: registry.counter('usage_rollup_drift_total', 'usage_daily rows usage.reconcile corrected, by meter.', ['meter']),
      budgetAsks: registry.counter('usage_budget_asks_total', 'Purses that runners asked for before a call to a model, by answer (granted, wait, ended).', ['state']),
      budgetGaps: registry.counter('usage_budget_gaps_total', 'Purses of workspaces that used money and never reported it.'),
      runnerSecondsLastHour: registry.gauge('usage_runner_seconds_last_hour_timestamp', 'Start (Unix seconds) of the newest closed hour usage.runner_seconds has counted.'),
    }
    byRegistry.set(registry, m)
  }
  return m
}
