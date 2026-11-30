#!/usr/bin/env bun
/**
 * Checks the local `otel` profile end to end (OPS-04 step 2): with `bun run cloud:dev --profile=otel` running, sends
 * one request to an unknown path through the web app (so through Vite's proxy to platform-api) with a fresh W3C
 * `traceparent`, then asks the local Grafana's data sources until each of these shows up, and prints how long each took:
 * - the request's span in Tempo (its trace id is the one sent);
 * - its access line in Loki (`event` `request`, its `request_id`), read from platform-api's log file by the collector;
 * - the `http_requests_total{route="unmatched"}` series in Prometheus, scraped from the internal listener, counting it
 *   (the sum goes up from what it was before the request).
 *
 *   bun run infra/observability/local-check.ts [--web http://localhost:5180] [--grafana http://127.0.0.1:3300]
 *     [--timeout 60] [--path /api/v1/does-not-exist]
 *
 * Exit 0 when all three arrived within the timeout (OPS-04's acceptance: one minute), 1 otherwise. It reads nothing
 * secret and prints ids only.
 */
import { randomBytes } from 'node:crypto'

export interface CheckOptions {
  web: string
  grafana: string
  timeoutSeconds: number
  path: string
}

export interface Found {
  what: 'span' | 'log line' | 'metric'
  seconds: number | null
  detail: string
}

function parseArgs(argv: string[]): CheckOptions {
  const opts: CheckOptions = { web: 'http://localhost:5180', grafana: 'http://127.0.0.1:3300', timeoutSeconds: 60, path: '/api/v1/does-not-exist' }
  for (let i = 0; i < argv.length; i++) {
    const [name, inline] = argv[i]!.includes('=') ? argv[i]!.split(/=(.*)/s) : [argv[i]!, undefined]
    const value = () => inline ?? argv[++i]
    if (name === '--web') opts.web = value()!
    else if (name === '--grafana') opts.grafana = value()!
    else if (name === '--timeout') opts.timeoutSeconds = Number(value())
    else if (name === '--path') opts.path = value()!
    else throw new Error(`unknown option ${name}`)
  }
  return opts
}

async function getJson(url: string): Promise<any> {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) })
  if (!res.ok) return null
  return res.json().catch(() => null)
}

/** Polls `probe` every second until it returns a detail or `deadline` passes. */
async function waitFor(started: number, deadline: number, probe: () => Promise<string | null>): Promise<{ seconds: number | null; detail: string }> {
  while (Date.now() < deadline) {
    const detail = await probe().catch(() => null)
    if (detail) return { seconds: Math.round((Date.now() - started) / 100) / 10, detail }
    await Bun.sleep(1000)
  }
  return { seconds: null, detail: 'not found' }
}

const UNMATCHED = encodeURIComponent('sum(http_requests_total{route="unmatched"})')

/** The sum of `http_requests_total{route="unmatched"}` Prometheus holds now (0 when there is no series yet). */
async function unmatchedCount(grafana: string): Promise<number> {
  const out = await getJson(`${grafana}/api/datasources/proxy/uid/prometheus/api/v1/query?query=${UNMATCHED}`).catch(() => null)
  return Number(out?.data?.result?.[0]?.value?.[1] ?? 0)
}

export async function runCheck(opts: CheckOptions): Promise<{ requestId: string; traceId: string; status: number; found: Found[] }> {
  const before = await unmatchedCount(opts.grafana)
  const traceId = randomBytes(16).toString('hex')
  const parentId = randomBytes(8).toString('hex')
  const started = Date.now()
  const res = await fetch(`${opts.web}${opts.path}`, { headers: { traceparent: `00-${traceId}-${parentId}-01` } })
  await res.arrayBuffer()
  const requestId = res.headers.get('x-request-id') ?? ''
  const deadline = started + opts.timeoutSeconds * 1000
  const ds = (uid: string, path: string) => `${opts.grafana}/api/datasources/proxy/uid/${uid}${path}`

  const [span, line, metric] = await Promise.all([
    waitFor(started, deadline, async () => {
      const trace = await getJson(ds('tempo', `/api/v2/traces/${traceId}`))
      const resourceSpans = trace?.trace?.resourceSpans ?? trace?.batches ?? []
      for (const rs of resourceSpans) {
        const service = rs.resource?.attributes?.find((a: any) => a.key === 'service.name')?.value?.stringValue
        for (const ss of rs.scopeSpans ?? []) {
          for (const s of ss.spans ?? []) {
            const route = s.attributes?.find((a: any) => a.key === 'nexgile.route_id')?.value?.stringValue
            if (service === 'nexgile-platform-api') return `${service} span "${s.name}", route ${route}, parent ${s.parentSpanId ? Buffer.from(s.parentSpanId, 'base64').toString('hex') : 'none'}`
          }
        }
      }
      return null
    }),
    waitFor(started, deadline, async () => {
      if (!requestId) return null
      // The collector keeps a JSON line's fields as Loki's structured metadata: filter on the field, not the text
      const query = encodeURIComponent(`{service_name="nexgile-platform-api"} | request_id = "${requestId}"`)
      const start = (started - 60_000) * 1_000_000
      const out = await getJson(ds('loki', `/loki/api/v1/query_range?query=${query}&start=${start}&limit=20`))
      for (const stream of out?.data?.result ?? []) {
        for (const [, text] of stream.values ?? []) {
          const labels = stream.stream ?? {}
          if (labels.event === 'request') return `access line "${text}" (route ${labels.route}, status ${labels.status}, trace ${labels.trace_id})`
        }
      }
      return null
    }),
    // The scrape after the request: the counter went up from what Prometheus held before it
    waitFor(started, deadline, async () => {
      const now = await unmatchedCount(opts.grafana)
      return now > before ? `http_requests_total{route="unmatched"} went from ${before} to ${now} (job nexgile-platform-api)` : null
    }),
  ])
  return {
    requestId,
    traceId,
    status: res.status,
    found: [
      { what: 'span', ...span },
      { what: 'log line', ...line },
      { what: 'metric', ...metric },
    ],
  }
}

if (import.meta.main) {
  const opts = parseArgs(process.argv.slice(2))
  const result = await runCheck(opts)
  console.log(`GET ${opts.web}${opts.path} -> ${result.status}, request ${result.requestId}, trace ${result.traceId}`)
  for (const f of result.found) console.log(`${f.what.padEnd(8)} ${f.seconds === null ? `NOT within ${opts.timeoutSeconds} s` : `after ${f.seconds} s`}: ${f.detail}`)
  process.exit(result.found.every((f) => f.seconds !== null) ? 0 : 1)
}
