/**
 * Counters, gauges and histograms with Prometheus text output (exposition format 0.0.4), served on the internal
 * listener only. Labels hold route ids, methods and status codes, never raw paths, ids or client addresses.
 */

type Labels = Record<string, string>

function escapeLabelValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"')
}

function escapeHelp(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n')
}

function formatLabels(labelNames: readonly string[], values: readonly string[], extra?: [string, string]): string {
  const parts = labelNames.map((name, i) => `${name}="${escapeLabelValue(values[i] ?? '')}"`)
  if (extra) parts.push(`${extra[0]}="${escapeLabelValue(extra[1])}"`)
  return parts.length > 0 ? `{${parts.join(',')}}` : ''
}

function formatNumber(value: number): string {
  if (Number.isNaN(value)) return 'NaN'
  if (value === Infinity) return '+Inf'
  if (value === -Infinity) return '-Inf'
  return String(value)
}

const METRIC_NAME = /^[a-zA-Z_:][a-zA-Z0-9_:]*$/
const LABEL_NAME = /^[a-zA-Z_][a-zA-Z0-9_]*$/

/** Most label combinations one metric keeps; beyond this new combinations are folded into one `overflow` series. */
const MAX_SERIES = 10_000

interface Metric {
  readonly name: string
  render(): string
}

abstract class LabeledMetric<T> implements Metric {
  protected readonly series = new Map<string, { values: string[]; state: T }>()

  constructor(
    readonly name: string,
    readonly help: string,
    readonly labelNames: readonly string[],
  ) {
    if (!METRIC_NAME.test(name)) throw new Error(`Invalid metric name: ${name}`)
    for (const label of labelNames) if (!LABEL_NAME.test(label)) throw new Error(`Invalid label name: ${label}`)
  }

  protected entry(labels: Labels | undefined, init: () => T): T {
    const values = this.labelNames.map((name) => String(labels?.[name] ?? ''))
    let key = values.join('\u0000')
    let found = this.series.get(key)
    if (!found && this.series.size >= MAX_SERIES) {
      const overflow = this.labelNames.map(() => 'overflow')
      key = overflow.join('\u0000')
      found = this.series.get(key)
      if (!found) {
        found = { values: overflow, state: init() }
        this.series.set(key, found)
      }
    }
    if (!found) {
      found = { values, state: init() }
      this.series.set(key, found)
    }
    return found.state
  }

  abstract render(): string
}

export class Counter extends LabeledMetric<{ value: number }> {
  inc(labels?: Labels, value = 1): void {
    if (!Number.isFinite(value) || value < 0) return
    this.entry(labels, () => ({ value: 0 })).value += value
  }

  get(labels?: Labels): number {
    const values = this.labelNames.map((name) => String(labels?.[name] ?? ''))
    return this.series.get(values.join('\u0000'))?.state.value ?? 0
  }

  render(): string {
    const lines = [`# HELP ${this.name} ${escapeHelp(this.help)}`, `# TYPE ${this.name} counter`]
    for (const { values, state } of this.series.values()) {
      lines.push(`${this.name}${formatLabels(this.labelNames, values)} ${formatNumber(state.value)}`)
    }
    return lines.join('\n')
  }
}

export class Gauge extends LabeledMetric<{ value: number }> {
  private collector: (() => number) | null = null

  set(value: number, labels?: Labels): void {
    this.entry(labels, () => ({ value: 0 })).value = value
  }

  inc(labels?: Labels, value = 1): void {
    this.entry(labels, () => ({ value: 0 })).value += value
  }

  dec(labels?: Labels, value = 1): void {
    this.entry(labels, () => ({ value: 0 })).value -= value
  }

  get(labels?: Labels): number {
    const values = this.labelNames.map((name) => String(labels?.[name] ?? ''))
    return this.series.get(values.join('\u0000'))?.state.value ?? 0
  }

  /** Read the value when /metrics is scraped (unlabelled gauges only). */
  collect(fn: () => number): this {
    this.collector = fn
    return this
  }

