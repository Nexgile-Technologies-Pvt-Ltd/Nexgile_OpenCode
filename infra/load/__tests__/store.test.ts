/**
 * OPS-08 step 4's server metrics: which store a run reads (the local `otel` profile or staging's Grafana Cloud), the
 * queries answered, a missing or failing series recorded as not collected (never zero), no token in an error, the
 * run's Grafana annotation, an API instance's vCPUs, and `docker stats` parsing for the runners' usage.
 */
import { describe, expect, it } from 'bun:test'
import { parseCpuPerc, parseMemUsage } from '../driver/containers.ts'
import { annotateRun, apiVcpus, instant, QUERIES, rangeOf, ServerMetrics, storeFor, type MetricsStore } from '../driver/store.ts'

type Seen = { url: string; method: string; headers: Record<string, string>; body?: string }

/** A store whose Prometheus answers `answer(query)` and whose Grafana records annotations. */
function fakeStore(answer: (query: string) => Response | Promise<Response>, auth: 'none' | 'basic' = 'none'): MetricsStore & { seen: Seen[] } {
  const seen: Seen[] = []
  const doFetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input)
    seen.push({ url, method: init.method ?? 'GET', headers: init.headers as Record<string, string>, body: init.body as string | undefined })
    if (url.includes('/api/annotations')) return Response.json({ id: 7, message: 'Annotation added' })
    return answer(new URL(url).searchParams.get('query') ?? '')
  }) as typeof fetch
  const choice = auth === 'none' ? storeFor('local', {}, doFetch) : storeFor('staging', { NEXGILE_OBS_MIMIR_URL: 'https://prom.example/', NEXGILE_OBS_MIMIR_USER: '123', NEXGILE_OBS_TOKEN: 'glc_secret_token', NEXGILE_OBS_GRAFANA_URL: 'https://g.example', NEXGILE_OBS_GRAFANA_TOKEN: 'glsa_token' }, doFetch)
  return Object.assign(choice.store!, { seen })
}

const vector = (...values: number[]) => Response.json({ status: 'success', data: { resultType: 'vector', result: values.map((v, i) => ({ metric: { instance: String(i) }, value: [1, String(v)] })) } })

describe('which store', () => {
  it('local reads the otel profile through Grafana; staging needs OPS-04 settings and says which are missing', () => {
    const local = storeFor('local', { NEXGILE_DEV_GRAFANA_PORT: '3301' }).store!
    expect(local.prometheus.url).toBe('http://127.0.0.1:3301/api/datasources/proxy/uid/prometheus')
    expect(local.grafana?.url).toBe('http://127.0.0.1:3301')
    const none = storeFor('staging', { NEXGILE_OBS_MIMIR_URL: 'https://prom.example' })
    expect(none.store).toBeNull()
    expect(none.why).toBe("staging's metrics store needs NEXGILE_OBS_MIMIR_USER, NEXGILE_OBS_TOKEN (OPS-04's GitHub environment settings, #580 D)")
    const staging = storeFor('staging', { NEXGILE_OBS_MIMIR_URL: 'https://prom.example/', NEXGILE_OBS_MIMIR_USER: '1', NEXGILE_OBS_TOKEN: 't0ken' }).store!
    expect(staging.prometheus.url).toBe('https://prom.example/prometheus')
    expect(staging.grafana).toBeNull()
  })
})

