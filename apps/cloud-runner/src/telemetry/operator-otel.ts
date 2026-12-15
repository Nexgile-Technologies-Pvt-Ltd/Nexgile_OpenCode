/**
 * Operator metrics and traces over OTLP/HTTP to the platform's collector (RUN-12 steps 4 and 6), configured only by
 * the runner's own variables and never by the customer's OpenTelemetry settings (step 8):
 *
 * - `NEXGILE_RUNNER_OTLP_ENDPOINT`: the collector's base URL (PLT-07 sets it per environment, OPS-04 runs the
 *   collector, reached without the egress gateway). Unset: no exporter, no timer, no network, no span.
 * - `NEXGILE_RUNNER_OTLP_HEADERS`: `k=v,k2=v2` (values URL-decoded, as `OTEL_EXPORTER_OTLP_HEADERS`); never logged,
 *   and registered with the redaction.
 * - `NEXGILE_RUNNER_OTLP_INTERVAL_MS`: export interval, 1,000 to 300,000 (default 15,000).
 * - `NEXGILE_RUNNER_OTLP_PROTOCOL`: `http/protobuf` (default) or `http/json`.
 *
 * Resource: `service.name=nexgile-runner`, `service.instance.id` (one per process, OPS-04), `service.version`,
 * `nexgile.workspace_id`, `nexgile.runner_id`, `deployment.environment` (`NEXGILE_ENV`). Exports go through the repository's `OtlpExporter` (ADR 0010; gauges and
 * histograms were added to its model for this): at most 2,000 spans wait, a send is tried 3 times and then dropped and
 * counted in `runner_telemetry_dropped_total{signal}`, and a dead collector never slows a request.
 *
 * Traces: one span per RPC request, `rpc <namespace>`, with `rpc.channel`, `rpc.code`, `nexgile.principal_kind` and
 * `nexgile.principal_id_hash` (SHA-256 of `sub`, first 16 hex characters), the child of the gateway's `traceparent`
 * when the connection's upgrade request sent one. Turns get a `nexgile.turn` span (duration, outcome, backend, token
 * counts), and clones, token refreshes and key fetches a span from their log event. Never an argument, a result, a
 * prompt or a file's content. At most 10,000 spans a minute; past that they are counted, not recorded
 * (`runner_spans_sampled_out_total`, `runner_trace_sample_ratio`).
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash, randomBytes } from 'node:crypto'
import {
  msToNanos,
  OtlpExporter,
  parseKeyValueList,
  signalEndpoints,
  SpanKind,
  StatusCode,
  type OtlpAttributes,
  type OtlpExporterOptions,
  type OtlpProtocol,
  type OtlpSpan,
  type ResolvedOtelConfig,
} from '@nexgile/shared/telemetry/otlp'
import { registerSecretValue } from './redact.ts'
import { channelGroupOf, type MetricsRegistry } from './metrics.ts'

export const DEFAULT_OPERATOR_INTERVAL_MS = 15_000
export const OPERATOR_QUEUE_MAX = 2_000
export const MAX_SPANS_PER_MINUTE = 10_000

export interface OperatorOtelConfig {
  endpoint: string
  headers: Record<string, string>
  intervalMs: number
  protocol: OtlpProtocol
}

/** The variables, checked. `config` is null when the endpoint is unset; `problems` name the variable (exit 78). */
export function readOperatorOtelConfig(env: Record<string, string | undefined>): { config: OperatorOtelConfig | null; problems: string[] } {
  const problems: string[] = []
  const endpoint = env.NEXGILE_RUNNER_OTLP_ENDPOINT?.trim()
  const headersRaw = env.NEXGILE_RUNNER_OTLP_HEADERS
  const intervalRaw = env.NEXGILE_RUNNER_OTLP_INTERVAL_MS?.trim()
  const protocolRaw = env.NEXGILE_RUNNER_OTLP_PROTOCOL?.trim()
  let intervalMs = DEFAULT_OPERATOR_INTERVAL_MS
  if (intervalRaw) {
    const n = Number(intervalRaw)
    if (!/^\d+$/.test(intervalRaw) || n < 1_000 || n > 300_000) problems.push('NEXGILE_RUNNER_OTLP_INTERVAL_MS must be a whole number of milliseconds from 1000 to 300000')
    else intervalMs = n
  }
  let protocol: OtlpProtocol = 'http/protobuf'
  if (protocolRaw) {
    if (protocolRaw === 'http/json' || protocolRaw === 'http/protobuf') protocol = protocolRaw
    else problems.push('NEXGILE_RUNNER_OTLP_PROTOCOL must be http/protobuf or http/json')
  }
  const headers: Record<string, string> = {}
  if (headersRaw?.trim()) {
    for (const part of headersRaw.split(',')) {
      if (!part.trim()) continue
      if (part.indexOf('=') <= 0) {
        problems.push('NEXGILE_RUNNER_OTLP_HEADERS must be a list of name=value pairs separated by commas')
        break
      }
    }
    for (const [name, value] of Object.entries(parseKeyValueList(headersRaw))) {
      if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/.test(name) || /[\r\n\0]/.test(value)) {
        problems.push('NEXGILE_RUNNER_OTLP_HEADERS has a header name or value that is not allowed')
        continue
      }
      headers[name] = value
    }
  }
  if (!endpoint) {
    if (headersRaw?.trim() || intervalRaw || protocolRaw) problems.push('NEXGILE_RUNNER_OTLP_HEADERS, _INTERVAL_MS and _PROTOCOL need NEXGILE_RUNNER_OTLP_ENDPOINT')
    return { config: null, problems }
  }
  try {
    const url = new URL(endpoint)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('scheme')
    if (url.username || url.password || url.search || url.hash) {
      problems.push('NEXGILE_RUNNER_OTLP_ENDPOINT must be an http(s) URL without user, password, query or fragment (put credentials in NEXGILE_RUNNER_OTLP_HEADERS)')
    }
  } catch {
    problems.push('NEXGILE_RUNNER_OTLP_ENDPOINT must be an http:// or https:// URL')
  }
  return { config: problems.length > 0 ? null : { endpoint, headers, intervalMs, protocol }, problems }
}