  render(): string {
    if (this.collector) this.set(this.collector())
    const lines = [`# HELP ${this.name} ${escapeHelp(this.help)}`, `# TYPE ${this.name} gauge`]
    for (const { values, state } of this.series.values()) {
      lines.push(`${this.name}${formatLabels(this.labelNames, values)} ${formatNumber(state.value)}`)
    }
    return lines.join('\n')
  }
}

export class Histogram extends LabeledMetric<{ counts: number[]; sum: number; count: number }> {
  readonly buckets: readonly number[]

  constructor(name: string, help: string, labelNames: readonly string[], buckets: readonly number[]) {
    super(name, help, labelNames)
    if (labelNames.includes('le')) throw new Error('Histogram label "le" is reserved')
    this.buckets = [...buckets].sort((a, b) => a - b)
  }

  observe(labels: Labels | undefined, value: number): void {
    if (!Number.isFinite(value)) return
    const state = this.entry(labels, () => ({ counts: this.buckets.map(() => 0), sum: 0, count: 0 }))
    for (let i = 0; i < this.buckets.length; i++) {
      if (value <= (this.buckets[i] as number)) state.counts[i] = (state.counts[i] as number) + 1
    }
    state.sum += value
    state.count += 1
  }

  render(): string {
    const lines = [`# HELP ${this.name} ${escapeHelp(this.help)}`, `# TYPE ${this.name} histogram`]
    for (const { values, state } of this.series.values()) {
      this.buckets.forEach((bound, i) => {
        lines.push(`${this.name}_bucket${formatLabels(this.labelNames, values, ['le', formatNumber(bound)])} ${state.counts[i]}`)
      })
      lines.push(`${this.name}_bucket${formatLabels(this.labelNames, values, ['le', '+Inf'])} ${state.count}`)
      lines.push(`${this.name}_sum${formatLabels(this.labelNames, values)} ${formatNumber(state.sum)}`)
      lines.push(`${this.name}_count${formatLabels(this.labelNames, values)} ${state.count}`)
    }
    return lines.join('\n')
  }
}

export class MetricsRegistry {
  private readonly metrics = new Map<string, Metric>()

  private add<M extends Metric>(metric: M): M {
    if (this.metrics.has(metric.name)) throw new Error(`Metric registered twice: ${metric.name}`)
    this.metrics.set(metric.name, metric)
    return metric
  }

  counter(name: string, help: string, labelNames: readonly string[] = []): Counter {
    return this.add(new Counter(name, help, labelNames))
  }

  gauge(name: string, help: string, labelNames: readonly string[] = []): Gauge {
    return this.add(new Gauge(name, help, labelNames))
  }

  histogram(name: string, help: string, labelNames: readonly string[], buckets: readonly number[]): Histogram {
    return this.add(new Histogram(name, help, labelNames, buckets))
  }

  /** Prometheus text exposition format 0.0.4. */
  render(): string {
    return `${[...this.metrics.values()].map((m) => m.render()).join('\n')}\n`
  }
}

export const PROMETHEUS_CONTENT_TYPE = 'text/plain; version=0.0.4; charset=utf-8'

/** Request duration buckets, 5 ms to 10 s. */
export const HTTP_DURATION_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10] as const

