/**
 * The data the OTLP exporter sends: log records (events), spans and metrics (sums, gauges and
 * explicit-bucket histograms), in a small dependency-free model that both encoders (OTLP/JSON and
 * OTLP/protobuf) read. Gauges and histograms were added for the cloud runner's operator metrics
 * (RUN-12), so no OpenTelemetry SDK is needed (ADR 0010).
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

/** OTLP AggregationTemporality.DELTA */
export const AGGREGATION_TEMPORALITY_DELTA = 1
/** OTLP AggregationTemporality.CUMULATIVE */
export const AGGREGATION_TEMPORALITY_CUMULATIVE = 2

export type AggregationTemporality = typeof AGGREGATION_TEMPORALITY_DELTA | typeof AGGREGATION_TEMPORALITY_CUMULATIVE

/** A sum data point: the change since the last export (DELTA) or the total since `startTimeUnixNano` (CUMULATIVE). */
export interface OtlpSumPoint {
  attributes: OtlpAttributes
  startTimeUnixNano: bigint
  timeUnixNano: bigint
  value: number
}

export interface OtlpSumMetric {
  kind?: 'sum'
  name: string
  description: string
  unit: string
  points: OtlpSumPoint[]
  /** DELTA unless set. */
  temporality?: AggregationTemporality
  /** true unless set (a counter). */
  monotonic?: boolean
}

/** A gauge data point: the value at `timeUnixNano`. */
export interface OtlpGaugePoint {
  attributes: OtlpAttributes
  timeUnixNano: bigint
  startTimeUnixNano?: bigint
  value: number
}

export interface OtlpGaugeMetric {
  kind: 'gauge'
  name: string
  description: string
  unit: string
  points: OtlpGaugePoint[]
}

/**
 * An explicit-bucket histogram data point. `bucketCounts` has one more entry than `explicitBounds`:
 * bucket i counts values in (bounds[i-1], bounds[i]], the last one values above the last bound.
 */
export interface OtlpHistogramPoint {
  attributes: OtlpAttributes
  startTimeUnixNano: bigint
  timeUnixNano: bigint
  count: number
  sum: number
  bucketCounts: number[]
  explicitBounds: number[]
  min?: number
  max?: number
}

export interface OtlpHistogramMetric {
  kind: 'histogram'
  name: string
  description: string
  unit: string
  temporality: AggregationTemporality
  points: OtlpHistogramPoint[]
}

export type OtlpMetric = OtlpSumMetric | OtlpGaugeMetric | OtlpHistogramMetric

export interface OtlpBatch {
  resource: OtlpResource
  scope: OtlpScope
  logs: OtlpLogRecord[]
  spans: OtlpSpan[]
  metrics: OtlpMetric[]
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
