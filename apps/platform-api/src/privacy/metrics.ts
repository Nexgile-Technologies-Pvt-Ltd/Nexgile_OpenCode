/**
 * Privacy metrics (OPS-07 "Observability"). Labels are states, step names and subject types, never a person's or an
 * organisation's id (docs/cloud/observability.md).
 *
 * - `privacy_deletion_requests{status, subject_type}`: requests by state, set by every deletion sweep;
 * - `privacy_deletion_overdue_requests`: requests still not done 25 days after they were made (alert
 *   `PrivacyDeletionOverdue`, a ticket);
 * - `privacy_deletion_failing_requests`: requests whose current step has failed for 24 hours or more (alert
 *   `PrivacyDeletionStepFailing`, a ticket);
 * - `privacy_deletion_steps_total{step, result}`: step runs (done, failed, waiting);
 * - `privacy_retention_deleted_total{data}`: rows the retention job deleted, by kind of data.
 */
import { MetricsRegistry, type Counter, type Gauge } from '../observability/metrics.ts'

export interface PrivacyMetrics {
  requests: Gauge
  overdue: Gauge
  failing: Gauge
  steps: Counter
  retentionDeleted: Counter
}

const byRegistry = new WeakMap<MetricsRegistry, PrivacyMetrics>()

/** The privacy metrics of a registry, made once per registry (a metric name can be registered only once). */
export function privacyMetricsFor(registry: MetricsRegistry = new MetricsRegistry()): PrivacyMetrics {
  let metrics = byRegistry.get(registry)
  if (!metrics) {
    metrics = {
      requests: registry.gauge('privacy_deletion_requests', 'Deletion requests (OPS-07), by status and subject type; set by each deletion sweep.', ['status', 'subject_type']),
      overdue: registry.gauge('privacy_deletion_overdue_requests', 'Deletion requests still not done 25 days after they were made.'),
      failing: registry.gauge('privacy_deletion_failing_requests', 'Deletion requests whose current step has failed for 24 hours or more.'),
      steps: registry.counter('privacy_deletion_steps_total', 'Deletion step runs, by step and result (done, failed, waiting).', ['step', 'result']),
      retentionDeleted: registry.counter('privacy_retention_deleted_total', 'Rows the privacy retention job deleted or emptied, by kind of data.', ['data']),
    }
    byRegistry.set(registry, metrics)
  }
  return metrics
}