/** The metrics of the HTTP layer, created once per registry. */
export interface HttpMetrics {
  registry: MetricsRegistry
  requestsTotal: Counter
  requestDuration: Histogram
  inFlight: Gauge
  rateLimitRefusals: Counter
  /** Stored answers sent again for a repeated Idempotency-Key, by route id (PLT-13). */
  idempotencyReplays: Counter
  /** 409 answers to an Idempotency-Key, by route id and reason (`idempotency_key_reused`, `idempotency_in_progress`). */
  idempotencyConflicts: Counter
  /** Sign-ins by outcome: `succeeded` or the `/sign-in?error=` code (PLT-03). */
  authSignIns: Counter
  /** Active sessions, sampled every minute by the api role (PLT-03). */
  authSessionsActive: Gauge
  /** Time the sign-in callback spends itself, without the provider's answers (PLT-03). */
  authCallbackDuration: Histogram
  /** Decisions of `authorize()`, by action and `allowed` (`true` or `false`) (PLT-04). */
  authzDecisions: Counter
  /** Decryptions of organisation data (secrets, workspace keys, encryptForOrg values), by outcome (PLT-09). */
  secretsDecrypt: Counter
  /** When a key rotation last succeeded, by kind (`signing`), in seconds since the epoch (PLT-09). */
  keysRotationLastSuccess: Gauge
  /** GitHub webhook deliveries, by event and outcome: on receipt `accepted`, `duplicate`, `requeued`, `signature_invalid`, `bad_request`; when the job ends `done`, `ignored`, `failed`, `dead` (PLT-05). */
  githubWebhooks: Counter
  /** Calls to GitHub's API, by endpoint id and status (`error` for no answer) (PLT-05). */
  githubApiRequests: Counter
  /** `x-ratelimit-remaining` of GitHub's last answer, by installation (GitHub's id; `app` for App JWT calls) (PLT-05). */
  githubRateLimitRemaining: Gauge
  /** Installation tokens handed out, by permission set and whether the cache had it (PLT-05). */
  githubTokensIssued: Counter
  /** Workspaces in state `running`, by resource class, set by every reconciler pass (PLT-07). */
  runnersRunning: Gauge
  /** Seconds from a workspace's first runner instance to `running` (PLT-07). */
  runnerStartSeconds: Histogram
  /** Seconds from a wake (or crash restart) to `running` (PLT-07). */
  runnerWakeSeconds: Histogram
  /** Workspaces that ended `failed`, by reason (`start_timeout`, `crash_loop`, `provider_error`, `quota`) (PLT-07). */
  runnerFailures: Counter
  /** Crash restarts of runners (PLT-07). */
  runnerRestarts: Counter
  /** Runners removed by the orphan clean-up (PLT-07). */
  runnerOrphansRemoved: Counter
  /** Runner provider calls that threw, by method (PLT-07). */
  runnerProviderErrors: Counter
  /** `specs_limit_reached_total{limit}` (SPC-01). */
  specsLimitReached: Counter
  /** `specs_activity_jobs_enqueued_total{subscriber}` (SPC-01): `onSpecsActivity` jobs enqueued by changes. */
  specsActivityJobsEnqueued: Counter
  /** SPC-02, live co-editing of this instance: open sockets, open rooms, refused updates, closes and the group commit. */
  specsCollabConnections: Gauge
  specsCollabRooms: Gauge
  specsCollabRejected: Counter
  specsCollabCloses: Counter
  specsCollabPersistLatency: Histogram
  specsCollabPersistFailures: Counter
  residentMemory: Gauge
}

/** Buckets of the co-editing latencies, in milliseconds (SPC-02). */
export const COLLAB_LATENCY_BUCKETS_MS = [5, 10, 25, 50, 100, 200, 300, 500, 1000, 2000, 5000] as const

/** Buckets of runner start and wake times, in seconds. */
export const RUNNER_START_BUCKETS = [1, 2, 5, 10, 20, 30, 45, 60, 90, 120, 180, 300] as const

