import { describe, expect, test } from 'bun:test'
import { defineRoute } from '@nexgile/platform-client'
import { z } from 'zod'
import { buildTestApp } from '../../test/helpers/test-app.ts'
import { publicHandler } from '../../test/helpers/routes.ts'
import { MetricsRegistry } from './metrics.ts'

describe('metrics', () => {
  test('after requests to /api/v1/orgs/:orgId/things with a UUID, /metrics has the route id and never the UUID', async () => {
    const route = defineRoute({
      id: 'things.list',
      method: 'GET',
      path: '/api/v1/orgs/:orgId/things',
      params: z.strictObject({ orgId: z.uuid() }),
      response: z.strictObject({ ok: z.boolean() }),
      auth: 'public',
      scope: 'org',
    })
    const t = buildTestApp({
      routes: { 'things.list': route },
      handlers: { 'things.list': publicHandler({ audit: null, rateLimit: { key: 'ip', limit: 2, windowSeconds: 60 }, handle: async () => ({ ok: true }) }) },
    })
    const uuid = '0193b6f2-1111-7000-8000-00000000abcd'
    for (let i = 0; i < 4; i++) await t.request(`/api/v1/orgs/${uuid}/things`)
    const res = await t.request('/metrics', { listener: 'internal' })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/plain; version=0.0.4')
    const text = await res.text()
    expect(text).toContain('http_requests_total{route="things.list",method="GET",status="200"} 2')
    expect(text).toContain('http_requests_total{route="things.list",method="GET",status="429"} 2')
    expect(text).toContain('rate_limit_refusals_total{route="things.list"} 2')
    expect(text).not.toContain(uuid)
    expect(text).not.toContain('127.0.0.1')
    for (const name of ['http_request_duration_seconds_bucket', 'http_requests_in_flight', 'process_resident_memory_bytes', 'http_request_duration_seconds_count']) {
      expect(text).toContain(name)
    }
    expect(text).toContain('le="0.005"')
    expect(text).toContain('le="10"')
    // OPS-08 reads the API's CPU from this counter: it is the process's CPU time and only rises
    const cpu = (body: string) => Number(/^process_cpu_seconds_total (\S+)$/m.exec(body)?.[1])
    const first = cpu(text)
    expect(first).toBeGreaterThan(0)
    let spin = 0
    for (const end = performance.now() + 20; performance.now() < end; ) spin++
    expect(spin).toBeGreaterThan(0)
    const second = cpu(await (await t.request('/metrics', { listener: 'internal' })).text())
    expect(second).toBeGreaterThanOrEqual(first)
    expect(text).toContain('# TYPE process_cpu_seconds_total counter')
  })

  test('metrics are never on the public listener', async () => {
    expect((await buildTestApp().request('/metrics')).status).toBe(404)
  })

  test('with a metrics token: 401 without it, metrics with it (constant-time compare)', async () => {
    const t = buildTestApp({ config: { metricsToken: 't' } })
    expect((await t.request('/metrics', { listener: 'internal' })).status).toBe(401)
    expect((await t.request('/metrics', { listener: 'internal', headers: { Authorization: 'Bearer wrong' } })).status).toBe(401)
    expect((await t.request('/metrics', { listener: 'internal', headers: { Authorization: 'Basic t' } })).status).toBe(401)
    const ok = await t.request('/metrics', { listener: 'internal', headers: { Authorization: 'Bearer t' } })
    expect(ok.status).toBe(200)
    expect(await ok.text()).toContain('http_requests_total')
  })

  test('text format: label values are escaped, histograms are cumulative', () => {
    const registry = new MetricsRegistry()
    const c = registry.counter('things_total', 'Things.', ['name'])
    c.inc({ name: 'a"b\\c\nd' })
    const h = registry.histogram('dur_seconds', 'Durations.', [], [0.1, 1])
    h.observe(undefined, 0.05)
    h.observe(undefined, 0.5)
    h.observe(undefined, 5)
    const text = registry.render()
    expect(text).toContain('things_total{name="a\\"b\\\\c\\nd"} 1')
    expect(text).toContain('dur_seconds_bucket{le="0.1"} 1')
    expect(text).toContain('dur_seconds_bucket{le="1"} 2')
    expect(text).toContain('dur_seconds_bucket{le="+Inf"} 3')
    expect(text).toContain('dur_seconds_count 3')
    expect(() => registry.counter('things_total', 'again')).toThrow()
    expect(() => registry.counter('bad name', 'x')).toThrow()
  })
})
