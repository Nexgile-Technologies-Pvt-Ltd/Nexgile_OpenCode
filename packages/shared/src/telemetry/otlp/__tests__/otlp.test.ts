import { describe, expect, it } from 'bun:test'
import {
  encodeLogsJson,
  encodeLogsProtobuf,
  encodeMetricsJson,
  encodeMetricsProtobuf,
  encodeTracesJson,
  encodeTracesProtobuf,
} from '../encode.ts'
import { normalizeOpenTelemetrySettings, parseKeyValueList, resolveOtelConfig, signalEndpoints, validateOtlpEndpoint, type ResolvedOtelConfig } from '../config.ts'
import { OtlpExporter } from '../exporter.ts'
import { AGGREGATION_TEMPORALITY_CUMULATIVE, SeverityNumber, SpanKind, StatusCode, randomHexId, type OtlpLogRecord, type OtlpMetric, type OtlpSpan } from '../model.ts'
import { attrs, b64ToHex, decodeOtlp } from './otlp-proto.ts'

const resource = { attributes: { 'service.name': 'nexgile-code', 'service.version': '1.2.3' } }
const scope = { name: 'nexgile.agent', version: '1.2.3' }
const T0 = 1_762_700_000_000n * 1_000_000n

const log: OtlpLogRecord = {
  timeUnixNano: T0,
  severityNumber: SeverityNumber.INFO,
  severityText: 'INFO',
  eventName: 'nexgile.tool_result',
  body: 'nexgile.tool_result',
  attributes: { tool_name: 'Bash', success: true, duration_ms: 42, cost: 0.25, big: 2n ** 40n, skipped: undefined, nested: { a: 'b' }, list: ['x', 1] },
  traceId: '0123456789abcdef0123456789abcdef',
  spanId: '0123456789abcdef',
}

const span: OtlpSpan = {
  traceId: '0123456789abcdef0123456789abcdef',
  spanId: 'fedcba9876543210',
  parentSpanId: '0123456789abcdef',
  name: 'nexgile.tool_call',
  kind: SpanKind.INTERNAL,
  startTimeUnixNano: T0,
  endTimeUnixNano: T0 + 5_000_000n,
  attributes: { 'tool.name': 'Read' },
  status: { code: StatusCode.ERROR, message: 'boom' },
}

