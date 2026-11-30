/**
 * Batching OTLP/HTTP exporter for logs, traces and metrics.
 *
 * Records are queued and sent every `exportIntervalMs` (or sooner when a queue fills up), with
 * a bounded queue so a dead collector can never grow memory without limit. Failed sends are
 * retried a few times for retryable statuses (429, 502, 503, 504) and network errors, then
 * dropped and counted. While a send is in flight, later flushes wait for it and share one
 * follow-up send, so a slow collector never piles up sends.
 *
 * Metrics are the delta sums of `addToSum` plus whatever `collectMetrics` returns at each send
 * (gauges, histograms and cumulative sums a caller keeps itself, as the cloud runner does).
 */

import type { ResolvedOtelConfig } from './config.ts'
import {
  encodeLogsJson,
  encodeLogsProtobuf,
  encodeMetricsJson,
  encodeMetricsProtobuf,
  encodeTracesJson,
  encodeTracesProtobuf,
  type OtlpSignal,
} from './encode.ts'
import { msToNanos, type OtlpAttributes, type OtlpLogRecord, type OtlpMetric, type OtlpResource, type OtlpScope, type OtlpSpan, type OtlpSumMetric } from './model.ts'

/** Queue sizes: a full queue triggers a send; beyond MAX the oldest records are dropped. */
const FLUSH_AT = 256
const MAX_QUEUE = 2048
const REQUEST_TIMEOUT_MS = 10_000
const RETRY_DELAYS_MS = [500, 2000]
const RETRYABLE_STATUS = new Set([429, 502, 503, 504])

export interface ExportStatus {
  /** Time (ms) of the last send that the collector accepted. */
  lastSuccessAt?: number
  /** Time (ms) and message of the last failed send. */
  lastErrorAt?: number
  lastError?: string
  exported: { logs: number; spans: number; metricPoints: number }
  dropped: number
  /** `dropped` by signal (records for logs and traces, data points for metrics). */
  droppedBySignal: Record<OtlpSignal, number>
}

export interface ExportResult {
  signal: OtlpSignal
  ok: boolean
  status?: number
  error?: string
  count: number
}

