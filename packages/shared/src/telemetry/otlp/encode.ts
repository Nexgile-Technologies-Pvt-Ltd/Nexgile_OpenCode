/**
 * OTLP encoders: OTLP/HTTP JSON and OTLP/HTTP protobuf bodies for logs, traces and metrics.
 *
 * Follows opentelemetry-proto v1 (collector/{logs,trace,metrics}/v1 Export*ServiceRequest). The
 * protobuf encoding is written by hand so the app needs no protobuf runtime and does not touch
 * the global OpenTelemetry API that Sentry uses.
 */

import {
  AGGREGATION_TEMPORALITY_DELTA,
  type OtlpAttributes,
  type OtlpHistogramPoint,
  type OtlpLogRecord,
  type OtlpMetric,
  type OtlpResource,
  type OtlpScope,
  type OtlpSpan,
  type OtlpValue,
} from './model.ts'

export type OtlpSignal = 'logs' | 'traces' | 'metrics'

interface SignalBody {
  resource: OtlpResource
  scope: OtlpScope
}

export interface LogsBody extends SignalBody { logs: OtlpLogRecord[] }
export interface TracesBody extends SignalBody { spans: OtlpSpan[] }
export interface MetricsBody extends SignalBody { metrics: OtlpMetric[] }

// ============================================================================
// JSON (OTLP/JSON: lowerCamelCase keys, hex trace/span ids, 64-bit integers as strings)
// ============================================================================

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

function jsonAnyValue(value: OtlpValue): Json {
  if (typeof value === 'string') return { stringValue: value }
  if (typeof value === 'boolean') return { boolValue: value }
  if (typeof value === 'bigint') return { intValue: value.toString() }
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) ? { intValue: String(value) } : { doubleValue: Number.isFinite(value) ? value : String(value) }
  }
  if (Array.isArray(value)) return { arrayValue: { values: value.map(jsonAnyValue) } }
  return { kvlistValue: { values: jsonAttributes(value) } }
}

function jsonAttributes(attributes: OtlpAttributes): Json[] {
  const out: Json[] = []
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined || value === null) continue
    out.push({ key, value: jsonAnyValue(value) })
  }
  return out
}

function jsonResourceScope(body: SignalBody): { resource: Json; scope: Json } {
  return {
    resource: { attributes: jsonAttributes(body.resource.attributes) },
    scope: { name: body.scope.name, ...(body.scope.version ? { version: body.scope.version } : {}) },
  }
}

export function encodeLogsJson(body: LogsBody): string {
  const { resource, scope } = jsonResourceScope(body)
  return JSON.stringify({
    resourceLogs: [{
      resource,
      scopeLogs: [{
        scope,
        logRecords: body.logs.map((log) => ({
          timeUnixNano: log.timeUnixNano.toString(),
          observedTimeUnixNano: (log.observedTimeUnixNano ?? log.timeUnixNano).toString(),
          severityNumber: log.severityNumber,
          severityText: log.severityText,
          eventName: log.eventName,
          ...(log.body !== undefined ? { body: jsonAnyValue(log.body) } : {}),
          attributes: jsonAttributes({ 'event.name': log.eventName, ...log.attributes }),
          ...(log.traceId ? { traceId: log.traceId } : {}),
          ...(log.spanId ? { spanId: log.spanId } : {}),
        })),
      }],
    }],
  })
}

export function encodeTracesJson(body: TracesBody): string {
  const { resource, scope } = jsonResourceScope(body)
  return JSON.stringify({
    resourceSpans: [{
      resource,
      scopeSpans: [{
        scope,
        spans: body.spans.map((span) => ({
          traceId: span.traceId,
          spanId: span.spanId,
          ...(span.parentSpanId ? { parentSpanId: span.parentSpanId } : {}),
          name: span.name,
          kind: span.kind,
          startTimeUnixNano: span.startTimeUnixNano.toString(),
          endTimeUnixNano: span.endTimeUnixNano.toString(),
          attributes: jsonAttributes(span.attributes),
          ...(span.status ? { status: { code: span.status.code, ...(span.status.message ? { message: span.status.message } : {}) } } : {}),
        })),
      }],
    }],
  })
}