describe('OTLP protobuf encoding', () => {
  it('encodes logs that decode with the opentelemetry-proto schema', () => {
    const decoded = decodeOtlp('logs', encodeLogsProtobuf({ resource, scope, logs: [log] }))
    const rl = decoded.resourceLogs[0]
    expect(attrs(rl.resource.attributes)).toEqual({ 'service.name': 'nexgile-code', 'service.version': '1.2.3' })
    expect(rl.scopeLogs[0].scope).toEqual({ name: 'nexgile.agent', version: '1.2.3' })
    const record = rl.scopeLogs[0].logRecords[0]
    expect(record.timeUnixNano).toBe(T0.toString())
    expect(record.observedTimeUnixNano).toBe(T0.toString())
    expect(record.severityNumber).toBe(9)
    expect(record.severityText).toBe('INFO')
    expect(record.eventName).toBe('nexgile.tool_result')
    expect(record.body.stringValue).toBe('nexgile.tool_result')
    expect(b64ToHex(record.traceId)).toBe(log.traceId!)
    expect(b64ToHex(record.spanId)).toBe(log.spanId!)
    const a = attrs(record.attributes)
    expect(a['event.name']).toBe('nexgile.tool_result')
    expect(a.tool_name).toBe('Bash')
    expect(a.success).toBe(true)
    expect(a.duration_ms).toBe(42)
    expect(a.cost).toBe(0.25)
    expect(a.big).toBe(2 ** 40)
    expect('skipped' in a).toBe(false)
    const nested = record.attributes.find((kv: any) => kv.key === 'nested').value.kvlistValue.values[0]
    expect(nested.key).toBe('a')
    expect(nested.value.stringValue).toBe('b')
    const list = record.attributes.find((kv: any) => kv.key === 'list').value.arrayValue.values
    expect(list[0].stringValue).toBe('x')
    expect(Number(list[1].intValue)).toBe(1)
  })

  it('encodes negative integers as two\'s complement int64', () => {
    const decoded = decodeOtlp('logs', encodeLogsProtobuf({ resource, scope, logs: [{ ...log, attributes: { n: -5 } }] }))
    expect(attrs(decoded.resourceLogs[0].scopeLogs[0].logRecords[0].attributes).n).toBe(-5)
  })

  it('encodes spans with parent, kind, times and status', () => {
    const decoded = decodeOtlp('traces', encodeTracesProtobuf({ resource, scope, spans: [span] }))
    const s = decoded.resourceSpans[0].scopeSpans[0].spans[0]
    expect(b64ToHex(s.traceId)).toBe(span.traceId)
    expect(b64ToHex(s.spanId)).toBe(span.spanId)
    expect(b64ToHex(s.parentSpanId)).toBe(span.parentSpanId!)
    expect(s.name).toBe('nexgile.tool_call')
    expect(s.kind).toBe(SpanKind.INTERNAL)
    expect(s.startTimeUnixNano).toBe(T0.toString())
    expect(s.endTimeUnixNano).toBe((T0 + 5_000_000n).toString())
    expect(s.status).toEqual({ message: 'boom', code: StatusCode.ERROR })
    expect(attrs(s.attributes)['tool.name']).toBe('Read')
  })

  it('encodes delta monotonic sums', () => {
    const decoded = decodeOtlp('metrics', encodeMetricsProtobuf({
      resource,
      scope,
      metrics: [{ name: 'nexgile.token.usage', description: 'Tokens used', unit: '{token}', points: [{ attributes: { type: 'input' }, startTimeUnixNano: T0, timeUnixNano: T0 + 1n, value: 1234 }] }],
    }))
    const m = decoded.resourceMetrics[0].scopeMetrics[0].metrics[0]
    expect(m.name).toBe('nexgile.token.usage')
    expect(m.unit).toBe('{token}')
    expect(m.sum.aggregationTemporality).toBe(1)
    expect(m.sum.isMonotonic).toBe(true)
    expect(m.sum.dataPoints[0].asDouble).toBe(1234)
    expect(attrs(m.sum.dataPoints[0].attributes)).toEqual({ type: 'input' })
  })

  it('encodes cumulative sums, up-down sums, gauges and explicit-bucket histograms (RUN-12)', () => {
    const decoded = decodeOtlp('metrics', encodeMetricsProtobuf({ resource, scope, metrics: RUNNER_METRICS }))
    const [sum, upDown, gauge, histogram] = decoded.resourceMetrics[0].scopeMetrics[0].metrics
    expect(sum.sum).toMatchObject({ aggregationTemporality: 2, isMonotonic: true })
    expect(sum.sum.dataPoints[0].asDouble).toBe(12)
    expect(upDown.sum.isMonotonic).toBe(false)
    expect(gauge.name).toBe('runner_ws_clients')
    expect(gauge.gauge.dataPoints.map((p: any) => [attrs(p.attributes).state, p.asDouble, p.timeUnixNano])).toEqual([['open', 3, String(T0 + 9n)], ['closing', 0.5, String(T0 + 9n)]])
    expect(gauge.gauge.dataPoints[0].startTimeUnixNano).toBeUndefined()
    expect(histogram.histogram.aggregationTemporality).toBe(2)
    const point = histogram.histogram.dataPoints[0]
    expect(attrs(point.attributes)).toEqual({ channel_group: 'sessions' })
    expect(point).toMatchObject({ count: '6', sum: 7.25, bucketCounts: ['1', '2', '0', '3'], explicitBounds: [0.005, 0.1, 1], min: 0.001, max: 4 })
    expect(point.startTimeUnixNano).toBe(String(T0))
    // A histogram with no bounds (one bucket) writes no explicit_bounds and still decodes
    const empty = decodeOtlp('metrics', encodeMetricsProtobuf({ resource, scope, metrics: [{ ...RUNNER_METRICS[3] as any, points: [{ ...(RUNNER_METRICS[3] as any).points[0], explicitBounds: [], bucketCounts: [6], min: undefined, max: undefined }] }] }))
    const one = empty.resourceMetrics[0].scopeMetrics[0].metrics[0].histogram.dataPoints[0]
    expect(one.bucketCounts).toEqual(['6'])
    expect(one.explicitBounds).toBeUndefined()
    expect(one.min).toBeUndefined()
  })
})

