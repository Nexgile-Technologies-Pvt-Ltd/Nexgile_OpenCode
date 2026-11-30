/**
 * RUN-08's counters and gauges (`runner_busy`, `runner_idle_stop_total`, `runner_auto_resume_total{result}`,
 * `runner_schedule_missed_total`, `runner_wake_seconds`, `runner_heartbeat_failures_total`). Each value is also in the
 * log line of the event that changed it, and each change goes on to RUN-12's registry (`telemetry/metrics.ts`), which
 * exports it (`runner_wake_seconds` as a histogram).
 */
import { METRICS, metricsRegistry, type MetricName } from './telemetry/metrics.ts'

const counters = new Map<string, number>()
const gauges = new Map<string, number>()

function key(name: string, labels?: Record<string, string>): string {
  if (!labels) return name
  const parts = Object.keys(labels).sort().map(k => `${k}="${labels[k]}"`)
  return `${name}{${parts.join(',')}}`
}

/** Adds `by` (default 1) to a counter; returns its new value. */
export function incrementCounter(name: string, by = 1, labels?: Record<string, string>): number {
  const k = key(name, labels)
  const next = (counters.get(k) ?? 0) + by
  counters.set(k, next)
  if (name in METRICS) metricsRegistry()?.inc(name as MetricName, labels, by)
  return next
}

export function setGauge(name: string, value: number): void {
  gauges.set(name, value)
  if (!(name in METRICS)) return
  const metric = name as MetricName
  if (METRICS[metric].kind === 'histogram') metricsRegistry()?.observe(metric, undefined, value)
  else metricsRegistry()?.set(metric, undefined, value)
}

/** Every counter and gauge now, by name with labels (`name{label="value"}`). */
export function metricsSnapshot(): Record<string, number> {
  return Object.fromEntries([...counters, ...gauges].sort(([a], [b]) => a.localeCompare(b)))
}

/** Tests only. */
export function resetMetrics(): void {
  counters.clear()
  gauges.clear()
}