type FetchLike = (input: string, init: { method: string; headers: Record<string, string>; body: string | Uint8Array; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>

export interface OtlpExporterOptions {
  fetch?: FetchLike
  now?: () => number
  /** Sleep between retries (tests pass a no-op). */
  sleep?: (ms: number) => Promise<void>
  /** Don't start the interval timer (tests flush by hand). */
  manualFlush?: boolean
  onError?: (message: string) => void
  /** At most this many logs and this many spans wait (default 2048); beyond it the oldest are dropped. */
  maxQueue?: number
  /** Metrics the caller keeps itself, read at each send. */
  collectMetrics?: () => OtlpMetric[]
  /** Records dropped: `queue` when the queue was full, `export` after the last failed attempt. */
  onDropped?: (signal: OtlpSignal, count: number, reason: 'queue' | 'export') => void
}

interface SumState {
  name: string
  description: string
  unit: string
  attributes: OtlpAttributes
  value: number
}

function stableKey(attributes: OtlpAttributes): string {
  return JSON.stringify(Object.keys(attributes).sort().map(k => [k, String(attributes[k])]))
}

export class OtlpExporter {
  private logs: OtlpLogRecord[] = []
  private spans: OtlpSpan[] = []
  private sums = new Map<string, SumState>()
  private sumStartMs: number
  private timer: ReturnType<typeof setInterval> | null = null
  private inFlight: Promise<ExportResult[]> | null = null
  private next: Promise<ExportResult[]> | null = null
  private closed = false
  private readonly maxQueue: number
  private readonly fetchImpl: FetchLike
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>
  readonly status: ExportStatus = { exported: { logs: 0, spans: 0, metricPoints: 0 }, dropped: 0, droppedBySignal: { logs: 0, traces: 0, metrics: 0 } }

  constructor(
    readonly config: ResolvedOtelConfig,
    private readonly resource: OtlpResource,
    private readonly scope: OtlpScope,
    private readonly options: OtlpExporterOptions = {},
  ) {
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init as RequestInit))
    this.now = options.now ?? Date.now
    this.sleep = options.sleep ?? ((ms) => new Promise(resolve => setTimeout(resolve, ms)))
    this.sumStartMs = this.now()
    this.maxQueue = options.maxQueue !== undefined && options.maxQueue > 0 ? Math.floor(options.maxQueue) : MAX_QUEUE
    if (!options.manualFlush) {
      this.timer = setInterval(() => { void this.flush() }, config.exportIntervalMs)
      // Never keep the process alive just for telemetry
      ;(this.timer as { unref?: () => void }).unref?.()
    }
  }

  emitLog(record: OtlpLogRecord): void {
    if (this.closed) return
    this.logs.push(record)
    this.trim(this.logs, 'logs')
    if (this.logs.length >= FLUSH_AT) void this.flush()
  }

  emitSpan(span: OtlpSpan): void {
    if (this.closed) return
    this.spans.push(span)
    this.trim(this.spans, 'traces')
    if (this.spans.length >= FLUSH_AT) void this.flush()
  }

  /** Add to a monotonic counter; values are summed per attribute set and sent as deltas. */
  addToSum(name: string, description: string, unit: string, attributes: OtlpAttributes, value: number): void {
    if (this.closed || !Number.isFinite(value) || value <= 0) return
    const key = `${name}|${stableKey(attributes)}`
    const existing = this.sums.get(key)
    if (existing) existing.value += value
    else this.sums.set(key, { name, description, unit, attributes, value })
  }

  private trim(queue: unknown[], signal: OtlpSignal): void {
    const over = queue.length - this.maxQueue
    if (over > 0) {
      queue.splice(0, over)
      this.countDropped(signal, over, 'queue')
    }
  }

  private countDropped(signal: OtlpSignal, count: number, reason: 'queue' | 'export'): void {
    this.status.dropped += count
    this.status.droppedBySignal[signal] += count
    try {
      this.options.onDropped?.(signal, count, reason)
    } catch {
      // a counter must never break the export
    }
  }

  private collected(): OtlpMetric[] {
    if (!this.options.collectMetrics) return []
    try {
      return this.options.collectMetrics().filter(metric => metric.points.length > 0)
    } catch (error) {
      this.options.onError?.(`OpenTelemetry metrics could not be collected: ${error instanceof Error ? error.message : String(error)}`)
      return []
    }
  }

  /** Send everything queued. A call while a send is in flight waits for it and shares one follow-up send. */
  flush(): Promise<ExportResult[]> {
    if (this.inFlight) {
      this.next ??= this.inFlight.then(() => {
        this.next = null
        return this.flush()
      })
      return this.next
    }
    const logs = this.logs.splice(0)
    const spans = this.spans.splice(0)
    const nowMs = this.now()
    const metrics: OtlpMetric[] = [...this.takeMetrics(nowMs), ...this.collected()]
    if (logs.length === 0 && spans.length === 0 && metrics.length === 0) return Promise.resolve([])

    const sends: Promise<ExportResult>[] = []
    const endpoints = this.config.endpoints
    if (!endpoints) return Promise.resolve([])
    const body = { resource: this.resource, scope: this.scope }
    const json = this.config.protocol === 'http/json'
    if (logs.length > 0) {
      const payload = json ? encodeLogsJson({ ...body, logs }) : encodeLogsProtobuf({ ...body, logs })
      sends.push(this.send('logs', endpoints.logs, payload, logs.length))
    }
    if (spans.length > 0) {
      const payload = json ? encodeTracesJson({ ...body, spans }) : encodeTracesProtobuf({ ...body, spans })
      sends.push(this.send('traces', endpoints.traces, payload, spans.length))
    }
    if (metrics.length > 0) {
      const points = metrics.reduce((n, m) => n + m.points.length, 0)
      const payload = json ? encodeMetricsJson({ ...body, metrics }) : encodeMetricsProtobuf({ ...body, metrics })
      sends.push(this.send('metrics', endpoints.metrics, payload, points))
    }
    const run = Promise.all(sends).finally(() => { this.inFlight = null })
    this.inFlight = run
    return run
  }

  private takeMetrics(nowMs: number): OtlpSumMetric[] {
    if (this.sums.size === 0) {
      this.sumStartMs = nowMs
      return []
    }
    const byName = new Map<string, OtlpSumMetric>()
    const start = msToNanos(this.sumStartMs)
    const end = msToNanos(Math.max(nowMs, this.sumStartMs + 1))
    for (const state of this.sums.values()) {
      let metric = byName.get(state.name)
      if (!metric) {
        metric = { name: state.name, description: state.description, unit: state.unit, points: [] }
        byName.set(state.name, metric)
      }
      metric.points.push({ attributes: state.attributes, startTimeUnixNano: start, timeUnixNano: end, value: state.value })
    }
    this.sums.clear()
    this.sumStartMs = nowMs
    return [...byName.values()]
  }

  private async send(signal: OtlpSignal, url: string, payload: string | Uint8Array, count: number): Promise<ExportResult> {
    const headers: Record<string, string> = {
      ...this.config.headers,
      'Content-Type': typeof payload === 'string' ? 'application/json' : 'application/x-protobuf',
    }
    let lastError = ''
    let lastStatus: number | undefined
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
      if (attempt > 0) await this.sleep(RETRY_DELAYS_MS[attempt - 1]!)
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
      try {
        const response = await this.fetchImpl(url, { method: 'POST', headers, body: payload, signal: controller.signal })
        lastStatus = response.status
        if (response.ok) {
          this.status.lastSuccessAt = this.now()
          if (signal === 'logs') this.status.exported.logs += count
          else if (signal === 'traces') this.status.exported.spans += count
          else this.status.exported.metricPoints += count
          return { signal, ok: true, status: response.status, count }
        }
        const text = await response.text().catch(() => '')
        lastError = `HTTP ${response.status}${text ? `: ${text.slice(0, 200)}` : ''}`
        if (!RETRYABLE_STATUS.has(response.status)) break
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error)
        lastStatus = undefined
      } finally {
        clearTimeout(timeout)
      }
    }
    this.status.lastErrorAt = this.now()
    this.status.lastError = `${signal}: ${lastError}`
    this.countDropped(signal, count, 'export')
    this.options.onError?.(`OpenTelemetry ${signal} export to ${url} failed: ${lastError}`)
    return { signal, ok: false, status: lastStatus, error: lastError, count }
  }

  /** Send what is queued and stop. */
  async shutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    try {
      await this.flush()
    } finally {
      this.closed = true
    }
  }
}