const RUNNER_METRICS: OtlpMetric[] = [
  { kind: 'sum', name: 'runner_rpc_requests_total', description: 'RPC requests', unit: '{request}', temporality: AGGREGATION_TEMPORALITY_CUMULATIVE, points: [{ attributes: { channel_group: 'sessions', code: 'ok' }, startTimeUnixNano: T0, timeUnixNano: T0 + 9n, value: 12 }] },
  { kind: 'sum', name: 'runner_level', description: 'Up and down', unit: '1', temporality: AGGREGATION_TEMPORALITY_CUMULATIVE, monotonic: false, points: [{ attributes: {}, startTimeUnixNano: T0, timeUnixNano: T0 + 9n, value: -2 }] },
  { kind: 'gauge', name: 'runner_ws_clients', description: 'Open connections', unit: '{connection}', points: [{ attributes: { state: 'open' }, timeUnixNano: T0 + 9n, value: 3 }, { attributes: { state: 'closing' }, timeUnixNano: T0 + 9n, value: 0.5 }] },
  { kind: 'histogram', name: 'runner_rpc_duration_seconds', description: 'RPC duration', unit: 's', temporality: AGGREGATION_TEMPORALITY_CUMULATIVE, points: [{ attributes: { channel_group: 'sessions' }, startTimeUnixNano: T0, timeUnixNano: T0 + 9n, count: 6, sum: 7.25, bucketCounts: [1, 2, 0, 3], explicitBounds: [0.005, 0.1, 1], min: 0.001, max: 4 }] },
]

describe('OTLP JSON encoding', () => {
  it('uses hex ids, string 64-bit integers and typed AnyValues', () => {
    const body = JSON.parse(encodeLogsJson({ resource, scope, logs: [log] }))
    const record = body.resourceLogs[0].scopeLogs[0].logRecords[0]
    expect(record.traceId).toBe(log.traceId)
    expect(record.spanId).toBe(log.spanId)
    expect(record.timeUnixNano).toBe(T0.toString())
    expect(record.eventName).toBe('nexgile.tool_result')
    const byKey = Object.fromEntries(record.attributes.map((kv: any) => [kv.key, kv.value]))
    expect(byKey.tool_name).toEqual({ stringValue: 'Bash' })
    expect(byKey.success).toEqual({ boolValue: true })
    expect(byKey.duration_ms).toEqual({ intValue: '42' })
    expect(byKey.cost).toEqual({ doubleValue: 0.25 })
    expect(byKey.skipped).toBeUndefined()
  })

  it('encodes spans and metrics', () => {
    const traces = JSON.parse(encodeTracesJson({ resource, scope, spans: [span] }))
    const s = traces.resourceSpans[0].scopeSpans[0].spans[0]
    expect(s.parentSpanId).toBe(span.parentSpanId)
    expect(s.status).toEqual({ code: 2, message: 'boom' })
    const metrics = JSON.parse(encodeMetricsJson({ resource, scope, metrics: [{ name: 'x', description: 'd', unit: '1', points: [{ attributes: {}, startTimeUnixNano: T0, timeUnixNano: T0, value: 3 }] }] }))
    expect(metrics.resourceMetrics[0].scopeMetrics[0].metrics[0].sum).toMatchObject({ aggregationTemporality: 1, isMonotonic: true, dataPoints: [{ asDouble: 3 }] })
  })

  it('encodes gauges and histograms with 64-bit counts as strings and non-finite doubles as strings', () => {
    const body = JSON.parse(encodeMetricsJson({ resource, scope, metrics: RUNNER_METRICS }))
    const [sum, upDown, gauge, histogram] = body.resourceMetrics[0].scopeMetrics[0].metrics
    expect(sum.sum).toMatchObject({ aggregationTemporality: 2, isMonotonic: true })
    expect(upDown.sum.isMonotonic).toBe(false)
    expect(gauge.gauge.dataPoints[0]).toEqual({ attributes: [{ key: 'state', value: { stringValue: 'open' } }], timeUnixNano: String(T0 + 9n), asDouble: 3 })
    expect(histogram.histogram).toEqual({
      aggregationTemporality: 2,
      dataPoints: [{
        attributes: [{ key: 'channel_group', value: { stringValue: 'sessions' } }],
        startTimeUnixNano: String(T0),
        timeUnixNano: String(T0 + 9n),
        count: '6',
        sum: 7.25,
        bucketCounts: ['1', '2', '0', '3'],
        explicitBounds: [0.005, 0.1, 1],
        min: 0.001,
        max: 4,
      }],
    })
    const odd = JSON.parse(encodeMetricsJson({ resource, scope, metrics: [{ kind: 'gauge', name: 'g', description: '', unit: '1', points: [{ attributes: {}, timeUnixNano: T0, value: Number.NaN }] }] }))
    expect(odd.resourceMetrics[0].scopeMetrics[0].metrics[0].gauge.dataPoints[0].asDouble).toBe('NaN')
  })
})

