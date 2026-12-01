/**
 * The browser's counters (RUN-06 "Observability"): what RUN-12 exports as
 * `runner_browser_calls_total{method,result}`, `runner_browser_call_seconds{method}`,
 * `runner_browser_crashes_total`, `runner_browser_live_sessions` and
 * `runner_browser_refused_total{reason}`, and RUN-14's live view: `runner_browser_watchers`,
 * `runner_browser_frames_sent_total`, `runner_browser_frames_dropped_total`,
 * `runner_browser_input_total{result}` and `runner_browser_takeovers_total{reason}`, and RUN-18's test accounts and
 * saved sign-ins: `runner_browser_secret_types_total{result}` and `runner_browser_signin_restores_total{result}`, and its
 * recordings, `runner_browser_recordings_total{format,result}`. They
 * are kept here, in
 * memory; the runner copies them into its registry before each OTLP export (`snapshot()`, `histograms()`), and
 * `prometheusText()` gives them in Prometheus' text format. No label holds a URL.
 */

import type { BrowserRefusalReason } from './network'

/** How many recent durations a method keeps for percentiles (the bench reads them). */
export const DURATIONS_KEPT = 1000

/** The buckets of `runner_browser_call_seconds`, in seconds. */
export const CALL_SECONDS_BUCKETS = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30] as const

interface Histogram {
  count: number
  sum: number
  buckets: number[]
  recent: number[]
}

export interface BrowserMetricsSnapshot {
  calls: Record<string, { ok: number; error: number }>
  crashes: number
  liveSessions: number
  refused: Partial<Record<BrowserRefusalReason, number>>
  watchers: number
  framesSent: number
  framesDropped: number
  /** Input calls by result: `ok` or the refusal. */
  input: Record<string, number>
  takeovers: Record<string, number>
  /** Typings by name (RUN-18): `typed` or why it was refused. */
  secretTypes: Record<string, number>
  /** Saved sign-ins handed to a new browser session (RUN-18): `restored` or `failed`. */
  signInRestores: Record<string, number>
  /** Recordings that ended (RUN-18), by format, then by result (`saved`, `time_limit`, `size_limit`, `failed`, `discarded`). */
  recordings: Record<string, Record<string, number>>
}

export class BrowserMetrics {
  private readonly calls = new Map<string, { ok: number; error: number }>()
  private readonly seconds = new Map<string, Histogram>()
  private readonly refusals = new Map<BrowserRefusalReason, number>()
  private crashCount = 0
  private live = 0
  private watching = 0
  private sent = 0
  private dropped = 0
  private readonly inputs = new Map<string, number>()
  private readonly takeoverCounts = new Map<string, number>()
  private readonly secretTypeCounts = new Map<string, number>()
  private readonly signInRestoreCounts = new Map<string, number>()
  private readonly recordingCounts = new Map<string, Map<string, number>>()

  call(method: string, ok: boolean, ms: number): void {
    const counts = this.calls.get(method) ?? { ok: 0, error: 0 }
    if (ok) counts.ok++
    else counts.error++
    this.calls.set(method, counts)
    const histogram = this.seconds.get(method) ?? { count: 0, sum: 0, buckets: CALL_SECONDS_BUCKETS.map(() => 0), recent: [] }
    const s = ms / 1000
    histogram.count++
    histogram.sum += s
    CALL_SECONDS_BUCKETS.forEach((bound, index) => { if (s <= bound) histogram.buckets[index]!++ })
    histogram.recent.push(ms)
    if (histogram.recent.length > DURATIONS_KEPT) histogram.recent.shift()
    this.seconds.set(method, histogram)
  }

  refused(reason: BrowserRefusalReason): void {
    this.refusals.set(reason, (this.refusals.get(reason) ?? 0) + 1)
  }

  crash(): void {
    this.crashCount++
  }

  setLiveSessions(count: number): void {
    this.live = count
  }

  setWatchers(count: number): void {
    this.watching = count
  }

  frameSent(): void {
    this.sent++
  }

  frameDropped(): void {
    this.dropped++
  }

  /** One `browser-pane:input` call: `ok` or why it was refused. */
  input(result: string): void {
    this.inputs.set(result, (this.inputs.get(result) ?? 0) + 1)
  }

  /** A takeover began or ended (`request`, `challenge`, `manual`, `owner`, `timeout`, `hand_back`). */
  takeover(reason: string): void {
    this.takeoverCounts.set(reason, (this.takeoverCounts.get(reason) ?? 0) + 1)
  }

  /** A test account typed by name, or refused (`typed`, `not_approved`, `wrong_environment`, `locked`…). */
  secretType(result: string): void {
    this.secretTypeCounts.set(result, (this.secretTypeCounts.get(result) ?? 0) + 1)
  }

  /** A saved sign-in handed to a new browser session (`restored`) or not (`failed`). */
  signInRestore(result: string): void {
    this.signInRestoreCounts.set(result, (this.signInRestoreCounts.get(result) ?? 0) + 1)
  }

  recording(format: string, result: string): void {
    const results = this.recordingCounts.get(format) ?? new Map<string, number>()
    results.set(result, (results.get(result) ?? 0) + 1)
    this.recordingCounts.set(format, results)
  }

  /**
   * Each method's call durations as totals (RUN-12 exports them over OTLP): count, sum in seconds, and per-bucket
   * counts where bucket i holds the calls in (CALL_SECONDS_BUCKETS[i-1], CALL_SECONDS_BUCKETS[i]], plus one bucket past
   * the last bound.
   */
  histograms(): Record<string, { count: number; sum: number; buckets: number[] }> {
    const out: Record<string, { count: number; sum: number; buckets: number[] }> = {}
    for (const [method, h] of this.seconds) {
      const buckets = h.buckets.map((cumulative, i) => cumulative - (i > 0 ? h.buckets[i - 1]! : 0))
      buckets.push(h.count - (h.buckets.at(-1) ?? 0))
      out[method] = { count: h.count, sum: h.sum, buckets }
    }
    return out
  }