/** The endpoint's host, the only part of it a log line names. */
export function endpointHost(endpoint: string): string {
  try {
    return new URL(endpoint).host
  } catch {
    return 'invalid'
  }
}

export interface OperatorResource {
  version: string
  workspaceId: string
  runnerId: string
  environment: string
  /** Set for a process of the runner other than the runner itself (`egress-gateway`). */
  component?: string
}

export function operatorResource(r: OperatorResource): OtlpAttributes {
  return {
    'service.name': 'nexgile-runner',
    // OPS-04: each process pushes its own cumulative series, so the backend needs one `instance` per process (the runner
    // and its egress gateway are two); without it every runner's counters land on one series and overwrite each other.
    'service.instance.id': r.component ? `${r.runnerId}:${r.component}` : r.runnerId,
    'service.version': r.version,
    'nexgile.workspace_id': r.workspaceId,
    'nexgile.runner_id': r.runnerId,
    'deployment.environment': r.environment,
    ...(r.component ? { 'nexgile.component': r.component } : {}),
  }
}

/** SHA-256 of a principal id, first 16 hex characters: joins a person's spans without naming them. */
export function hashPrincipalId(sub: string): string {
  return createHash('sha256').update(sub).digest('hex').slice(0, 16)
}

const hexId = (bytes: 16 | 8) => {
  let id = randomBytes(bytes).toString('hex')
  if (/^0+$/.test(id)) id = `${'0'.repeat(bytes * 2 - 1)}1`
  return id
}

export interface SpanContext {
  traceId: string
  spanId: string
}

export interface ActiveSpan extends SpanContext {
  /** Ends the span once (later calls do nothing). */
  end(attributes?: OtlpAttributes, status?: 'ok' | 'error'): void
}

export interface TracerOptions {
  emit: (span: OtlpSpan) => void
  registry?: MetricsRegistry | null
  now?: () => number
  maxPerMinute?: number
}

