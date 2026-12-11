/**
 * OPS-04's metrics store, read for a load run's window (OPS-08 step 4), and each run marked on OPS-04's dashboards
 * (production readiness: "each run is annotated on OPS-04's dashboards").
 *
 * - **local**: the `otel` profile's Prometheus (`bun run cloud:dev --profile=otel`), through Grafana's data source
 *   proxy (`http://127.0.0.1:<NEXGILE_DEV_GRAFANA_PORT or 3300>/api/datasources/proxy/uid/prometheus`), and Grafana's
 *   annotations API, which the local Grafana serves without a sign-in.
 * - **staging**: the stack OPS-04 applies to (`infra/observability/apply.ts`): `NEXGILE_OBS_MIMIR_URL` + `/prometheus`
 *   with `NEXGILE_OBS_MIMIR_USER` and `NEXGILE_OBS_TOKEN` (basic), and `NEXGILE_OBS_GRAFANA_URL` with
 *   `NEXGILE_OBS_GRAFANA_TOKEN` (bearer). They are GitHub environment settings (#580 D); nothing is stored here.
 *
 * Without a store a run still runs: its server-side metrics are recorded as not collected, with why, and check.ts
 * passes them over locally and fails them in staging. No token is ever printed: an error is cut to its status and the
 * first part of the body, with the token values removed.
 */

export interface StoreEndpoint {
  /** The base the path is added to: the Prometheus API's (before `/api/v1`) or Grafana's. */
  url: string
  auth: { kind: 'none' } | { kind: 'basic'; user: string; token: string } | { kind: 'bearer'; token: string }
}

export interface MetricsStore {
  /** Where the numbers came from, for the result file. */
  label: string
  prometheus: StoreEndpoint
  /** Grafana, for the run's annotation; null when only the metrics can be read. */
  grafana: StoreEndpoint | null
  fetch: typeof fetch
}

export interface StoreChoice {
  store: MetricsStore | null
  /** Why there is no store (or a setting is missing), for the result's `notCollected`. */
  why: string | null
}

const trimmed = (v: string | undefined) => v?.trim() || ''

/** The store a run in `env` reads, from the environment's settings; `why` says what is missing when there is none. */
export function storeFor(env: 'local' | 'staging', settings: Record<string, string | undefined>, doFetch: typeof fetch = fetch): StoreChoice {
  if (env === 'local') {
    const grafana = trimmed(settings.NEXGILE_LOAD_GRAFANA_URL) || `http://127.0.0.1:${trimmed(settings.NEXGILE_DEV_GRAFANA_PORT) || '3300'}`
    return {
      store: {
        label: `local Prometheus (otel profile) through ${grafana}`,
        prometheus: { url: `${grafana.replace(/\/+$/, '')}/api/datasources/proxy/uid/prometheus`, auth: { kind: 'none' } },
        grafana: { url: grafana.replace(/\/+$/, ''), auth: { kind: 'none' } },
        fetch: doFetch,
      },
      why: null,
    }
  }
  const missing = ['NEXGILE_OBS_MIMIR_URL', 'NEXGILE_OBS_MIMIR_USER', 'NEXGILE_OBS_TOKEN'].filter((n) => !trimmed(settings[n]))
  if (missing.length) return { store: null, why: `staging's metrics store needs ${missing.join(', ')} (OPS-04's GitHub environment settings, #580 D)` }
  const grafanaUrl = trimmed(settings.NEXGILE_OBS_GRAFANA_URL)
  const grafanaToken = trimmed(settings.NEXGILE_OBS_GRAFANA_TOKEN)
  return {
    store: {
      label: 'Grafana Cloud (OPS-04, staging)',
      prometheus: { url: `${trimmed(settings.NEXGILE_OBS_MIMIR_URL).replace(/\/+$/, '')}/prometheus`, auth: { kind: 'basic', user: trimmed(settings.NEXGILE_OBS_MIMIR_USER), token: trimmed(settings.NEXGILE_OBS_TOKEN) } },
      grafana: grafanaUrl && grafanaToken ? { url: grafanaUrl.replace(/\/+$/, ''), auth: { kind: 'bearer', token: grafanaToken } } : null,
      fetch: doFetch,
    },
    why: null,
  }
}

export class StoreError extends Error {
  override name = 'StoreError'
}

function secretsOf(e: StoreEndpoint): string[] {
  return e.auth.kind === 'none' ? [] : [e.auth.token].filter((t) => t.length >= 4)
}