  /** The recent durations of a method, in milliseconds (oldest first). */
  durations(method: string): number[] {
    return [...(this.seconds.get(method)?.recent ?? [])]
  }

  snapshot(): BrowserMetricsSnapshot {
    return {
      calls: Object.fromEntries([...this.calls].map(([method, counts]) => [method, { ...counts }])),
      crashes: this.crashCount,
      liveSessions: this.live,
      refused: Object.fromEntries(this.refusals),
      watchers: this.watching,
      framesSent: this.sent,
      framesDropped: this.dropped,
      input: Object.fromEntries(this.inputs),
      takeovers: Object.fromEntries(this.takeoverCounts),
      secretTypes: Object.fromEntries(this.secretTypeCounts),
      signInRestores: Object.fromEntries(this.signInRestoreCounts),
      recordings: Object.fromEntries([...this.recordingCounts].map(([format, results]) => [format, Object.fromEntries(results)])),
    }
  }

  /** The counters in Prometheus' text format (the runner exports them over OTLP instead, RUN-12). */
  prometheusText(): string {
    const lines: string[] = []
    lines.push('# TYPE runner_browser_calls_total counter')
    for (const [method, counts] of [...this.calls].sort()) {
      lines.push(`runner_browser_calls_total{method="${method}",result="ok"} ${counts.ok}`)
      lines.push(`runner_browser_calls_total{method="${method}",result="error"} ${counts.error}`)
    }
    lines.push('# TYPE runner_browser_call_seconds histogram')
    for (const [method, histogram] of [...this.seconds].sort(([a], [b]) => a.localeCompare(b))) {
      CALL_SECONDS_BUCKETS.forEach((bound, index) => lines.push(`runner_browser_call_seconds_bucket{method="${method}",le="${bound}"} ${histogram.buckets[index]}`))
      lines.push(`runner_browser_call_seconds_bucket{method="${method}",le="+Inf"} ${histogram.count}`)
      lines.push(`runner_browser_call_seconds_sum{method="${method}"} ${Number(histogram.sum.toFixed(6))}`)
      lines.push(`runner_browser_call_seconds_count{method="${method}"} ${histogram.count}`)
    }
    lines.push('# TYPE runner_browser_crashes_total counter', `runner_browser_crashes_total ${this.crashCount}`)
    lines.push('# TYPE runner_browser_live_sessions gauge', `runner_browser_live_sessions ${this.live}`)
    lines.push('# TYPE runner_browser_refused_total counter')
    for (const [reason, count] of [...this.refusals].sort()) lines.push(`runner_browser_refused_total{reason="${reason}"} ${count}`)
    lines.push('# TYPE runner_browser_watchers gauge', `runner_browser_watchers ${this.watching}`)
    lines.push('# TYPE runner_browser_frames_sent_total counter', `runner_browser_frames_sent_total ${this.sent}`)
    lines.push('# TYPE runner_browser_frames_dropped_total counter', `runner_browser_frames_dropped_total ${this.dropped}`)
    lines.push('# TYPE runner_browser_input_total counter')
    for (const [result, count] of [...this.inputs].sort()) lines.push(`runner_browser_input_total{result="${result}"} ${count}`)
    lines.push('# TYPE runner_browser_takeovers_total counter')
    for (const [reason, count] of [...this.takeoverCounts].sort()) lines.push(`runner_browser_takeovers_total{reason="${reason}"} ${count}`)
    lines.push('# TYPE runner_browser_secret_types_total counter')
    for (const [result, count] of [...this.secretTypeCounts].sort()) lines.push(`runner_browser_secret_types_total{result="${result}"} ${count}`)
    lines.push('# TYPE runner_browser_signin_restores_total counter')
    for (const [result, count] of [...this.signInRestoreCounts].sort()) lines.push(`runner_browser_signin_restores_total{result="${result}"} ${count}`)
    lines.push('# TYPE runner_browser_recordings_total counter')
    for (const [format, results] of [...this.recordingCounts].sort()) {
      for (const [result, count] of [...results].sort()) lines.push(`runner_browser_recordings_total{format="${format}",result="${result}"} ${count}`)
    }
    return `${lines.join('\n')}\n`
  }
}

/** The value at `p` (0 to 1) of `values`, by the nearest-rank method; NaN for none. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return Number.NaN
  const sorted = [...values].sort((a, b) => a - b)
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil(p * sorted.length)))
  return sorted[rank - 1]!
}

/**
 * The manager with every method call counted and timed (`calls_total`, `call_seconds`): a call that
 * throws or rejects counts as `error`. Setters and sync lookups are counted too; nothing else changes.
 */
export function instrumentBrowserManager<T extends object>(manager: T, metrics: BrowserMetrics, now: () => number = () => performance.now()): T {
  return new Proxy(manager, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver)
      if (typeof value !== 'function' || typeof property !== 'string' || property === 'constructor') return value
      return function instrumented(this: unknown, ...args: unknown[]) {
        const started = now()
        let result: unknown
        try {
          result = (value as (...a: unknown[]) => unknown).apply(target, args)
        } catch (error) {
          metrics.call(property, false, now() - started)
          throw error
        }
        if (result instanceof Promise) {
          return result.then(
            (resolved) => { metrics.call(property, true, now() - started); return resolved },
            (error: unknown) => { metrics.call(property, false, now() - started); throw error },
          )
        }
        metrics.call(property, true, now() - started)
        return result
      }
    },
  })
}