/** Spans with the context kept across awaits (AsyncLocalStorage), and the per-minute limit. */
export class OperatorTracer {
  private readonly store = new AsyncLocalStorage<SpanContext>()
  private readonly now: () => number
  private readonly maxPerMinute: number
  private minute = -1
  private recorded = 0
  private sampledOut = 0

  constructor(private readonly options: TracerOptions) {
    this.now = options.now ?? Date.now
    this.maxPerMinute = options.maxPerMinute ?? MAX_SPANS_PER_MINUTE
  }

  /** The span the caller runs in, for log lines' `trace_id`/`span_id`. */
  current(): SpanContext | undefined {
    return this.store.getStore()
  }

  private admit(nowMs: number): boolean {
    const minute = Math.floor(nowMs / 60_000)
    if (minute !== this.minute) {
      if (this.minute !== -1) {
        const total = this.recorded + this.sampledOut
        this.options.registry?.set('runner_trace_sample_ratio', undefined, total === 0 ? 1 : this.recorded / total)
      }
      this.minute = minute
      this.recorded = 0
      this.sampledOut = 0
    }
    if (this.recorded >= this.maxPerMinute) {
      this.sampledOut++
      this.options.registry?.inc('runner_spans_sampled_out_total')
      return false
    }
    this.recorded++
    return true
  }

  /**
   * Start a span (null when over the limit). Its parent is `parent`, else the span the caller runs in, else none.
   * `startMs` lets a span be made after the fact from a log event's duration.
   */
  start(name: string, attributes: OtlpAttributes, options: { parent?: SpanContext | null; kind?: number; startMs?: number } = {}): ActiveSpan | null {
    const startMs = options.startMs ?? this.now()
    if (!this.admit(this.now())) return null
    const parent = options.parent === undefined ? this.current() : options.parent ?? undefined
    const traceId = parent?.traceId ?? hexId(16)
    const spanId = hexId(8)
    let ended = false
    return {
      traceId,
      spanId,
      end: (more = {}, status) => {
        if (ended) return
        ended = true
        const endMs = this.now()
        try {
          this.options.emit({
            traceId,
            spanId,
            ...(parent ? { parentSpanId: parent.spanId } : {}),
            name,
            kind: options.kind ?? SpanKind.INTERNAL,
            startTimeUnixNano: msToNanos(startMs),
            endTimeUnixNano: msToNanos(Math.max(endMs, startMs)),
            attributes: { ...attributes, ...more },
            ...(status ? { status: { code: status === 'ok' ? StatusCode.OK : StatusCode.ERROR } } : {}),
          })
        } catch {
          // a span never breaks the work it measures
        }
      },
    }
  }

  run<T>(span: SpanContext, fn: () => T): T {
    return this.store.run({ traceId: span.traceId, spanId: span.spanId }, fn)
  }
}

/** The `traceparent` of a connection as a parent span context. */
export function parentFromTraceparent(traceparent: string | undefined): SpanContext | null {
  if (!traceparent) return null
  const match = /^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/.exec(traceparent)
  return match ? { traceId: match[1]!, spanId: match[2]! } : null
}

export interface RpcRequestInfo {
  principal?: { sub: string; kind: 'person' | 'platform' }
  traceparent?: string
}

/**
 * `instrumentRequest` for the WebSocket server: `runner_rpc_requests_total{channel_group,code}`,
 * `runner_rpc_duration_seconds{channel_group}` and, with a tracer, the request's span. Costs one `performance.now()`,
 * two map updates and (with a tracer) one span object per request.
 */
export function rpcInstrument(options: { registry: MetricsRegistry; tracer: OperatorTracer | null; groups: ReadonlySet<string> }) {
  const { registry, tracer, groups } = options
  return (ctx: RpcRequestInfo, channel: string) => {
    const started = performance.now()
    const group = channelGroupOf(channel, groups)
    const span = tracer?.start(`rpc ${group}`, {
      'rpc.system': 'nexgile-ws',
      'rpc.channel': channel.slice(0, 120),
      'nexgile.principal_kind': ctx.principal?.kind ?? 'none',
      ...(ctx.principal ? { 'nexgile.principal_id_hash': hashPrincipalId(ctx.principal.sub) } : {}),
    }, { parent: parentFromTraceparent(ctx.traceparent), kind: 2 /* SERVER */ }) ?? null
    return {
      run: <T>(fn: () => T): T => (span && tracer ? tracer.run(span, fn) : fn()),
      end: (code: string) => {
        registry.inc('runner_rpc_requests_total', { channel_group: group, code })
        registry.observe('runner_rpc_duration_seconds', { channel_group: group }, (performance.now() - started) / 1000)
        span?.end({ 'rpc.code': code }, code === 'OK' ? 'ok' : 'error')
      },
    }
  }
}