/** A double as OTLP/JSON writes it: NaN and infinities as strings (proto3 JSON). */
function jsonDouble(value: number): Json {
  return Number.isFinite(value) ? value : String(value)
}

function jsonHistogramPoint(point: OtlpHistogramPoint): Json {
  return {
    attributes: jsonAttributes(point.attributes),
    startTimeUnixNano: point.startTimeUnixNano.toString(),
    timeUnixNano: point.timeUnixNano.toString(),
    count: String(point.count),
    sum: jsonDouble(point.sum),
    bucketCounts: point.bucketCounts.map(String),
    explicitBounds: point.explicitBounds.map(jsonDouble),
    ...(point.min !== undefined ? { min: jsonDouble(point.min) } : {}),
    ...(point.max !== undefined ? { max: jsonDouble(point.max) } : {}),
  }
}

function jsonMetricData(metric: OtlpMetric): Record<string, Json> {
  if (metric.kind === 'gauge') {
    return {
      gauge: {
        dataPoints: metric.points.map((point) => ({
          attributes: jsonAttributes(point.attributes),
          ...(point.startTimeUnixNano !== undefined ? { startTimeUnixNano: point.startTimeUnixNano.toString() } : {}),
          timeUnixNano: point.timeUnixNano.toString(),
          asDouble: jsonDouble(point.value),
        })),
      },
    }
  }
  if (metric.kind === 'histogram') {
    return { histogram: { aggregationTemporality: metric.temporality, dataPoints: metric.points.map(jsonHistogramPoint) } }
  }
  return {
    sum: {
      aggregationTemporality: metric.temporality ?? AGGREGATION_TEMPORALITY_DELTA,
      isMonotonic: metric.monotonic ?? true,
      dataPoints: metric.points.map((point) => ({
        attributes: jsonAttributes(point.attributes),
        startTimeUnixNano: point.startTimeUnixNano.toString(),
        timeUnixNano: point.timeUnixNano.toString(),
        asDouble: jsonDouble(point.value),
      })),
    },
  }
}

export function encodeMetricsJson(body: MetricsBody): string {
  const { resource, scope } = jsonResourceScope(body)
  return JSON.stringify({
    resourceMetrics: [{
      resource,
      scopeMetrics: [{
        scope,
        metrics: body.metrics.map((metric) => ({
          name: metric.name,
          description: metric.description,
          unit: metric.unit,
          ...jsonMetricData(metric),
        })),
      }],
    }],
  })
}

// ============================================================================
// Protobuf
// ============================================================================

const WIRE_VARINT = 0
const WIRE_FIXED64 = 1
const WIRE_LEN = 2

const textEncoder = new TextEncoder()

/** A minimal protobuf writer: fields are appended in order; nested messages are encoded first. */
class ProtoWriter {
  private chunks: number[] = []

  private pushVarint(value: bigint): void {
    let v = BigInt.asUintN(64, value)
    while (v >= 0x80n) {
      this.chunks.push(Number((v & 0x7fn) | 0x80n))
      v >>= 7n
    }
    this.chunks.push(Number(v))
  }

  private tag(field: number, wire: number): void {
    this.pushVarint(BigInt((field << 3) | wire))
  }

  varint(field: number, value: number | bigint): this {
    this.tag(field, WIRE_VARINT)
    this.pushVarint(BigInt(value))
    return this
  }

  bool(field: number, value: boolean): this {
    return this.varint(field, value ? 1 : 0)
  }

  fixed64(field: number, value: bigint): this {
    this.tag(field, WIRE_FIXED64)
    let v = BigInt.asUintN(64, value)
    for (let i = 0; i < 8; i++) {
      this.chunks.push(Number(v & 0xffn))
      v >>= 8n
    }
    return this
  }