describe('OpenTelemetry config', () => {
  it('parses OTEL header lists with URL-encoded values', () => {
    expect(parseKeyValueList('Authorization=Bearer%20abc, x-team = eng ,broken')).toEqual({ Authorization: 'Bearer abc', 'x-team': 'eng' })
  })

  it('validates endpoints', () => {
    expect(validateOtlpEndpoint('http://localhost:4318')).toBeUndefined()
    expect(validateOtlpEndpoint('')).toBe('missing')
    expect(validateOtlpEndpoint('ftp://x')).toBe('protocol')
    expect(validateOtlpEndpoint('not a url')).toBe('format')
    expect(signalEndpoints('http://c:4318/')).toEqual({ logs: 'http://c:4318/v1/logs', traces: 'http://c:4318/v1/traces', metrics: 'http://c:4318/v1/metrics' })
  })

  it('is off by default and content capture is off by default', () => {
    const none = resolveOtelConfig(undefined, {})
    expect(none.enabled).toBe(false)
    expect(none.includeContent).toBe(false)
    const saved = resolveOtelConfig({ enabled: true, endpoint: 'http://localhost:4318' }, {})
    expect(saved.enabled).toBe(true)
    expect(saved.source).toBe('settings')
    expect(saved.protocol).toBe('http/protobuf')
    expect(saved.includeContent).toBe(false)
    expect(saved.endpoints?.logs).toBe('http://localhost:4318/v1/logs')
  })

  it('stays off when enabled without a valid endpoint', () => {
    expect(resolveOtelConfig({ enabled: true }, {}).enabled).toBe(false)
    expect(resolveOtelConfig({ enabled: true, endpoint: 'nope' }, {}).enabled).toBe(false)
  })

  it('lets the environment override saved settings', () => {
    const env = {
      NEXGILE_OTEL_ENABLED: '1',
      OTEL_EXPORTER_OTLP_ENDPOINT: 'https://otel.corp:4318',
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'https://traces.corp/v1/traces',
      OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json',
      OTEL_EXPORTER_OTLP_HEADERS: 'api-key=secret',
      OTEL_RESOURCE_ATTRIBUTES: 'department=eng',
      OTEL_SERVICE_NAME: 'nexgile-corp',
      NEXGILE_OTEL_LOG_CONTENT: 'true',
    }
    const resolved = resolveOtelConfig({ enabled: false }, env)
    expect(resolved).toMatchObject({
      enabled: true,
      source: 'environment',
      protocol: 'http/json',
      headers: { 'api-key': 'secret' },
      includeContent: true,
      serviceName: 'nexgile-corp',
      resourceAttributes: { department: 'eng' },
    })
    expect(resolved.endpoints).toEqual({ logs: 'https://otel.corp:4318/v1/logs', traces: 'https://traces.corp/v1/traces', metrics: 'https://otel.corp:4318/v1/metrics' })
    // An administrator can also force it off
    expect(resolveOtelConfig({ enabled: true, endpoint: 'http://x' }, { NEXGILE_OTEL_ENABLED: '0' }).enabled).toBe(false)
  })

  it('normalizes saved settings', () => {
    expect(normalizeOpenTelemetrySettings({ enabled: true, endpoint: '  http://x  ', headers: { ' a ': ' b ', '': 'c' }, protocol: 'json' as never })).toEqual({
      enabled: true,
      endpoint: 'http://x',
      protocol: 'http/json',
      headers: { a: 'b' },
      includeContent: false,
      resourceAttributes: undefined,
    })
  })
})

function config(overrides: Partial<ResolvedOtelConfig> = {}): ResolvedOtelConfig {
  return {
    enabled: true,
    source: 'settings',
    endpoints: signalEndpoints('http://collector:4318'),
    protocol: 'http/protobuf',
    headers: { authorization: 'Bearer t' },
    includeContent: false,
    serviceName: 'nexgile-code',
    resourceAttributes: {},
    exportIntervalMs: 5000,
    ...overrides,
  }
}

interface Request { url: string; headers: Record<string, string>; body: string | Uint8Array }