/** Spans made from the log events of work done outside a request (start-up and background). */
export function spanFromLogEvent(tracer: OperatorTracer, event: string, fields: Record<string, unknown>, nowMs = Date.now()): void {
  const durationMs = typeof fields.ms === 'number' ? fields.ms : typeof fields.seconds === 'number' ? fields.seconds * 1000 : null
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs < 0) return
  let name: string | null = null
  const attributes: OtlpAttributes = {}
  if (event === 'github.checkout' && (fields.action === 'clone' || fields.action === 'fetch')) {
    name = `git ${fields.action}`
    attributes['nexgile.result'] = String(fields.result)
    // RUN-03 logs nameWithOwner; traces may carry it (never a label)
    if (typeof fields.repository === 'string') attributes['nexgile.repository'] = fields.repository.slice(0, 200)
  } else if (event === 'github.token_refresh') {
    name = 'github token refresh'
    attributes['nexgile.result'] = String(fields.result)
  } else if (event === 'data_key.fetch' && fields.result === 'ok') {
    name = 'data key fetch'
  }
  if (!name) return
  tracer.start(name, attributes, { parent: null, startMs: nowMs - durationMs })?.end({}, fields.result === 'error' || fields.result === 'failed' ? 'error' : 'ok')
}

export interface OperatorTelemetry {
  config: OperatorOtelConfig
  exporter: OtlpExporter
  tracer: OperatorTracer
  shutdown(): Promise<void>
}

/** The exporter and tracer for `config`, metrics read from `registry` at each send. */
export function startOperatorTelemetry(options: {
  config: OperatorOtelConfig
  resource: OperatorResource
  registry: MetricsRegistry
  onExportFailed?: (signal: string, host: string, error: string) => void
  fetch?: OtlpExporterOptions['fetch']
}): OperatorTelemetry {
  const { config, registry } = options
  for (const value of Object.values(config.headers)) registerSecretValue(value)
  const resolved: ResolvedOtelConfig = {
    enabled: true,
    source: 'environment',
    endpoints: signalEndpoints(config.endpoint),
    protocol: config.protocol,
    headers: config.headers,
    includeContent: false,
    serviceName: 'nexgile-runner',
    resourceAttributes: {},
    exportIntervalMs: config.intervalMs,
  }
  const host = endpointHost(config.endpoint)
  const lastFailure = new Map<string, number>()
  const exporter = new OtlpExporter(resolved, { attributes: operatorResource(options.resource) }, { name: 'nexgile.runner', version: options.resource.version }, {
    maxQueue: OPERATOR_QUEUE_MAX,
    collectMetrics: () => registry.collect(),
    onDropped: (signal, count) => registry.inc('runner_telemetry_dropped_total', { signal }, count),
    onError: (message) => {
      // At most one line a minute per signal, naming the host only (the message names the URL)
      const signal = /OpenTelemetry (\w+) export/.exec(message)?.[1] ?? 'export'
      const at = Date.now()
      if ((lastFailure.get(signal) ?? 0) > at - 60_000) return
      lastFailure.set(signal, at)
      const error = message.replace(/^.*failed: /, '').slice(0, 200)
      options.onExportFailed?.(signal, host, error)
    },
    ...(options.fetch ? { fetch: options.fetch } : {}),
  })
  const tracer = new OperatorTracer({ emit: span => exporter.emitSpan(span), registry })
  return {
    config,
    exporter,
    tracer,
    shutdown: () => exporter.shutdown(),
  }
}
