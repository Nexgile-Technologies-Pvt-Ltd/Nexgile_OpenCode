/**
 * OPS-07 step 6: with NEXGILE_ENV=test and NEXGILE_TRACE_CAPTURE_FILE set, the tracer appends every span it ends to that
 * file (one JSON object a line, export on or off), so `scan-logs.ts --source local` reads the integration suite's
 * spans with its logs; in any other environment, or without the variable, it writes nothing.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTracer, TRACE_CAPTURE_FILE_VAR } from '../tracing.ts'

const dir = mkdtempSync(join(tmpdir(), 'trace-capture-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const lines = (file: string) => readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>)

describe('the test tracer capture', () => {
  test('env test: each ended span is one line with the service, ids, name, duration and attributes; ended twice, written once', () => {
    const file = join(dir, 'spans.jsonl')
    const tracer = createTracer({ serviceName: 'nexgile-platform-api', version: '1', env: 'test', otelEnv: { [TRACE_CAPTURE_FILE_VAR]: file } })
    expect(tracer.enabled).toBe(false)
    const root = tracer.startRequestSpan('GET', null)
    root.end({ 'http.route': '/api/v1/me' }, 200)
    root.end({ 'http.route': '/api/v1/me' }, 200)
    const child = tracer.startRequestSpan('POST', '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01')
    child.end({ 'http.route': '/api/v1/orgs/:orgId/exports' }, 503)
    const [a, b, more] = lines(file)
    expect(more).toBeUndefined()
    expect(a).toMatchObject({ service: 'nexgile-platform-api', trace_id: root.traceId, span_id: root.spanId, name: 'GET', attributes: { 'http.route': '/api/v1/me', 'http.response.status_code': 200 } })
    expect(a!.parent_span_id).toBeUndefined()
    expect(typeof a!.duration_ms).toBe('number')
    expect(Number.isNaN(Date.parse(String(a!.ts)))).toBe(false)
    expect(b).toMatchObject({ trace_id: '0af7651916cd43dd8448eb211c80319c', parent_span_id: 'b7ad6b7169203331', attributes: { 'http.response.status_code': 503 } })
  })

  test('outside test, or without the variable, nothing is written', () => {
    const file = join(dir, 'never.jsonl')
    for (const env of ['development', 'staging', 'production']) {
      createTracer({ serviceName: 's', version: '1', env, otelEnv: { [TRACE_CAPTURE_FILE_VAR]: file } }).startRequestSpan('GET', null).end({}, 200)
    }
    createTracer({ serviceName: 's', version: '1', env: 'test', otelEnv: {} }).startRequestSpan('GET', null).end({}, 200)
    expect(existsSync(file)).toBe(false)
  })

  test('a capture file that cannot be written never fails the request', () => {
    const tracer = createTracer({ serviceName: 's', version: '1', env: 'test', otelEnv: { [TRACE_CAPTURE_FILE_VAR]: join(dir, 'no-such-folder', 'spans.jsonl') } })
    expect(() => tracer.startRequestSpan('GET', null).end({}, 200)).not.toThrow()
  })
})