function fakeFetch(statuses: number[] = []) {
  const requests: Request[] = []
  const fn = async (url: string, init: { headers: Record<string, string>; body: string | Uint8Array }) => {
    requests.push({ url, headers: init.headers, body: init.body })
    const status = statuses.shift() ?? 200
    return { ok: status >= 200 && status < 300, status, text: async () => (status === 200 ? '{}' : 'nope') }
  }
  return { requests, fn }
}

describe('OtlpExporter', () => {
  it('batches logs, spans and metrics into one request per signal with headers and content type', async () => {
    const { requests, fn } = fakeFetch()
    const exporter = new OtlpExporter(config(), resource, scope, { fetch: fn, manualFlush: true, now: () => 1_000 })
    exporter.emitLog(log)
    exporter.emitLog({ ...log, eventName: 'nexgile.user_prompt' })
    exporter.emitSpan(span)
    exporter.addToSum('nexgile.token.usage', 'Tokens', '{token}', { type: 'input' }, 10)
    exporter.addToSum('nexgile.token.usage', 'Tokens', '{token}', { type: 'input' }, 5)
    exporter.addToSum('nexgile.token.usage', 'Tokens', '{token}', { type: 'output' }, 7)
    const results = await exporter.flush()
    expect(results.every(r => r.ok)).toBe(true)
    expect(requests.map(r => r.url).sort()).toEqual(['http://collector:4318/v1/logs', 'http://collector:4318/v1/metrics', 'http://collector:4318/v1/traces'])
    for (const r of requests) {
      expect(r.headers['Content-Type']).toBe('application/x-protobuf')
      expect(r.headers.authorization).toBe('Bearer t')
    }
    const logs = decodeOtlp('logs', requests.find(r => r.url.endsWith('/v1/logs'))!.body as Uint8Array)
    expect(logs.resourceLogs[0].scopeLogs[0].logRecords).toHaveLength(2)
    const metrics = decodeOtlp('metrics', requests.find(r => r.url.endsWith('/v1/metrics'))!.body as Uint8Array)
    const points = metrics.resourceMetrics[0].scopeMetrics[0].metrics[0].sum.dataPoints
    expect(points.map((p: any) => [attrs(p.attributes).type, p.asDouble])).toEqual([['input', 15], ['output', 7]])
    expect(exporter.status.exported).toEqual({ logs: 2, spans: 1, metricPoints: 2 })
    // Nothing left: the next flush sends nothing
    expect(await exporter.flush()).toEqual([])
  })

  it('sends JSON when configured', async () => {
    const { requests, fn } = fakeFetch()
    const exporter = new OtlpExporter(config({ protocol: 'http/json' }), resource, scope, { fetch: fn, manualFlush: true })
    exporter.emitLog(log)
    await exporter.flush()
    expect(requests[0]!.headers['Content-Type']).toBe('application/json')
    expect(JSON.parse(requests[0]!.body as string).resourceLogs[0].scopeLogs[0].logRecords[0].eventName).toBe('nexgile.tool_result')
  })

  it('retries retryable statuses, then succeeds', async () => {
    const { requests, fn } = fakeFetch([503, 429, 200])
    const exporter = new OtlpExporter(config(), resource, scope, { fetch: fn, manualFlush: true, sleep: async () => {} })
    exporter.emitLog(log)
    const [result] = await exporter.flush()
    expect(result!.ok).toBe(true)
    expect(requests).toHaveLength(3)
  })

  it('does not retry a 400 and records the error and the dropped records', async () => {
    const errors: string[] = []
    const { requests, fn } = fakeFetch([400])
    const exporter = new OtlpExporter(config(), resource, scope, { fetch: fn, manualFlush: true, sleep: async () => {}, onError: (m) => errors.push(m), now: () => 7 })
    exporter.emitLog(log)
    const [result] = await exporter.flush()
    expect(result!.ok).toBe(false)
    expect(requests).toHaveLength(1)
    expect(exporter.status.lastError).toContain('HTTP 400')
    expect(exporter.status.lastErrorAt).toBe(7)
    expect(exporter.status.dropped).toBe(1)
    expect(errors[0]).toContain('/v1/logs')
  })

  it('survives a network error', async () => {
    const exporter = new OtlpExporter(config(), resource, scope, {
      fetch: async () => { throw new Error('ECONNREFUSED') },
      manualFlush: true,
      sleep: async () => {},
    })
    exporter.emitSpan(span)
    const [result] = await exporter.flush()
    expect(result!.ok).toBe(false)
    expect(result!.error).toContain('ECONNREFUSED')
  })

  it('bounds the queue', async () => {
    const { requests, fn } = fakeFetch(Array(100).fill(503))
    const exporter = new OtlpExporter(config(), resource, scope, { fetch: fn, manualFlush: true, sleep: async () => {} })
    // Never sending (flush is manual and the queue limit sends early, which fails): records beyond the cap are dropped
    for (let i = 0; i < 5000; i++) exporter.emitSpan({ ...span, spanId: randomHexId(8) })
    await exporter.flush()
    expect(exporter.status.dropped).toBeGreaterThan(0)
    expect(requests.length).toBeGreaterThan(0)
  })

  it('sends what collectMetrics returns next to the delta sums, skipping metrics without points', async () => {
    const { requests, fn } = fakeFetch()
    let calls = 0
    const exporter = new OtlpExporter(config(), resource, scope, {
      fetch: fn,
      manualFlush: true,
      collectMetrics: () => {
        calls++
        return [...RUNNER_METRICS, { kind: 'gauge', name: 'nothing_yet', description: '', unit: '1', points: [] }]
      },
    })
    exporter.addToSum('nexgile.token.usage', 'Tokens', '{token}', { type: 'input' }, 1)
    await exporter.flush()
    expect(calls).toBe(1)
    const metrics = decodeOtlp('metrics', requests[0]!.body as Uint8Array).resourceMetrics[0].scopeMetrics[0].metrics
    expect(metrics.map((m: any) => m.name)).toEqual(['nexgile.token.usage', ...RUNNER_METRICS.map(m => m.name)])
    expect(exporter.status.exported.metricPoints).toBe(1 + 1 + 1 + 2 + 1)
  })

  it('a collectMetrics that throws costs the metrics, not the export', async () => {
    const errors: string[] = []
    const { requests, fn } = fakeFetch()
    const exporter = new OtlpExporter(config(), resource, scope, { fetch: fn, manualFlush: true, onError: m => errors.push(m), collectMetrics: () => { throw new Error('cgroup gone') } })
    exporter.emitSpan(span)
    const results = await exporter.flush()
    expect(results.map(r => r.signal)).toEqual(['traces'])
    expect(requests).toHaveLength(1)
    expect(errors[0]).toContain('cgroup gone')
  })

  it('counts dropped records by signal and reason, with its own queue cap', async () => {
    const dropped: Array<[string, number, string]> = []
    const { fn } = fakeFetch(Array(100).fill(400))
    const exporter = new OtlpExporter(config(), resource, scope, { fetch: fn, manualFlush: true, sleep: async () => {}, maxQueue: 3, onDropped: (s, n, r) => dropped.push([s, n, r]) })
    for (let i = 0; i < 5; i++) exporter.emitSpan({ ...span, spanId: randomHexId(8) })
    expect(dropped).toEqual([['traces', 1, 'queue'], ['traces', 1, 'queue']])
    await exporter.flush()
    expect(dropped.at(-1)).toEqual(['traces', 3, 'export'])
    expect(exporter.status.droppedBySignal).toEqual({ logs: 0, traces: 5, metrics: 0 })
    expect(exporter.status.dropped).toBe(5)
  })

  it('while a send hangs, later flushes share one follow-up send instead of piling up', async () => {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let sends = 0
    const exporter = new OtlpExporter(config(), resource, scope, {
      manualFlush: true,
      fetch: async () => {
        sends++
        if (sends === 1) await gate
        return { ok: true, status: 200, text: async () => '' }
      },
    })
    exporter.emitSpan(span)
    const first = exporter.flush()
    exporter.emitSpan({ ...span, spanId: randomHexId(8) })
    const waiting = Array.from({ length: 50 }, () => exporter.flush())
    expect(new Set(waiting).size).toBe(1)
    release()
    await first
    const [second] = await Promise.all(waiting)
    expect(second).toEqual([{ signal: 'traces', ok: true, status: 200, count: 1 }])
    expect(sends).toBe(2)
  })

  it('stops accepting records after shutdown', async () => {
    const { requests, fn } = fakeFetch()
    const exporter = new OtlpExporter(config(), resource, scope, { fetch: fn, manualFlush: true })
    exporter.emitLog(log)
    await exporter.shutdown()
    expect(requests).toHaveLength(1)
    exporter.emitLog(log)
    expect(await exporter.flush()).toEqual([])
  })
})