function headersOf(e: StoreEndpoint): Record<string, string> {
  if (e.auth.kind === 'basic') return { authorization: `Basic ${Buffer.from(`${e.auth.user}:${e.auth.token}`).toString('base64')}` }
  if (e.auth.kind === 'bearer') return { authorization: `Bearer ${e.auth.token}` }
  return {}
}

/** One request with up to three tries on a network failure, 429 or 5xx; the answer's status and text. */
async function send(store: MetricsStore, e: StoreEndpoint, method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; text: string }> {
  let last = ''
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await Bun.sleep(500 * attempt)
    try {
      const r = await store.fetch(`${e.url}${path}`, {
        method,
        headers: { accept: 'application/json', ...headersOf(e), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
        redirect: 'error',
      })
      const text = await r.text()
      if (r.status === 429 || r.status >= 500) {
        last = `${r.status} ${text.slice(0, 200)}`
        continue
      }
      return { status: r.status, text }
    } catch (error) {
      last = error instanceof Error ? error.message : String(error)
    }
  }
  let message = `${method} ${path.split('?')[0]}: ${last}`
  for (const s of secretsOf(e)) message = message.split(s).join('[redacted]')
  throw new StoreError(message)
}

export interface Sample {
  labels: Record<string, string>
  value: number
}

/** An instant query at `at`: one sample per series (NaN and infinities left out). */
export async function instant(store: MetricsStore, query: string, at: Date): Promise<Sample[]> {
  const path = `/api/v1/query?query=${encodeURIComponent(query)}&time=${(at.getTime() / 1000).toFixed(3)}`
  const r = await send(store, store.prometheus, 'GET', path)
  if (r.status !== 200) throw new StoreError(`the query answered ${r.status}: ${r.text.slice(0, 200)}`)
  const parsed = JSON.parse(r.text) as { status: string; error?: string; data?: { resultType: string; result: Array<{ metric: Record<string, string>; value: [number, string] }> | [number, string] } }
  if (parsed.status !== 'success' || !parsed.data) throw new StoreError(`the query failed: ${parsed.error ?? parsed.status}`)
  if (parsed.data.resultType === 'scalar') {
    const v = Number((parsed.data.result as [number, string])[1])
    return Number.isFinite(v) ? [{ labels: {}, value: v }] : []
  }
  return (parsed.data.result as Array<{ metric: Record<string, string>; value: [number, string] }>)
    .map((s) => ({ labels: s.metric, value: Number(s.value[1]) }))
    .filter((s) => Number.isFinite(s.value))
}

/** Whether the store answers a trivial query (`vector(1)`). */
export async function reachable(store: MetricsStore, at = new Date()): Promise<boolean> {
  try {
    return (await instant(store, 'vector(1)', at)).length === 1
  } catch {
    return false
  }
}

/** The largest value of an instant query, or null when it has no series. */
export async function maxOf(store: MetricsStore, query: string, at: Date): Promise<number | null> {
  const samples = await instant(store, query, at)
  return samples.length ? Math.max(...samples.map((s) => s.value)) : null
}

/** The run's window: `[start, end]`, and its length in whole seconds for range selectors (at least 60). */
export interface Window {
  start: Date
  end: Date
}

export const rangeOf = (w: Window) => `${Math.max(60, Math.round((w.end.getTime() - w.start.getTime()) / 1000))}s`

/**
 * The server-side metrics of one run, read from the store, with why each one was not collected. A scenario asks for
 * each of its server metrics; a failed or empty query is recorded as not collected (with the reason), never as zero.
 */
export class ServerMetrics {
  readonly metrics: Record<string, number | null> = {}
  readonly notCollected: Record<string, string> = {}

  constructor(
    readonly store: MetricsStore | null,
    readonly why: string | null,
  ) {}

  /** Records `name` as not collected with `reason`. */
  skip(name: string, reason: string): null {
    this.metrics[name] = null
    this.notCollected[name] = reason
    return null
  }

