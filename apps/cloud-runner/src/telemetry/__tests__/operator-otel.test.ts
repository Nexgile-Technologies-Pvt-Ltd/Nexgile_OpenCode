/**
 * RUN-12 steps 4 and 6: the operator exporter's variables, resource, spans, the per-RPC instrument and the drops, with
 * a fake collector (the exporter's `fetch`).
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { MetricsRegistry } from '../metrics.ts'
import {
  DEFAULT_OPERATOR_INTERVAL_MS,
  endpointHost,
  hashPrincipalId,
  OPERATOR_QUEUE_MAX,
  OperatorTracer,
  operatorResource,
  parentFromTraceparent,
  readOperatorOtelConfig,
  rpcInstrument,
  spanFromLogEvent,
  startOperatorTelemetry,
} from '../operator-otel.ts'
import { clearSecretValues, redactText } from '../redact.ts'
import type { OtlpSpan } from '@nexgile/shared/telemetry/otlp'

afterEach(() => clearSecretValues())

describe('readOperatorOtelConfig', () => {
  it('unset endpoint: no exporter and no problem; the customer variables are never read', () => {
    expect(readOperatorOtelConfig({})).toEqual({ config: null, problems: [] })
    expect(readOperatorOtelConfig({ NEXGILE_OTEL_ENABLED: '1', OTEL_EXPORTER_OTLP_ENDPOINT: 'http://customer:4318', OTEL_EXPORTER_OTLP_HEADERS: 'a=b' })).toEqual({ config: null, problems: [] })
  })

  it('defaults: 15 s, protobuf, no headers', () => {
    expect(readOperatorOtelConfig({ NEXGILE_RUNNER_OTLP_ENDPOINT: 'http://collector.internal:4318' })).toEqual({
      config: { endpoint: 'http://collector.internal:4318', headers: {}, intervalMs: DEFAULT_OPERATOR_INTERVAL_MS, protocol: 'http/protobuf' },
      problems: [],
    })
  })

  it('reads headers (URL-decoded), the interval and the protocol', () => {
    const { config } = readOperatorOtelConfig({
      NEXGILE_RUNNER_OTLP_ENDPOINT: 'https://collector.internal',
      NEXGILE_RUNNER_OTLP_HEADERS: 'authorization=Bearer%20abc123,x-scope=runners',
      NEXGILE_RUNNER_OTLP_INTERVAL_MS: '5000',
      NEXGILE_RUNNER_OTLP_PROTOCOL: 'http/json',
    })
    expect(config).toEqual({ endpoint: 'https://collector.internal', headers: { authorization: 'Bearer abc123', 'x-scope': 'runners' }, intervalMs: 5000, protocol: 'http/json' })
  })

  it('names the variable of each problem and never echoes a header value', () => {
    const problems = (env: Record<string, string>) => readOperatorOtelConfig(env).problems
    expect(problems({ NEXGILE_RUNNER_OTLP_ENDPOINT: 'ftp://x' })[0]).toContain('NEXGILE_RUNNER_OTLP_ENDPOINT')
    expect(problems({ NEXGILE_RUNNER_OTLP_ENDPOINT: 'not a url' })[0]).toContain('NEXGILE_RUNNER_OTLP_ENDPOINT')
    expect(problems({ NEXGILE_RUNNER_OTLP_ENDPOINT: 'http://user:pw@c:4318' })[0]).toContain('without user, password')
    expect(problems({ NEXGILE_RUNNER_OTLP_ENDPOINT: 'http://c:4318/?key=1' })[0]).toContain('query')
    for (const interval of ['0', '-5', '999', '300001', 'soon', '15000ms']) {
      expect(problems({ NEXGILE_RUNNER_OTLP_ENDPOINT: 'http://c', NEXGILE_RUNNER_OTLP_INTERVAL_MS: interval })[0]).toContain('NEXGILE_RUNNER_OTLP_INTERVAL_MS')
    }
    expect(problems({ NEXGILE_RUNNER_OTLP_ENDPOINT: 'http://c', NEXGILE_RUNNER_OTLP_PROTOCOL: 'grpc' })[0]).toContain('NEXGILE_RUNNER_OTLP_PROTOCOL')
    const bad = problems({ NEXGILE_RUNNER_OTLP_ENDPOINT: 'http://c', NEXGILE_RUNNER_OTLP_HEADERS: 'noequals-secret-value-9' })
    expect(bad[0]).toContain('NEXGILE_RUNNER_OTLP_HEADERS')
    expect(bad.join(' ')).not.toContain('secret-value-9')
    expect(problems({ NEXGILE_RUNNER_OTLP_ENDPOINT: 'http://c', NEXGILE_RUNNER_OTLP_HEADERS: 'bad name=v' })[0]).toContain('not allowed')
    expect(problems({ NEXGILE_RUNNER_OTLP_HEADERS: 'a=b' })[0]).toContain('need NEXGILE_RUNNER_OTLP_ENDPOINT')
  })

  it('endpointHost names only the host', () => {
    expect(endpointHost('http://collector.internal:4318/v1')).toBe('collector.internal:4318')
    expect(endpointHost('nope')).toBe('invalid')
  })
})

describe('the resource and the principal hash', () => {
  it('has the five attributes of step 4 and one service.instance.id per process (OPS-04)', () => {
    expect(operatorResource({ version: '1.2.3', workspaceId: 'ws', runnerId: 'r', environment: 'staging' })).toEqual({
      'service.name': 'nexgile-runner', 'service.instance.id': 'r', 'service.version': '1.2.3', 'nexgile.workspace_id': 'ws', 'nexgile.runner_id': 'r', 'deployment.environment': 'staging',
    })
    // The egress gateway is another process of the same runner: its own instance, so the two never share a series
    expect(operatorResource({ version: '1.2.3', workspaceId: 'ws', runnerId: 'r', environment: 'staging', component: 'egress-gateway' })['service.instance.id']).toBe('r:egress-gateway')
  })

  it('hashes a principal id with SHA-256, first 16 hex characters', () => {
    expect(hashPrincipalId('abc')).toBe('ba7816bf8f01cfea')
    expect(hashPrincipalId('6f0c2b8e-4c1d-4e8e-9a51-1f0a2b3c4d5e')).toBe(createHash('sha256').update('6f0c2b8e-4c1d-4e8e-9a51-1f0a2b3c4d5e').digest('hex').slice(0, 16))
  })
})

describe('OperatorTracer', () => {
  it('a span started inside another is its child, across awaits; a root has no parent; end is once', async () => {
    const spans: OtlpSpan[] = []
    const tracer = new OperatorTracer({ emit: s => spans.push(s) })
    const outer = tracer.start('outer', {})!
    await tracer.run(outer, async () => {
      await Bun.sleep(1)
      expect(tracer.current()).toEqual({ traceId: outer.traceId, spanId: outer.spanId })
      tracer.start('inner', { a: 1 })!.end()
    })
    outer.end({ x: 'y' }, 'error')
    outer.end()
    expect(spans.map(s => s.name)).toEqual(['inner', 'outer'])
    expect(spans[0]!.parentSpanId).toBe(outer.spanId)
    expect(spans[0]!.traceId).toBe(outer.traceId)
    expect(spans[1]!.parentSpanId).toBeUndefined()
    expect(spans[1]!.status).toEqual({ code: 2 })
    expect(spans[1]!.attributes).toEqual({ x: 'y' })
    expect(tracer.current()).toBeUndefined()
  })

  it('records at most the limit a minute, counts the rest and the ratio of the last minute', () => {
    let now = 60_000
    const registry = new MetricsRegistry()
    const tracer = new OperatorTracer({ emit: () => {}, registry, now: () => now, maxPerMinute: 10 })
    let recorded = 0
    for (let i = 0; i < 40; i++) if (tracer.start('s', {})) recorded++
    expect(recorded).toBe(10)
    expect(registry.value('runner_spans_sampled_out_total')).toBe(30)
    now += 60_000
    expect(tracer.start('s', {})).not.toBeNull()
    expect(registry.value('runner_trace_sample_ratio')).toBe(0.25)
  })

  it('parentFromTraceparent reads only a valid version 00 header', () => {
    expect(parentFromTraceparent('00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01')).toEqual({ traceId: '0af7651916cd43dd8448eb211c80319c', spanId: 'b7ad6b7169203331' })
    expect(parentFromTraceparent(undefined)).toBeNull()
    expect(parentFromTraceparent('01-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01')).toBeNull()
  })
})

describe('rpcInstrument', () => {
  it('counts the request by namespace and code, times it, and makes a span child of the traceparent with no arguments', () => {
    const spans: OtlpSpan[] = []
    const registry = new MetricsRegistry()
    const tracer = new OperatorTracer({ emit: s => spans.push(s) })
    const instrument = rpcInstrument({ registry, tracer, groups: new Set(['sessions']) })
    const sub = '6f0c2b8e-4c1d-4e8e-9a51-1f0a2b3c4d5e'
    const request = instrument({ principal: { sub, kind: 'person' }, traceparent: '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01' }, 'sessions:sendMessage')
    let inner: unknown
    request.run(() => { inner = tracer.current() })
    request.end('FORBIDDEN_ROLE')
    expect(registry.value('runner_rpc_requests_total', { channel_group: 'sessions', code: 'FORBIDDEN_ROLE' })).toBe(1)
    expect(registry.value('runner_rpc_duration_seconds', { channel_group: 'sessions' })).toBe(1)
    const [span] = spans
    expect(span).toMatchObject({ name: 'rpc sessions', traceId: '0af7651916cd43dd8448eb211c80319c', parentSpanId: 'b7ad6b7169203331', kind: 2, status: { code: 2 } })
    expect(span!.attributes).toEqual({ 'rpc.system': 'nexgile-ws', 'rpc.channel': 'sessions:sendMessage', 'nexgile.principal_kind': 'person', 'nexgile.principal_id_hash': hashPrincipalId(sub), 'rpc.code': 'FORBIDDEN_ROLE' })
    expect(JSON.stringify(span!.attributes)).not.toContain(sub)
    expect(inner).toEqual({ traceId: span!.traceId, spanId: span!.spanId })
  })

  it('without a tracer only counts, and an unknown namespace is other', () => {
    const registry = new MetricsRegistry()
    const request = rpcInstrument({ registry, tracer: null, groups: new Set(['sessions']) })({}, 'evil:anything')
    expect(request.run(() => 7)).toBe(7)
    request.end('OK')
    expect(registry.value('runner_rpc_requests_total', { channel_group: 'other', code: 'OK' })).toBe(1)
  })
})

describe('spans from log events', () => {
  it('git clone and fetch, token refresh and key fetch, with their duration; other events none', () => {
    const spans: OtlpSpan[] = []
    const tracer = new OperatorTracer({ emit: s => spans.push(s), now: () => 10_000 })
    spanFromLogEvent(tracer, 'github.checkout', { repository: 'acme/app', action: 'clone', result: 'ok', seconds: 2 }, 10_000)
    spanFromLogEvent(tracer, 'github.token_refresh', { result: 'ok', ms: 120 }, 10_000)
    spanFromLogEvent(tracer, 'data_key.fetch', { result: 'ok', ms: 40 }, 10_000)
    spanFromLogEvent(tracer, 'github.checkout', { action: 'validate', result: 'error', seconds: 1 }, 10_000)
    spanFromLogEvent(tracer, 'runner.start', { ms: 5 }, 10_000)
    expect(spans.map(s => s.name)).toEqual(['git clone', 'github token refresh', 'data key fetch'])
    expect(spans[0]!.attributes).toEqual({ 'nexgile.result': 'ok', 'nexgile.repository': 'acme/app' })
    expect(Number(spans[0]!.endTimeUnixNano - spans[0]!.startTimeUnixNano) / 1e6).toBe(2000)
  })
})

describe('startOperatorTelemetry', () => {
  function fakeCollector(statuses: number[] = []) {
    const requests: Array<{ url: string; headers: Record<string, string>; body: string }> = []
    return {
      requests,
      fetch: async (url: string, init: { headers: Record<string, string>; body: string | Uint8Array }) => {
        requests.push({ url, headers: init.headers, body: typeof init.body === 'string' ? init.body : Buffer.from(init.body).toString('utf8') })
        const status = statuses.shift() ?? 200
        return { ok: status < 300, status, text: async () => '' }
      },
    }
  }

  it('sends spans and the registry\'s metrics with the resource and headers; the header values are redacted from logs', async () => {
    const collector = fakeCollector()
    const registry = new MetricsRegistry()
    registry.inc('runner_rpc_requests_total', { channel_group: 'sessions', code: 'OK' })
    const t = startOperatorTelemetry({
      config: { endpoint: 'http://collector:4318', headers: { authorization: 'collector-secret-77' }, intervalMs: 60_000, protocol: 'http/json' },
      resource: { version: '1.0.0', workspaceId: 'ws-1', runnerId: 'r-1', environment: 'test' },
      registry,
      fetch: collector.fetch,
    })
    t.tracer.start('rpc sessions', { 'rpc.channel': 'sessions:getMessages' })!.end({ 'rpc.code': 'OK' }, 'ok')
    await t.shutdown()
    const urls = collector.requests.map(r => r.url).sort()
    expect(urls).toEqual(['http://collector:4318/v1/metrics', 'http://collector:4318/v1/traces'])
    for (const r of collector.requests) expect(r.headers.authorization).toBe('collector-secret-77')
    const traces = JSON.parse(collector.requests.find(r => r.url.endsWith('/v1/traces'))!.body)
    const resource = Object.fromEntries(traces.resourceSpans[0].resource.attributes.map((kv: any) => [kv.key, kv.value.stringValue]))
    expect(resource).toEqual({ 'service.name': 'nexgile-runner', 'service.instance.id': 'r-1', 'service.version': '1.0.0', 'nexgile.workspace_id': 'ws-1', 'nexgile.runner_id': 'r-1', 'deployment.environment': 'test' })
    const metrics = JSON.parse(collector.requests.find(r => r.url.endsWith('/v1/metrics'))!.body)
    expect(metrics.resourceMetrics[0].scopeMetrics[0].metrics.map((m: any) => m.name)).toEqual(['runner_rpc_requests_total'])
    expect(redactText('header was collector-secret-77')).toBe('header was [redacted:registered]')
  })

  it('a dead collector: 3 attempts, then dropped and counted by signal, one failure line a minute naming the host only', async () => {
    const failures: Array<[string, string, string]> = []
    const registry = new MetricsRegistry()
    const t = startOperatorTelemetry({
      config: { endpoint: 'http://dead.internal:4318', headers: {}, intervalMs: 60_000, protocol: 'http/json' },
      resource: { version: '1', workspaceId: 'w', runnerId: 'r', environment: 'test' },
      registry,
      onExportFailed: (signal, host, error) => failures.push([signal, host, error]),
      fetch: async () => { throw new Error('connect ECONNREFUSED 10.0.0.9:4318') },
    })
    // The exporter's own retry pause is real time: two spans, one flush
    t.tracer.start('a', {})!.end()
    t.tracer.start('b', {})!.end()
    await t.exporter.flush()
    await t.exporter.flush()
    await t.exporter.flush()
    expect(registry.value('runner_telemetry_dropped_total', { signal: 'traces' })).toBe(2)
    // One line for the spans; the second flush sent the drop counter itself, which failed too (a line for metrics)
    expect(failures.map(f => f[0])).toEqual(['traces', 'metrics'])
    expect(failures[0]![1]).toBe('dead.internal:4318')
    expect(failures[0]![2]).toContain('ECONNREFUSED')
    await t.shutdown()
  }, 20_000)

  it('keeps at most 2,000 spans waiting; the oldest go and are counted', async () => {
    const registry = new MetricsRegistry()
    const t = startOperatorTelemetry({
      config: { endpoint: 'http://c:4318', headers: {}, intervalMs: 60_000, protocol: 'http/json' },
      resource: { version: '1', workspaceId: 'w', runnerId: 'r', environment: 'test' },
      registry,
      fetch: async () => ({ ok: false, status: 400, text: async () => '' }),
    })
    // Flushes start at 256 waiting and fail at once (400): every span is dropped once, never more than the queue holds
    for (let i = 0; i < OPERATOR_QUEUE_MAX + 500; i++) t.tracer.start('s', {})!.end()
    await t.shutdown()
    expect(registry.value('runner_telemetry_dropped_total', { signal: 'traces' })).toBe(OPERATOR_QUEUE_MAX + 500)
  })
})