  double(field: number, value: number): this {
    this.tag(field, WIRE_FIXED64)
    const buf = new DataView(new ArrayBuffer(8))
    buf.setFloat64(0, value, true)
    for (let i = 0; i < 8; i++) this.chunks.push(buf.getUint8(i))
    return this
  }

  /** A packed repeated fixed64 field (proto3 packs repeated scalars). */
  packedFixed64(field: number, values: readonly number[]): this {
    const inner = new ProtoWriter()
    for (const value of values) inner.rawFixed64(BigInt(Math.max(0, Math.round(value))))
    return this.bytes(field, inner.finish())
  }

  /** A packed repeated double field. */
  packedDouble(field: number, values: readonly number[]): this {
    const inner = new ProtoWriter()
    for (const value of values) inner.rawDouble(value)
    return this.bytes(field, inner.finish())
  }

  private rawFixed64(value: bigint): void {
    let v = BigInt.asUintN(64, value)
    for (let i = 0; i < 8; i++) {
      this.chunks.push(Number(v & 0xffn))
      v >>= 8n
    }
  }

  private rawDouble(value: number): void {
    const buf = new DataView(new ArrayBuffer(8))
    buf.setFloat64(0, value, true)
    for (let i = 0; i < 8; i++) this.chunks.push(buf.getUint8(i))
  }

  bytes(field: number, value: Uint8Array): this {
    this.tag(field, WIRE_LEN)
    this.pushVarint(BigInt(value.length))
    for (const b of value) this.chunks.push(b)
    return this
  }

  string(field: number, value: string): this {
    return this.bytes(field, textEncoder.encode(value))
  }

  message(field: number, build: (w: ProtoWriter) => void): this {
    const inner = new ProtoWriter()
    build(inner)
    return this.bytes(field, inner.finish())
  }

  finish(): Uint8Array {
    return Uint8Array.from(this.chunks)
  }
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out
}

/** AnyValue: string_value 1, bool_value 2, int_value 3, double_value 4, array_value 5, kvlist_value 6 */
function writeAnyValue(w: ProtoWriter, value: OtlpValue): void {
  if (typeof value === 'string') w.string(1, value)
  else if (typeof value === 'boolean') w.bool(2, value)
  else if (typeof value === 'bigint') w.varint(3, value)
  else if (typeof value === 'number') {
    if (Number.isSafeInteger(value)) w.varint(3, BigInt(value))
    else w.double(4, value)
  } else if (Array.isArray(value)) {
    w.message(5, (arr) => { for (const v of value) arr.message(1, (av) => writeAnyValue(av, v)) })
  } else {
    w.message(6, (kv) => writeAttributes(kv, 1, value))
  }
}

/** Repeated KeyValue { key 1, value 2 } at `field`. */
function writeAttributes(w: ProtoWriter, field: number, attributes: OtlpAttributes): void {
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined || value === null) continue
    w.message(field, (kv) => {
      kv.string(1, key)
      kv.message(2, (av) => writeAnyValue(av, value))
    })
  }
}

function writeResource(w: ProtoWriter, resource: OtlpResource): void {
  w.message(1, (r) => writeAttributes(r, 1, resource.attributes))
}

function writeScope(w: ProtoWriter, scope: OtlpScope): void {
  w.message(1, (s) => {
    s.string(1, scope.name)
    if (scope.version) s.string(2, scope.version)
  })
}

export function encodeLogsProtobuf(body: LogsBody): Uint8Array {
  return new ProtoWriter().message(1, (rl) => {
    writeResource(rl, body.resource)
    rl.message(2, (sl) => {
      writeScope(sl, body.scope)
      for (const log of body.logs) {
        sl.message(2, (lr) => {
          lr.fixed64(1, log.timeUnixNano)
          lr.varint(2, log.severityNumber)
          lr.string(3, log.severityText)
          if (log.body !== undefined) lr.message(5, (av) => writeAnyValue(av, log.body!))
          writeAttributes(lr, 6, { 'event.name': log.eventName, ...log.attributes })
          if (log.traceId) lr.bytes(9, hexToBytes(log.traceId))
          if (log.spanId) lr.bytes(10, hexToBytes(log.spanId))
          lr.fixed64(11, log.observedTimeUnixNano ?? log.timeUnixNano)
          lr.string(12, log.eventName)
        })
      }
    })
  }).finish()
}