export function createHttpMetrics(registry = new MetricsRegistry()): HttpMetrics {
  return {
    registry,
    requestsTotal: registry.counter('http_requests_total', 'HTTP requests answered, by route id, method and status.', ['route', 'method', 'status']),
    requestDuration: registry.histogram(
      'http_request_duration_seconds',
      'Time to answer an HTTP request, by route id and method.',
      ['route', 'method'],
      HTTP_DURATION_BUCKETS,
    ),
    inFlight: registry.gauge('http_requests_in_flight', 'HTTP requests being handled now.'),
    rateLimitRefusals: registry.counter('rate_limit_refusals_total', 'Requests refused with 429 by a rate limit, by route id.', ['route']),
    idempotencyReplays: registry.counter('idempotency_replays_total', 'Stored answers replayed for a repeated Idempotency-Key, by route id.', ['route']),
    idempotencyConflicts: registry.counter('idempotency_conflicts_total', 'Requests refused with 409 for an Idempotency-Key, by route id and reason.', ['route', 'reason']),
    authSignIns: registry.counter('auth_sign_in_total', 'Sign-ins by outcome: succeeded, or the /sign-in?error= code.', ['outcome']),
    authSessionsActive: registry.gauge('auth_sessions_active', 'Active sessions (not revoked, not expired), sampled every minute.'),
    authCallbackDuration: registry.histogram(
      'auth_callback_duration_seconds',
      "Time the sign-in callback spends itself, without the identity provider's answers.",
      [],
      HTTP_DURATION_BUCKETS,
    ),
    authzDecisions: registry.counter('authz_decisions_total', 'Decisions of authorize(), by action and whether it allowed it.', ['action', 'allowed']),
    secretsDecrypt: registry.counter('secrets_decrypt_total', 'Decryptions of organisation secrets and keys, by outcome (success or failure).', ['outcome']),
    keysRotationLastSuccess: registry.gauge('keys_rotation_last_success_timestamp', 'When the newest signing key was created (kind signing), in seconds since the epoch.', ['kind']),
    githubWebhooks: registry.counter('github_webhooks_total', 'GitHub webhook deliveries, by event and outcome.', ['event', 'outcome']),
    githubApiRequests: registry.counter('github_api_requests_total', "Calls to GitHub's API, by endpoint id and status.", ['endpoint', 'status']),
    githubRateLimitRemaining: registry.gauge('github_rate_limit_remaining', "GitHub's x-ratelimit-remaining after the last call, by installation.", ['installation']),
    githubTokensIssued: registry.counter('github_tokens_issued_total', 'GitHub installation tokens handed out, by permission set and cache.', ['permission_set', 'cached']),
    runnersRunning: registry.gauge('runners_running', 'Workspaces whose runner is running, by resource class (set by every reconciler pass).', ['resource_class']),
    runnerStartSeconds: registry.histogram('runner_start_seconds', "Seconds from a workspace's first runner instance to running.", [], RUNNER_START_BUCKETS),
    runnerWakeSeconds: registry.histogram('runner_wake_seconds', 'Seconds from a wake or crash restart to running.', [], RUNNER_START_BUCKETS),
    runnerFailures: registry.counter('runner_failures_total', 'Workspaces that ended failed, by reason.', ['reason']),
    runnerRestarts: registry.counter('runner_restarts_total', 'Crash restarts of runners.'),
    runnerOrphansRemoved: registry.counter('runner_orphans_removed_total', 'Runners removed by the orphan clean-up.'),
    runnerProviderErrors: registry.counter('runner_provider_errors_total', 'Runner provider calls that threw, by method.', ['method']),
    specsLimitReached: registry.counter('specs_limit_reached_total', 'Specs changes refused with 422 limit_reached, by limit (SPC-01).', ['limit']),
    specsActivityJobsEnqueued: registry.counter('specs_activity_jobs_enqueued_total', 'Specs activity subscriber jobs enqueued, by subscriber (SPC-01).', ['subscriber']),
    specsCollabConnections: registry.gauge('specs_collab_connections', 'Open collaboration sockets of this instance (SPC-02).'),
    specsCollabRooms: registry.gauge('specs_collab_rooms_open', 'Documents with a room on this instance (SPC-02).'),
    specsCollabRejected: registry.counter('specs_collab_rejected_total', 'Updates refused by the collaboration service, by reason (read_only, schema, too_large, rate, locked, malformed).', ['reason']),
    specsCollabCloses: registry.counter('specs_collab_closes_total', 'Collaboration sockets closed by the server, by close code.', ['code']),
    specsCollabPersistLatency: registry.histogram('specs_collab_persist_latency_ms', 'Time of one group commit of a room, in milliseconds.', [], COLLAB_LATENCY_BUCKETS_MS),
    specsCollabPersistFailures: registry.counter('specs_collab_persist_failures_total', 'Group commits that failed and were kept for the next tick.'),
    residentMemory: registry.gauge('process_resident_memory_bytes', 'Resident memory of the process in bytes.').collect(() => process.memoryUsage().rss),
  }
}

/** The method label: the five route methods plus HEAD and OPTIONS; anything else is OTHER. */
export function methodLabel(method: string): string {
  const m = method.toUpperCase()
  return ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(m) ? m : 'OTHER'
}
