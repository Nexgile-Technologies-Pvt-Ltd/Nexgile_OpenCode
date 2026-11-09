/**
 * The data the OTLP exporter sends: log records (events), spans and sum metrics, in a small
 * dependency-free model that both encoders (OTLP/JSON and OTLP/protobuf) read.
 *
 * Only the parts of the OpenTelemetry protocol (opentelemetry-proto v1) that agent activity uses
 * are modelled. Times are nanoseconds since the Unix epoch, as bigint.
 */

/** An attribute value: OTLP AnyValue. */
export type OtlpValue =
  | string
  | boolean
  | number
  | bigint
  | OtlpValue[]
  | { [key: string]: OtlpValue }

/** Attributes: undefined and null values are left out when encoding. */
export type OtlpAttributes = Record<string, OtlpValue | undefined | null>

export interface OtlpResource {
  attributes: OtlpAttributes
}

export interface OtlpScope {
  name: string
  version?: string
}

/** OTLP SeverityNumber values used here. */
export const SeverityNumber = {
  DEBUG: 5,
  INFO: 9,
  WARN: 13,
  ERROR: 17,
} as const

export interface OtlpLogRecord {
  timeUnixNano: bigint
  observedTimeUnixNano?: bigint
  severityNumber: number
  severityText: string
  /** OTLP event name (LogRecord.event_name), also sent as the `event.name` attribute. */
  eventName: string
  body?: OtlpValue
  attributes: OtlpAttributes
  /** 16 bytes as 32 hex characters */
  traceId?: string
  /** 8 bytes as 16 hex characters */
  spanId?: string
}

/** OTLP Span.SpanKind values used here. */
export const SpanKind = {
  INTERNAL: 1,
  CLIENT: 3,
} as const

/** OTLP Status.StatusCode */
export const StatusCode = {
  UNSET: 0,
  OK: 1,
  ERROR: 2,
} as const

export interface OtlpSpan {
  traceId: string
  spanId: string
  parentSpanId?: string
  name: string
  kind: number
  startTimeUnixNano: bigint
  endTimeUnixNano: bigint
  attributes: OtlpAttributes
  status?: { code: number; message?: string }
}

/** A monotonic sum data point with DELTA temporality (the change since the last export). */
export interface OtlpSumPoint {
  attributes: OtlpAttributes
  startTimeUnixNano: bigint
  timeUnixNano: bigint
  value: number
}

export interface OtlpSumMetric {
  name: string
  description: string
  unit: string
  points: OtlpSumPoint[]
}

/** OTLP AggregationTemporality.DELTA */
export const AGGREGATION_TEMPORALITY_DELTA = 1

export interface OtlpBatch {
  resource: OtlpResource
  scope: OtlpScope
  logs: OtlpLogRecord[]
  spans: OtlpSpan[]
  metrics: OtlpSumMetric[]
}

/** Nanoseconds since the epoch for a millisecond timestamp. */
export function msToNanos(ms: number): bigint {
  return BigInt(Math.round(ms)) * 1_000_000n
}

/** Random id of `bytes` bytes as lowercase hex (16 for a trace id, 8 for a span id), never all zero. */
export function randomHexId(bytes: 16 | 8): string {
  const buf = new Uint8Array(bytes)
  crypto.getRandomValues(buf)
  if (buf.every(b => b === 0)) buf[0] = 1
  return Array.from(buf, b => b.toString(16).padStart(2, '0')).join('')
}
