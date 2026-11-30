/**
 * The runner's counters and gauges until RUN-12 exports them as metrics (RUN-08 names them: `runner_busy`,
 * `runner_idle_stop_total`, `runner_auto_resume_total{result}`, `runner_schedule_missed_total`,
 * `runner_wake_seconds`, `runner_heartbeat_failures_total`). Each value is also in the log line of the event
 * that changed it, so a test or an operator reads it there.
 */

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
  return next
}

export function setGauge(name: string, value: number): void {
  gauges.set(name, value)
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
