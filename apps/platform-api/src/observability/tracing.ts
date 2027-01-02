/**
 * One span per request, sent with the repository's OTLP/HTTP exporter when NEXGILE_OTEL_ENABLED=1.
 * Span attributes hold the route template and status, never query strings. Trace and span ids are always made, so
 * log lines carry `trace_id` and `span_id` even when export is off. Keep tracing behind this folder: a later choice of
 * stack (decision D10) changes only `observability/`.
 */
import { randomBytes } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { OtlpExporter, msToNanos, resolveOtelConfig, type OtlpAttributes } from '@nexgile/shared/telemetry/otlp'
import { fetchOut, isClosed } from '../modules/installation/gate.ts'

export interface SpanContext {
  traceId: string
  spanId: string
  parentSpanId?: string
}

export interface RequestSpan extends SpanContext {
  end(attributes: OtlpAttributes, statusCode: number): void
}

export interface Tracer {
  readonly enabled: boolean
  startRequestSpan(name: string, traceparent: string | null): RequestSpan
  flush(): Promise<void>
  shutdown(): Promise<void>
}

const TRACEPARENT = /^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/

/** Parse a W3C `traceparent` header; null when it is missing or malformed. */
export function parseTraceparent(header: string | null): { traceId: string; parentSpanId: string } | null {
  if (!header) return null
  const match = TRACEPARENT.exec(header.trim().toLowerCase())
  if (!match) return null
  const [, traceId, parentSpanId] = match as unknown as [string, string, string]
  if (/^0+$/.test(traceId) || /^0+$/.test(parentSpanId)) return null
  return { traceId, parentSpanId }
}

/**
 * OPS-07 step 6: with NEXGILE_ENV=test, every span the tracer ends is also appended to this file, one JSON object per
 * line, whether export is on or not. `bun run test:platform` sets it for the integration suite and keeps the file in
 * `infra/.data/logs/test-platform/`, where `scan-logs.ts --source local` reads it with the logs. Ignored outside test.
 */
export const TRACE_CAPTURE_FILE_VAR = 'NEXGILE_TRACE_CAPTURE_FILE'

function traceCapture(options: TracerOptions): ((span: Record<string, unknown>) => void) | null {
  const file = options.env === 'test' ? (options.otelEnv ?? process.env)[TRACE_CAPTURE_FILE_VAR] : undefined
  if (!file) return null
  return (span) => {
    try {
      appendFileSync(file, `${JSON.stringify(span)}\n`)
    } catch {
      // The scan reads what it can; a capture that cannot be written never fails a request.
    }
  }
}

const SPAN_KIND_SERVER = 2
const STATUS_ERROR = 2

export interface TracerOptions {
  serviceName: string
  version: string
  env: string
  /** Environment to read the OTLP settings from (process.env by default). */
  otelEnv?: Record<string, string | undefined>
  onError?: (message: string) => void
}

export function createTracer(options: TracerOptions): Tracer {
  const otelEnv: Record<string, string | undefined> = { ...(options.otelEnv ?? process.env), OTEL_SERVICE_NAME: options.serviceName }
  const enabledByEnv = ['1', 'true', 'yes', 'on'].includes((otelEnv.NEXGILE_OTEL_ENABLED ?? '').trim().toLowerCase())
  const resolved = resolveOtelConfig(undefined, otelEnv)
  const exporter =
    enabledByEnv && resolved.enabled
      ? new OtlpExporter(
          resolved,
          {
            attributes: {
              'service.name': options.serviceName,
              'service.version': options.version,
              'deployment.environment.name': options.env,
              ...resolved.resourceAttributes,
            },
          },
          { name: 'nexgile-platform-api', version: options.version },
          { onError: options.onError, fetch: fetchOut('telemetry') },
        )
      : null
  const capture = traceCapture(options)

  return {
    enabled: exporter !== null,
    startRequestSpan(name, traceparent) {
      const parent = parseTraceparent(traceparent)
      const traceId = parent?.traceId ?? randomBytes(16).toString('hex')
      const spanId = randomBytes(8).toString('hex')
      const startMs = Date.now()
      let ended = false
      return {
        traceId,
        spanId,
        parentSpanId: parent?.parentSpanId,
        end(attributes, statusCode) {
          if (ended || (!exporter && !capture)) return
          ended = true
          const endMs = Date.now()
          const spanAttributes = { ...attributes, 'http.response.status_code': statusCode }
          capture?.({
            ts: new Date(endMs).toISOString(),
            service: options.serviceName,
            trace_id: traceId,
            span_id: spanId,
            ...(parent?.parentSpanId ? { parent_span_id: parent.parentSpanId } : {}),
            name,
            duration_ms: endMs - startMs,
            attributes: spanAttributes,
          })
          if (!isClosed('telemetry')) exporter?.emitSpan({
            traceId,
            spanId,
            parentSpanId: parent?.parentSpanId,
            name,
            kind: SPAN_KIND_SERVER,
            startTimeUnixNano: msToNanos(startMs),
            endTimeUnixNano: msToNanos(endMs),
            attributes: spanAttributes,
            status: statusCode >= 500 ? { code: STATUS_ERROR } : undefined,
          })
        },
      }
    },
    async flush() {
      await exporter?.flush()
    },
    async shutdown() {
      await exporter?.shutdown()
    },
  }
}
