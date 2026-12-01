/**
 * The abuse detector's metrics (OPS-13 step 6), on the worker that runs `abuse.detect`; OPS-04's alert rules
 * (`infra/observability/alerts/abuse.yaml`) read them:
 * - `abuse_signals_total{rule,action}` (`nexgile.abuse.signals`): signals written, by rule and what was done; a
 *   `mining` signal pages, the others open a ticket. Each rule and action the detector can write is exported at 0
 *   from the start, so the alerts' `increase()` sees the first signal of an instance too (a series that first
 *   appears at 1 has no increase);
 * - `abuse_detector_last_run_timestamp` and `abuse_detector_last_success_timestamp` (Unix seconds): the end of the
 *   last cycle, and of the last one whose source answered both reads; the time the job was registered before the
 *   first cycle (registerAbuseJobs), so a restart opens no ticket and a detector that never finishes one does after
 *   15 minutes. 0 on an instance that does not run it, so the rules take the largest value across instances;
 * - `abuse_detector_enabled`: 1 on a worker that registered the job (a source is configured), so the "last run" alert
 *   stays quiet where no detector runs;
 * - `abuse_source_failures_total{input}` (`cpu`, `egress`): reads of the source that threw;
 * - `abuse_detector_run_seconds`: the duration of a cycle (OPS-08: 60 s or less with 500 runners).
 */
import type { Counter, Gauge, Histogram, MetricsRegistry } from '../../observability/metrics.ts'

export interface AbuseMetrics {
  signals: Counter
  lastRun: Gauge
  lastSuccess: Gauge
  enabled: Gauge
  sourceFailures: Counter
  runSeconds: Histogram
}

const RUN_BUCKETS = [0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300] as const

/** The rule and action pairs the detector writes (detector.ts), exported at 0 from the start. */
export const ABUSE_SIGNAL_SERIES = [
  { rule: 'compute', action: 'ticket' },
  { rule: 'compute', action: 'stop' },
  { rule: 'mining', action: 'suspend' },
  { rule: 'scanning', action: 'ticket' },
  { rule: 'mail', action: 'ticket' },
  { rule: 'egress_denials', action: 'ticket' },
] as const

const byRegistry = new WeakMap<MetricsRegistry, AbuseMetrics>()

export function createAbuseMetrics(registry: MetricsRegistry): AbuseMetrics {
  let m = byRegistry.get(registry)
  if (!m) {
    m = {
      signals: registry.counter('abuse_signals_total', 'Abuse signals the detector wrote, by rule and action (ticket, stop or suspend).', ['rule', 'action']),
      lastRun: registry.gauge('abuse_detector_last_run_timestamp', 'Unix time the last abuse detector cycle ended (before the first, when the detector started; 0 where it does not run).'),
      lastSuccess: registry.gauge('abuse_detector_last_success_timestamp', 'Unix time the last abuse detector cycle whose source answered ended (before the first, when the detector started; 0 where it does not run).'),
      enabled: registry.gauge('abuse_detector_enabled', 'Whether this instance runs the abuse detector (1) or not (0).'),
      sourceFailures: registry.counter('abuse_source_failures_total', 'Reads of the abuse source that failed, by input (cpu or egress).', ['input']),
      runSeconds: registry.histogram('abuse_detector_run_seconds', 'Duration of an abuse detector cycle.', [], RUN_BUCKETS),
    }
    for (const labels of ABUSE_SIGNAL_SERIES) m.signals.inc(labels, 0)
    for (const input of ['cpu', 'egress']) m.sourceFailures.inc({ input }, 0)
    byRegistry.set(registry, m)
  }
  return m
}