describe('reading the store', () => {
  it('an instant query at the run end, basic auth in staging, the largest series', async () => {
    const store = fakeStore(() => vector(0.2, 0.31), 'basic')
    const server = new ServerMetrics(store, null)
    const end = new Date('2026-12-10T20:00:00Z')
    expect(await server.read('api.cpu.max_ratio', 'q', end, (v) => v / 2)).toBe(0.155)
    expect(store.seen[0]!.url).toBe(`https://prom.example/prometheus/api/v1/query?query=q&time=${end.getTime() / 1000}.000`)
    expect(store.seen[0]!.headers.authorization).toBe(`Basic ${Buffer.from('123:glc_secret_token').toString('base64')}`)
    expect(server.metrics).toEqual({ 'api.cpu.max_ratio': 0.155 })
  })

  it('no series, a refused query or no store is "not collected" with why, never zero; no token in the reason', async () => {
    const empty = new ServerMetrics(fakeStore(() => vector()), null)
    expect(await empty.read('gateway.added_latency.p95_ms', 'histogram_quantile(0.95, x)', new Date())).toBeNull()
    expect(empty.notCollected['gateway.added_latency.p95_ms']).toStartWith('no series in local Prometheus')
    const refused = new ServerMetrics(fakeStore(() => new Response('glc_secret_token is wrong', { status: 401 }), 'basic'), null)
    await refused.read('m', 'q', new Date())
    expect(refused.notCollected.m).toContain('answered 401')
    const down = new ServerMetrics(fakeStore(() => new Response('glc_secret_token', { status: 503 }), 'basic'), null)
    await down.read('m', 'q', new Date())
    expect(down.notCollected.m).toContain('[redacted]')
    expect(down.notCollected.m).not.toContain('glc_secret_token')
    const none = new ServerMetrics(null, 'start it with --profile=otel')
    expect(await none.read('m', 'q', new Date())).toBeNull()
    expect(none.notCollected).toEqual({ m: 'start it with --profile=otel' })
    expect(none.metrics).toEqual({ m: null })
  })

  it('NaN samples (a histogram with no observations) are left out', async () => {
    const store = fakeStore(() => Response.json({ status: 'success', data: { resultType: 'vector', result: [{ metric: {}, value: [1, 'NaN'] }] } }))
    expect(await instant(store, 'q', new Date())).toEqual([])
  })

  it('the queries name platform-api and a window of at least a minute', () => {
    const w = { start: new Date('2026-12-10T20:00:00Z'), end: new Date('2026-12-10T20:00:30Z') }
    expect(rangeOf(w)).toBe('60s')
    expect(rangeOf({ start: w.start, end: new Date('2026-12-10T20:30:00Z') })).toBe('1800s')
    expect(QUERIES.apiCpuCores(w)).toBe('max(max_over_time(rate(process_cpu_seconds_total{job="nexgile-platform-api"}[1m])[60s:15s]))')
    expect(QUERIES.apiLatency(w, 0.95)).toContain('route!~"metrics\\\\.scrape|health\\\\..*"')
    expect(QUERIES.memoryPerConnection(w, new Date('2026-12-10T19:59:00Z'), 100)).toEndWith('@ 1796932740.000)) / 100')
  })
})

describe('the run on the dashboards', () => {
  it('one annotation from start to end, tagged load, the scenario and the environment', async () => {
    const store = fakeStore(() => vector(1))
    const r = await annotateRun(store, { scenario: 'L2', env: 'local', scale: 0.05, sha: 'c2cb367f168fc2dd', start: new Date(1000), end: new Date(61_000), passed: true })
    expect(r).toEqual({ id: 7, why: null })
    expect(JSON.parse(store.seen[0]!.body!)).toEqual({ time: 1000, timeEnd: 61_000, tags: ['load', 'L2', 'local'], text: 'Load test L2 (local, scale 0.05) at c2cb367f168f: passed' })
    expect(await annotateRun(null, { scenario: 'L2', env: 'local', scale: 1, sha: 'x', start: new Date(), end: new Date() })).toEqual({ id: null, why: 'no metrics store' })
  })
})

describe("an API instance's vCPUs", () => {
  it('the setting, else staging tfvars api.cpu, else 1', () => {
    const tfvars = 'cloud = "aws"\napi = { image = null, cpu = 2, memory_mb = 4096 }\n'
    expect(apiVcpus('staging', {}, tfvars)).toBe(2)
    expect(apiVcpus('staging', { NEXGILE_LOAD_API_VCPUS: '0.5' }, tfvars)).toBe(0.5)
    expect(apiVcpus('local', {}, tfvars)).toBe(1)
    expect(apiVcpus('staging', { NEXGILE_LOAD_API_VCPUS: 'lots' }, 'nothing')).toBe(1)
  })
})

describe('docker stats', () => {
  it('memory and CPU', () => {
    expect(parseMemUsage('141.6MiB / 15.71GiB')).toBe(Math.round(141.6 * 2 ** 20))
    expect(parseMemUsage('1.5GiB / 2GiB')).toBe(1.5 * 2 ** 30)
    expect(parseMemUsage('512kB / 1GB')).toBe(512_000)
    expect(parseMemUsage('--')).toBeNull()
    expect(parseCpuPerc('73.20%')).toBeCloseTo(0.732)
    expect(parseCpuPerc('n/a')).toBeNull()
  })
})