export function encodeTracesProtobuf(body: TracesBody): Uint8Array {
  return new ProtoWriter().message(1, (rs) => {
    writeResource(rs, body.resource)
    rs.message(2, (ss) => {
      writeScope(ss, body.scope)
      for (const span of body.spans) {
        ss.message(2, (sp) => {
          sp.bytes(1, hexToBytes(span.traceId))
          sp.bytes(2, hexToBytes(span.spanId))
          if (span.parentSpanId) sp.bytes(4, hexToBytes(span.parentSpanId))
          sp.string(5, span.name)
          sp.varint(6, span.kind)
          sp.fixed64(7, span.startTimeUnixNano)
          sp.fixed64(8, span.endTimeUnixNano)
          writeAttributes(sp, 9, span.attributes)
          if (span.status) {
            const status = span.status
            sp.message(15, (st) => {
              if (status.message) st.string(2, status.message)
              st.varint(3, status.code)
            })
          }
        })
      }
    })
  }).finish()
}

/** NumberDataPoint: start 2, time 3, as_double 4, attributes 7. */
function writeNumberPoint(w: ProtoWriter, point: { attributes: OtlpAttributes; startTimeUnixNano?: bigint; timeUnixNano: bigint; value: number }): void {
  if (point.startTimeUnixNano !== undefined) w.fixed64(2, point.startTimeUnixNano)
  w.fixed64(3, point.timeUnixNano)
  w.double(4, point.value)
  writeAttributes(w, 7, point.attributes)
}

/** HistogramDataPoint: start 2, time 3, count 4, sum 5, bucket_counts 6, explicit_bounds 7, attributes 9, min 11, max 12. */
function writeHistogramPoint(w: ProtoWriter, point: OtlpHistogramPoint): void {
  w.fixed64(2, point.startTimeUnixNano)
  w.fixed64(3, point.timeUnixNano)
  w.fixed64(4, BigInt(Math.max(0, Math.round(point.count))))
  w.double(5, point.sum)
  w.packedFixed64(6, point.bucketCounts)
  if (point.explicitBounds.length > 0) w.packedDouble(7, point.explicitBounds)
  writeAttributes(w, 9, point.attributes)
  if (point.min !== undefined) w.double(11, point.min)
  if (point.max !== undefined) w.double(12, point.max)
}

/** Metric: name 1, description 2, unit 3, gauge 5, sum 7, histogram 9. */
function writeMetric(m: ProtoWriter, metric: OtlpMetric): void {
  m.string(1, metric.name)
  m.string(2, metric.description)
  m.string(3, metric.unit)
  if (metric.kind === 'gauge') {
    m.message(5, (gauge) => {
      for (const point of metric.points) gauge.message(1, (dp) => writeNumberPoint(dp, point))
    })
  } else if (metric.kind === 'histogram') {
    m.message(9, (histogram) => {
      for (const point of metric.points) histogram.message(1, (dp) => writeHistogramPoint(dp, point))
      histogram.varint(2, metric.temporality)
    })
  } else {
    m.message(7, (sum) => {
      for (const point of metric.points) sum.message(1, (dp) => writeNumberPoint(dp, point))
      sum.varint(2, metric.temporality ?? AGGREGATION_TEMPORALITY_DELTA)
      sum.bool(3, metric.monotonic ?? true)
    })
  }
}

export function encodeMetricsProtobuf(body: MetricsBody): Uint8Array {
  return new ProtoWriter().message(1, (rm) => {
    writeResource(rm, body.resource)
    rm.message(2, (sm) => {
      writeScope(sm, body.scope)
      for (const metric of body.metrics) sm.message(2, (m) => writeMetric(m, metric))
    })
  }).finish()
}