  /** `query` at `at` (its largest series), passed through `transform`; null and a reason when it cannot be read. */
  async read(name: string, query: string, at: Date, transform: (v: number) => number = (v) => v): Promise<number | null> {
    if (!this.store) return this.skip(name, this.why ?? 'no metrics store')
    try {
      const v = await maxOf(this.store, query, at)
      if (v === null) return this.skip(name, `no series in ${this.store.label} for the run window (${query.length > 120 ? `${query.slice(0, 117)}...` : query})`)
      const out = Math.round(transform(v) * 10_000) / 10_000
      this.metrics[name] = out
      return out
    } catch (error) {
      return this.skip(name, `${this.store.label}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}

/** platform-api's series, as OPS-04's collectors label them (local and staging alike). */
export const API_JOB = 'job="nexgile-platform-api"'

/** Requests that are not the API's own work: the metrics scrape and health checks (as OPS-04's SLO rules leave out). */
const NOT_TRAFFIC = 'route!~"metrics\\\\.scrape|health\\\\..*"'

export const QUERIES = {
  /** The busiest API instance's CPU, in cores, over 1-minute steps of the window. */
  apiCpuCores: (w: Window) => `max(max_over_time(rate(process_cpu_seconds_total{${API_JOB}}[1m])[${rangeOf(w)}:15s]))`,
  /** The largest resident memory of an API instance in the window, in bytes. */
  apiMemoryMax: (w: Window) => `max(max_over_time(process_resident_memory_bytes{${API_JOB}}[${rangeOf(w)}]))`,
  /** Resident memory of the API instances, summed, at an instant. */
  apiMemoryNow: () => `sum(process_resident_memory_bytes{${API_JOB}})`,
  /** The API's own latency percentile over the window, in seconds (the server side of L1's driver latency). */
  apiLatency: (w: Window, q: number) => `histogram_quantile(${q}, sum by (le) (increase(http_request_duration_seconds_bucket{${API_JOB},${NOT_TRAFFIC}}[${rangeOf(w)}])))`,
  /** Requests the API answered in the window. */
  apiRequests: (w: Window) => `sum(increase(http_requests_total{${API_JOB},${NOT_TRAFFIC}}[${rangeOf(w)}]))`,
  /** The gateway's added latency p95 (`gateway_relay_latency_seconds`, 1 in 100 messages), in seconds. */
  gatewayAdded: (w: Window) => `histogram_quantile(0.95, sum by (le) (increase(gateway_relay_latency_seconds_bucket{${API_JOB}}[${rangeOf(w)}])))`,
  /** Browser connections the gateway instances held at the most in the window. */
  gatewayConnectionsMax: (w: Window) => `max_over_time(sum(gateway_connections_open{${API_JOB}})[${rangeOf(w)}:5s])`,
  /**
   * Memory the API instances gained per connection: their summed resident memory averaged over `plateau` (every
   * connection open) less what it was at `before` (none open), in bytes, divided by `connections`.
   */
  memoryPerConnection: (plateau: Window, before: Date, connections: number) =>
    `(avg_over_time(sum(process_resident_memory_bytes{${API_JOB}})[${rangeOf(plateau)}:5s]) - sum(process_resident_memory_bytes{${API_JOB}} @ ${(before.getTime() / 1000).toFixed(3)})) / ${Math.max(1, connections)}`,
  /** The gateway's wake time percentile over the window, in seconds (L4's server side). */
  gatewayWake: (w: Window, q: number) => `histogram_quantile(${q}, sum by (le) (increase(gateway_wake_seconds_bucket{${API_JOB}}[${rangeOf(w)}])))`,
  /** Database connections in use at the most, and the server's limit. */
  dbConnectionsMax: (w: Window) => `max(max_over_time(db_server_connections[${rangeOf(w)}]))`,
  dbConnectionsLimit: () => 'max(db_server_max_connections)',
  /** Runners running (platform-api's count) at the most in the window. */
  runnersRunningMax: (w: Window) => `max(max_over_time(runners_running{${API_JOB}}[${rangeOf(w)}]))`,
  /** Refusals at the cap in the window. */
  capacityRejected: (w: Window) => `sum(increase(capacity_rejected_total{${API_JOB}}[${rangeOf(w)}]))`,
  /** How long the oldest due email waited in the outbox, at the most in the window, in seconds (L9). */
  emailOutboxOldest: (w: Window) => `max_over_time(max(email_outbox_oldest_seconds{${API_JOB}})[${rangeOf(w)}:5s])`,
  /** Emails the provider accepted in the window. */
  emailsSent: (w: Window) => `sum(increase(emails_sent_total{${API_JOB},result="sent"}[${rangeOf(w)}]))`,
  /** Runner events stored in the window (`runner_events_total`), and rejected. */
  runnerEvents: (w: Window) => `sum(increase(runner_events_total{${API_JOB}}[${rangeOf(w)}]))`,
  runnerEventsRejected: (w: Window) => `sum(increase(runner_events_rejected_total{${API_JOB}}[${rangeOf(w)}]))`,
  /** In-app notifications written in the window. */
  notificationsCreated: (w: Window) => `sum(increase(notifications_created_total{${API_JOB}}[${rangeOf(w)}]))`,
  /** Co-editing (L6): an update's time from its first instance to the last receiving connection, a percentile in seconds. */
  collabPropagation: (w: Window, q: number) => `histogram_quantile(${q}, sum by (le) (increase(specs_collab_propagation_seconds_bucket{${API_JOB}}[${rangeOf(w)}])))`,
  /** Co-editing: receiving an update to broadcasting it to the room, a percentile in seconds. */
  collabApply: (w: Window, q: number) => `histogram_quantile(${q}, sum by (le) (increase(specs_collab_apply_latency_seconds_bucket{${API_JOB}}[${rangeOf(w)}])))`,
  /** Co-editing: storing a batch of updates, a percentile in seconds. */
  collabPersist: (w: Window, q: number) => `histogram_quantile(${q}, sum by (le) (increase(specs_collab_persist_latency_seconds_bucket{${API_JOB}}[${rangeOf(w)}])))`,
  /** Co-editing updates the rooms refused (any reason), and store writes that failed. */
  collabRejected: (w: Window) => `sum(increase(specs_collab_rejected_total{${API_JOB}}[${rangeOf(w)}]))`,
  collabPersistFailures: (w: Window) => `sum(increase(specs_collab_persist_failures_total{${API_JOB}}[${rangeOf(w)}]))`,
  /** Collaboration sockets open at the most in the window. */
  collabConnectionsMax: (w: Window) => `max_over_time(sum(specs_collab_connections{${API_JOB}})[${rangeOf(w)}:5s])`,
  /** MCP (L7): a tool call's server time, a percentile in milliseconds (`mcp_tool_duration_ms`). */
  mcpToolDuration: (w: Window, q: number) => `histogram_quantile(${q}, sum by (le) (increase(mcp_tool_duration_ms_bucket{${API_JOB}}[${rangeOf(w)}])))`,
  /** MCP tool calls in the window, and those whose outcome was `failure` (the server failed). */
  mcpToolCalls: (w: Window) => `sum(increase(mcp_tool_calls_total{${API_JOB}}[${rangeOf(w)}]))`,
  mcpToolFailures: (w: Window) => `sum(increase(mcp_tool_calls_total{${API_JOB},outcome="failure"}[${rangeOf(w)}]))`,
} as const

/**
 * Marks the run on OPS-04's dashboards: one Grafana annotation from start to end, tagged `load`, the scenario and the
 * environment (every dashboard shows the `load` tag, infra/observability/dashboards/build.ts). Answers the
 * annotation's id, or null and why when it could not be written; a missing annotation never fails a run.
 */
export async function annotateRun(store: MetricsStore | null, run: { scenario: string; env: string; scale: number; sha: string; start: Date; end: Date; passed?: boolean }): Promise<{ id: number | null; why: string | null }> {
  if (!store?.grafana) return { id: null, why: store ? `${store.label} has no Grafana to annotate (NEXGILE_OBS_GRAFANA_URL and NEXGILE_OBS_GRAFANA_TOKEN)` : 'no metrics store' }
  const text = `Load test ${run.scenario} (${run.env}, scale ${run.scale}) at ${run.sha.slice(0, 12)}${run.passed === undefined ? '' : run.passed ? ': passed' : ': failed'}`
  try {
    const r = await send(store, store.grafana, 'POST', '/api/annotations', { time: run.start.getTime(), timeEnd: run.end.getTime(), tags: ['load', run.scenario, run.env], text })
    if (r.status !== 200) return { id: null, why: `Grafana answered ${r.status}: ${r.text.slice(0, 120)}` }
    return { id: (JSON.parse(r.text) as { id?: number }).id ?? null, why: null }
  } catch (error) {
    return { id: null, why: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * The vCPUs of one API instance, which `api.cpu.max_ratio` divides by: `NEXGILE_LOAD_API_VCPUS`, else staging's
 * `api.cpu` in infra/tofu/envs/staging/terraform.tfvars (OPS-02), else 1 (a local platform-api is one Bun process,
 * whose JavaScript runs on one core).
 */
export function apiVcpus(env: 'local' | 'staging', settings: Record<string, string | undefined>, tfvars?: string): number {
  const set = Number(settings.NEXGILE_LOAD_API_VCPUS)
  if (settings.NEXGILE_LOAD_API_VCPUS?.trim() && Number.isFinite(set) && set > 0) return set
  if (env === 'staging' && tfvars) {
    const cpu = /^api\s*=\s*\{[^}\n]*\bcpu\s*=\s*(\d+(?:\.\d+)?)/m.exec(tfvars)?.[1]
    if (cpu) return Number(cpu)
  }
  return 1
}
