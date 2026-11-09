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
import { SeverityNumber, SpanKind, StatusCode, randomHexId, type OtlpLogRecord, type OtlpSpan } from '../model.ts'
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
})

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
