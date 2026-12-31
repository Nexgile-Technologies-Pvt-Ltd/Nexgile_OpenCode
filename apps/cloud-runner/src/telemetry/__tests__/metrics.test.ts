/**
 * RUN-12 step 5: the catalogue, the bounded labels, the registry's OTLP output, the cgroup readers, and one assertion
 * per metric that an earlier runner issue named (counted where its event is logged).
 */
import { describe, expect, it } from 'bun:test'
import { randomUUID } from 'node:crypto'
import type { OtlpGaugeMetric, OtlpHistogramMetric, OtlpMetric, OtlpSumMetric } from '@nexgile/shared/telemetry/otlp'
import { logEvent, setLogWriters } from '../../log.ts'
import { incrementCounter, resetMetrics, setGauge } from '../../runner-metrics.ts'
import {
  channelGroupOf,
  channelGroups,
  EVENT_METRICS,
  labelValue,
  MAX_SERIES_PER_METRIC,
  METRICS,
  MetricsRegistry,
  observeLogEvent,
  readCgroupNumber,
  readOomKills,
  registerProcessMetrics,
  setMetricsRegistry,
  startEventLoopLag,
  type MetricDef,
  type MetricName,
} from '../metrics.ts'

const byName = (metrics: OtlpMetric[], name: string) => metrics.find(m => m.name === name)

/** Every label value of every series the registry would export. */
function allLabelValues(registry: MetricsRegistry): string[] {
  return registry.collect().flatMap(m => m.points.flatMap(p => Object.values(p.attributes).map(String)))
}

describe('the catalogue', () => {
  it('a unit Prometheus would add a suffix for has that suffix in the name already (the name is the same in the backend)', () => {
    const SUFFIX: Record<string, string> = { s: '_seconds', By: '_bytes', '1': '_ratio' }
    for (const [name, def] of Object.entries(METRICS)) {
      const suffix = SUFFIX[def.unit]
      if (suffix) expect([name, name.replace(/_total$/, '').endsWith(suffix)]).toEqual([name, true])
      else expect([name, /^\{[a-z_]+\}$/.test(def.unit)]).toEqual([name, true])
    }
    for (const name of ['runner_up', 'runner_ready', 'runner_busy', 'runner_credentials_locked']) expect(METRICS[name as keyof typeof METRICS].unit).toBe('{state}')
  })

  it('names durations in seconds with unit s, counters _total, and gives every metric help and a unit', () => {
    for (const [name, def] of Object.entries(METRICS) as Array<[string, MetricDef]>) {
      expect(def.help.length, name).toBeGreaterThan(5)
      expect(def.unit.length, name).toBeGreaterThan(0)
      if (name.endsWith('_seconds')) expect(def.unit, name).toBe('s')
      if (def.kind === 'counter') expect(name.endsWith('_total'), name).toBe(true)
      if (def.kind === 'histogram') expect((def.buckets ?? []).length, name).toBeGreaterThan(0)
      expect(name.startsWith('runner_'), name).toBe(true)
    }
  })

  it('has the metrics of step 5 and the ones RUN-03, RUN-04, RUN-06, RUN-07 and RUN-09 named', () => {
    const names = Object.keys(METRICS)
    for (const name of [
      'runner_up', 'runner_ready', 'runner_start_seconds', 'runner_rpc_requests_total', 'runner_rpc_duration_seconds', 'runner_ws_clients',
      'runner_rpc_refused_total', 'runner_sessions_processing', 'runner_turns_total', 'runner_turn_seconds', 'runner_threads',
      'runner_process_resident_bytes', 'runner_heap_used_bytes', 'runner_event_loop_lag_seconds', 'runner_cgroup_memory_bytes', 'runner_oom_kills_total',
      'runner_disk_used_ratio', 'runner_log_lines_dropped_total', 'runner_telemetry_dropped_total', 'runner_unhandled_rejections_total', 'runner_usage_events_dropped_total',
      'runner_github_token_refresh_total', 'runner_git_credential_requests_total', 'runner_clone_seconds', 'runner_clone_total',
      'runner_gitlab_requests_total', 'runner_gitlab_request_seconds', 'runner_azure_devops_requests_total', 'runner_azure_devops_request_seconds',
      'runner_bitbucket_requests_total', 'runner_bitbucket_request_seconds',
      'runner_volume_claim_total', 'runner_data_key_fetch_seconds', 'runner_credentials_locked',
      'runner_browser_calls_total', 'runner_browser_call_seconds', 'runner_browser_crashes_total', 'runner_browser_live_sessions', 'runner_browser_refused_total',
      'runner_egress_decisions_total', 'runner_egress_bytes_total', 'runner_egress_open_tunnels',
      'runner_busy', 'runner_idle_stop_total', 'runner_auto_resume_total', 'runner_schedule_missed_total', 'runner_wake_seconds', 'runner_heartbeat_failures_total',
      'runner_browser_watchers', 'runner_browser_frames_sent_total', 'runner_browser_frames_dropped_total', 'runner_browser_input_total', 'runner_browser_takeovers_total',
      'runner_browser_secret_types_total', 'runner_browser_signin_restores_total', 'runner_browser_recordings_total',
      'runner_terminals', 'runner_terminal_output_dropped_bytes_total', 'runner_dev_servers_started_total', 'runner_pty_host_restarts_total',
    ]) expect(names).toContain(name)
  })

  it('allows no label key that could hold a session, thread, user or repository', () => {
    for (const [name, def] of Object.entries(METRICS) as Array<[string, MetricDef]>) {
      for (const [key, allowed] of Object.entries(def.labels ?? {})) {
        // A class from a fixed list is not a path (RUN-16's `path_class`: proc, sys, run, config, volume, home)
        if (/_class$/.test(key) && Array.isArray(allowed)) continue
        expect(key, name).not.toMatch(/session|thread|user|repo|workspace|sub|path|url|host/i)
      }
    }
  })
})

describe('labels', () => {
  const rpc = METRICS.runner_rpc_requests_total as MetricDef
  it('keeps code-shaped values and turns anything id-shaped or unknown into other', () => {
    expect(labelValue(rpc, 'code', 'OK')).toBe('OK')
    expect(labelValue(rpc, 'code', 'FORBIDDEN_ROLE')).toBe('FORBIDDEN_ROLE')
    for (const bad of [randomUUID(), 'acme/app', 'user@example.com', '0123456789abcdef0123', 'sess 1', '', 42, undefined, '1234567', 'a'.repeat(60)]) {
      expect(labelValue(rpc, 'code', bad)).toBe('other')
    }
    expect(labelValue(METRICS.runner_turns_total as MetricDef, 'backend', 'pi')).toBe('pi')
    expect(labelValue(METRICS.runner_turns_total as MetricDef, 'backend', 'gpt')).toBe('other')
    expect(labelValue(rpc, 'not_a_key', 'x')).toBe('other')
  })

  it('keeps at most 128 label sets a metric; the rest count under every label other', () => {
    const m = new MetricsRegistry()
    for (let i = 0; i < MAX_SERIES_PER_METRIC + 50; i++) m.inc('runner_rpc_requests_total', { channel_group: `ns${String.fromCharCode(97 + (i % 26))}${Math.floor(i / 26)}x`, code: 'OK' })
    const points = (byName(m.collect(), 'runner_rpc_requests_total') as OtlpSumMetric).points
    expect(points.length).toBe(MAX_SERIES_PER_METRIC + 1)
    expect(points.find(p => p.attributes.channel_group === 'other' && p.attributes.code === 'other')!.value).toBe(50)
  })

  it('after a burst of requests and events carrying ids, no exported label value is a session, thread, user id or repository', () => {
    const m = new MetricsRegistry()
    setMetricsRegistry(m)
    const restore = setLogWriters({ info: () => {}, warn: () => {}, error: () => {} })
    try {
      for (let i = 0; i < 200; i++) {
        const id = randomUUID()
        m.inc('runner_rpc_requests_total', { channel_group: channelGroupOf(`sessions:${id}`, new Set(['sessions'])), code: i % 2 ? 'OK' : id })
        m.observe('runner_rpc_duration_seconds', { channel_group: id }, 0.01)
        m.inc('runner_turns_total', { backend: id, outcome: 'ok' })
        logEvent('github.checkout', { repository: `acme/${id}`, action: 'clone', result: 'ok', seconds: 1.5 })
        logEvent('git.credential_request', { op: 'get', repository: `acme/${id}`, result: id })
        logEvent('rpc.refused', { channel: `x:${id}`, code: id, sub: id })
      }
    } finally {
      restore()
      setMetricsRegistry(null)
    }
    const values = allLabelValues(m)
    expect(values.length).toBeGreaterThan(0)
    for (const value of values) {
      expect(value).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/)
      expect(value).not.toContain('/')
      expect(value).not.toContain('acme')
    }
  })
})

describe('the registry', () => {
  it('exports counters as cumulative monotonic sums from its start, histograms with per-bucket counts, gauges now', () => {
    let now = 1_000_000
    const m = new MetricsRegistry(() => now)
    m.inc('runner_rpc_requests_total', { channel_group: 'sessions', code: 'OK' })
    m.inc('runner_rpc_requests_total', { channel_group: 'sessions', code: 'OK' }, 2)
    m.inc('runner_rpc_requests_total', { channel_group: 'sessions', code: 'OK' }, -5)
    for (const v of [0.0005, 0.003, 0.3, 120]) m.observe('runner_rpc_duration_seconds', { channel_group: 'sessions' }, v)
    m.set('runner_ws_clients', undefined, 3)
    now += 15_000
    const out = m.collect()
    const sum = byName(out, 'runner_rpc_requests_total') as OtlpSumMetric
    expect(sum).toMatchObject({ kind: 'sum', temporality: 2, monotonic: true })
    expect(sum.points[0]!.value).toBe(3)
    expect(sum.points[0]!.startTimeUnixNano).toBe(1_000_000n * 1_000_000n)
    expect(sum.points[0]!.timeUnixNano).toBe(1_015_000n * 1_000_000n)
    const h = byName(out, 'runner_rpc_duration_seconds') as OtlpHistogramMetric
    const point = h.points[0]!
    expect(point.count).toBe(4)
    expect(point.bucketCounts.reduce((a, b) => a + b, 0)).toBe(4)
    expect(point.bucketCounts.length).toBe(point.explicitBounds.length + 1)
    expect(point.bucketCounts[0]).toBe(1) // <= 0.001
    expect(point.bucketCounts.at(-1)).toBe(1) // > 60
    expect(point).toMatchObject({ min: 0.0005, max: 120 })
    expect((byName(out, 'runner_ws_clients') as OtlpGaugeMetric).points[0]!.value).toBe(3)
    // Cumulative: the next export carries the totals again
    m.inc('runner_rpc_requests_total', { channel_group: 'sessions', code: 'OK' })
    expect((byName(m.collect(), 'runner_rpc_requests_total') as OtlpSumMetric).points[0]!.value).toBe(4)
  })

  it('a gauge source that answers null, NaN or throws is left out (never 0); a list gives one point per label set', () => {
    const m = new MetricsRegistry()
    m.gauge('runner_cgroup_memory_bytes', () => null)
    m.gauge('runner_heap_used_bytes', () => Number.NaN)
    m.gauge('runner_event_loop_lag_seconds', () => { throw new Error('gone') })
    m.gauge('runner_disk_used_ratio', () => [{ labels: { mount: '/data' }, value: 0.5 }, { labels: { mount: '/tmp' }, value: null }])
    const out = m.collect()
    expect(byName(out, 'runner_cgroup_memory_bytes')).toBeUndefined()
    expect(byName(out, 'runner_heap_used_bytes')).toBeUndefined()
    expect(byName(out, 'runner_event_loop_lag_seconds')).toBeUndefined()
    expect((byName(out, 'runner_disk_used_ratio') as OtlpGaugeMetric).points.map(p => [p.attributes.mount, p.value])).toEqual([['/data', 0.5]])
  })

  it('setTotal never goes back; setHistogram takes another component\'s totals; a wrong kind is ignored', () => {
    const m = new MetricsRegistry()
    m.setTotal('runner_oom_kills_total', undefined, 3)
    m.setTotal('runner_oom_kills_total', undefined, 1)
    expect(m.value('runner_oom_kills_total')).toBe(3)
    const buckets = new Array((METRICS.runner_browser_call_seconds.buckets.length) + 1).fill(0)
    buckets[2] = 4
    m.setHistogram('runner_browser_call_seconds', { method: 'navigate' }, { count: 4, sum: 0.8, buckets })
    expect(m.value('runner_browser_call_seconds', { method: 'navigate' })).toBe(4)
    m.setHistogram('runner_browser_call_seconds', { method: 'navigate' }, { count: 9, sum: 1, buckets: [1, 2] })
    expect(m.value('runner_browser_call_seconds', { method: 'navigate' })).toBe(4)
    m.inc('runner_ws_clients' as MetricName)
    m.set('runner_up_missing' as MetricName, undefined, 1)
    expect(m.value('runner_ws_clients')).toBeUndefined()
  })
})

describe('the process and its cgroup', () => {
  const files = (map: Record<string, string>) => (path: string) => {
    if (!(path in map)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
    return map[path]!
  }

  it('reads memory.current and memory.events, and leaves the metric out on a cgroup v1 host, garbage or max', () => {
    expect(readCgroupNumber('/c/memory.current', files({ '/c/memory.current': '123456\n' }))).toBe(123456)
    expect(readCgroupNumber('/c/memory.current', files({}))).toBeNull()
    expect(readCgroupNumber('/c/memory.current', files({ '/c/memory.current': 'max\n' }))).toBeNull()
    expect(readCgroupNumber('/c/memory.current', files({ '/c/memory.current': 'garbage' }))).toBeNull()
    expect(readOomKills('/c/memory.events', files({ '/c/memory.events': 'low 0\nhigh 0\nmax 4\noom 2\noom_kill 2\n' }))).toBe(2)
    expect(readOomKills('/c/memory.events', files({ '/c/memory.events': 'low 0\n' }))).toBeNull()
    expect(readOomKills('/c/memory.events', files({}))).toBeNull()
  })

  it('registerProcessMetrics: up, memory, cgroup memory and the kernel OOM count', () => {
    const m = new MetricsRegistry()
    const stop = registerProcessMetrics(m, {
      cgroupRoot: '/c',
      read: files({ '/c/memory.current': '2048', '/c/memory.events': 'oom_kill 5\n' }),
      memoryUsage: () => ({ rss: 1000, heapUsed: 500 }),
    })
    try {
      const out = m.collect()
      const value = (name: string) => (byName(out, name) as OtlpGaugeMetric | OtlpSumMetric | undefined)?.points[0]?.value
      expect(value('runner_up')).toBe(1)
      expect(value('runner_process_resident_bytes')).toBe(1000)
      expect(value('runner_heap_used_bytes')).toBe(500)
      expect(value('runner_cgroup_memory_bytes')).toBe(2048)
      expect(value('runner_oom_kills_total')).toBe(5)
      expect(value('runner_event_loop_lag_seconds')).toBeGreaterThanOrEqual(0)
    } finally {
      stop()
    }
  })

  it('the event loop lag sees a blocked loop', async () => {
    const lag = startEventLoopLag(20)
    try {
      await Bun.sleep(30)
      const until = performance.now() + 120
      while (performance.now() < until) { /* block the loop */ }
      await Bun.sleep(40)
      expect(lag.read()).toBeGreaterThan(0.05)
      expect(lag.read()).toBeLessThan(0.05)
    } finally {
      lag.stop()
    }
  })
})

describe('channel groups', () => {
  it('the namespace of a channel the runner knows, other otherwise; at most 96 namespaces', () => {
    const known = channelGroups(['sessions:sendMessage', 'LLM_Connection:list', 'bad name:x', 'test:echo'])
    expect([...known].sort()).toEqual(['LLM_Connection', 'sessions', 'test'])
    expect(channelGroupOf('sessions:getMessages', known)).toBe('sessions')
    expect(channelGroupOf('unknown:thing', known)).toBe('other')
    expect(channelGroupOf('noColon', known)).toBe('other')
    expect(channelGroups(Array.from({ length: 200 }, (_, i) => `ns${i}:x`)).size).toBe(96)
  })
})

describe('the events earlier issues log, as their metrics', () => {
  function counted(event: string, fields: Record<string, unknown>): MetricsRegistry {
    const m = new MetricsRegistry()
    setMetricsRegistry(m)
    try {
      observeLogEvent(event, fields)
    } finally {
      setMetricsRegistry(null)
    }
    return m
  }

  it('maps only events that have a metric', () => {
    expect(Object.keys(EVENT_METRICS).sort()).toEqual(['artifact.job', 'azure_devops.request', 'bitbucket.request', 'code_graph.build', 'code_index.refresh', 'credentials.locked', 'credentials.protector', 'data_key.fetch', 'debug.session', 'dev_server.start', 'egress.closed', 'egress.decision', 'git.credential_request', 'github.checkout', 'github.token_refresh', 'gitlab.request', 'lsp.server_state', 'org_ai_settings.apply', 'org_ai_settings.restore', 'port_router.connect', 'preview.call', 'provider.endpoint_refused', 'provider.setup', 'provider.signin', 'pty_host.started', 'rpc.refused', 'runner.features', 'runner.handshake', 'source.signin', 'trust.record_mismatch', 'volume.claim'])
    expect(() => counted('runner.start', {})).not.toThrow()
  })

  it('WEB-17 runner_org_ai_settings_apply_total{result} and runner_org_ai_settings_version', () => {
    const ok = counted('org_ai_settings.apply', { result: 'ok', settings_version: 7, previous: 6 })
    expect([ok.value('runner_org_ai_settings_apply_total', { result: 'ok' }), ok.value('runner_org_ai_settings_version')]).toEqual([1, 7])
    // A failed apply is counted and leaves the version gauge alone
    const failed = counted('org_ai_settings.apply', { result: 'failed', settings_version: 8, previous: 7, error: 'x' })
    expect([failed.value('runner_org_ai_settings_apply_total', { result: 'failed' }), failed.value('runner_org_ai_settings_version')]).toEqual([1, undefined])
    expect(counted('org_ai_settings.apply', { result: 'somewhere/else' }).value('runner_org_ai_settings_apply_total', { result: 'other' })).toBe(1)
    // A restart sets the gauge to the kept version before any fetch
    expect(counted('org_ai_settings.restore', { settings_version: 4, connections: 1 }).value('runner_org_ai_settings_version')).toBe(4)
  })
  it('SHW-1 runner_preview_calls_total{kind,result}', () => {
    expect(counted('preview.call', { kind: 'http', result: 'app', ms: 3 }).value('runner_preview_calls_total', { kind: 'http', result: 'app' })).toBe(1)
  })
  it('WEB-16 runner_source_oauth_total{step,result}', () => {
    expect(counted('source.signin', { step: 'start', sourceSlug: 'docs', flowId: 'f-1', result: 'recorded', sub: randomUUID() }).value('runner_source_oauth_total', { step: 'start', result: 'recorded' })).toBe(1)
    expect(counted('source.signin', { step: 'complete', sourceSlug: 'docs', flowId: 'f-1', result: 'token_exchange_failed', providerError: 'invalid_grant' }).value('runner_source_oauth_total', { step: 'complete', result: 'token_exchange_failed' })).toBe(1)
    // A step outside the two is other, never a free text
    expect(counted('source.signin', { step: 'somewhere/else', result: 'ok' }).value('runner_source_oauth_total', { step: 'other', result: 'ok' })).toBe(1)
  })
  it('OPS-04 runner_handshakes_total{result,reason} from RUN-01\'s runner.handshake lines', () => {
    expect(counted('runner.handshake', { result: 'refused', reason: 'signature', kid: 'unknown', ms: 1 }).value('runner_handshakes_total', { result: 'refused', reason: 'signature' })).toBe(1)
    expect(counted('runner.handshake', { result: 'refused', reason: 'issuer', ms: 1 }).value('runner_handshakes_total', { result: 'refused', reason: 'issuer' })).toBe(1)
    // An accepted handshake has no reason; its subject never becomes a label
    const ok = counted('runner.handshake', { result: 'accepted', kind: 'person', sub: randomUUID(), jti: randomUUID(), ms: 2 })
    expect(ok.value('runner_handshakes_total', { result: 'accepted', reason: 'none' })).toBe(1)
    expect(counted('runner.handshake', { result: 'refused', reason: 'made/up' }).value('runner_handshakes_total', { result: 'refused', reason: 'other' })).toBe(1)
  })
  it('OPS-04 runner_trust_record_mismatches_total{reason} from RUN-05\'s trust.record_mismatch lines', () => {
    expect(counted('trust.record_mismatch', { file: 'cloud-trust.json', reason: 'unreadable', effect: 'x' }).value('runner_trust_record_mismatches_total', { reason: 'unreadable' })).toBe(1)
    expect(counted('trust.record_mismatch', { repository: 'acme/app', path: '/data/w', had: 'x', effect: 'y' }).value('runner_trust_record_mismatches_total', { reason: 'mismatch' })).toBe(1)
  })
  it('OPS-04 runner_tasks_start_off from runner.features (the missed-schedule alert waits while the switch is off)', () => {
    expect(counted('runner.features', { disabled: ['cloud.browser_tool', 'cloud.tasks.start'], before: [] }).value('runner_tasks_start_off')).toBe(1)
    expect(counted('runner.features', { disabled: [], before: ['cloud.tasks.start'] }).value('runner_tasks_start_off')).toBe(0)
    expect(counted('runner.features', { disabled: ['cloud.browser_tool'], before: [] }).value('runner_tasks_start_off')).toBe(0)
  })
  it('RUN-10 runner_rpc_refused_total{code}', () => {
    expect(counted('rpc.refused', { channel: 'x:y', code: 'FORBIDDEN_ROLE', sub: randomUUID() }).value('runner_rpc_refused_total', { code: 'FORBIDDEN_ROLE' })).toBe(1)
  })
  it('RUN-03 runner_github_token_refresh_total{result}', () => {
    expect(counted('github.token_refresh', { result: 'error', reason: 'x' }).value('runner_github_token_refresh_total', { result: 'error' })).toBe(1)
  })
  it('RUN-03 runner_git_credential_requests_total{result}', () => {
    expect(counted('git.credential_request', { op: 'get', result: 'unavailable', repository: 'acme/app' }).value('runner_git_credential_requests_total', { result: 'unavailable' })).toBe(1)
  })
  it('RUN-03 runner_clone_total{result} and runner_clone_seconds (clones only, not fetches)', () => {
    const m = counted('github.checkout', { repository: 'acme/app', action: 'clone', result: 'ok', seconds: 2.5 })
    expect(m.value('runner_clone_total', { result: 'ok' })).toBe(1)
    expect(m.value('runner_clone_seconds')).toBe(1)
    expect(counted('github.checkout', { action: 'fetch', result: 'ok', seconds: 1 }).value('runner_clone_total', { result: 'ok' })).toBeUndefined()
  })
  it('RPO-3.3 runner_azure_devops_requests_total{op,result} and runner_azure_devops_request_seconds (every try), beside GitLab\'s', () => {
    const m = counted('azure_devops.request', { op: 'pr_create', host: 'dev.azure.com', status: 201, seconds: 0.4, attempt: 1, result: 'ok' })
    expect(m.value('runner_azure_devops_requests_total', { op: 'pr_create', result: 'ok' })).toBe(1)
    expect(m.value('runner_azure_devops_request_seconds')).toBe(1)
    expect(m.value('runner_gitlab_request_seconds') ?? 0).toBe(0)
    expect(counted('azure_devops.request', { op: 'pr_policies', status: 429, result: 'rate_limited' }).value('runner_azure_devops_requests_total', { op: 'pr_policies', result: 'rate_limited' })).toBe(1)
    // a name of the customer's never becomes a label
    expect(counted('azure_devops.request', { op: '/Contoso/Shop', status: 200, result: 'ok' }).value('runner_azure_devops_requests_total', { op: 'other', result: 'ok' })).toBe(1)
  })

  it('RPO-4 runner_bitbucket_requests_total{op,result} and runner_bitbucket_request_seconds (every try)', () => {
    const m = counted('bitbucket.request', { op: 'pr_checks', host: 'api.bitbucket.org', status: 429, seconds: 0.4, attempt: 1, result: 'rate_limited' })
    expect(m.value('runner_bitbucket_requests_total', { op: 'pr_checks', result: 'rate_limited' })).toBe(1)
    expect(m.value('runner_bitbucket_request_seconds')).toBe(1)
    expect(m.value('runner_azure_devops_request_seconds') ?? 0).toBe(0)
    expect(counted('bitbucket.request', { op: '/contoso/shop', status: 200, result: 'ok' }).value('runner_bitbucket_requests_total', { op: 'other', result: 'ok' })).toBe(1)
  })

  it('RUN-19 runner_gitlab_requests_total{op,result} and runner_gitlab_request_seconds (every try)', () => {
    const m = counted('gitlab.request', { op: 'current_user', host: 'gitlab.example.com', status: 200, seconds: 0.2, attempt: 1, result: 'ok' })
    expect(m.value('runner_gitlab_requests_total', { op: 'current_user', result: 'ok' })).toBe(1)
    expect(m.value('runner_gitlab_request_seconds')).toBe(1)
    expect(counted('gitlab.request', { op: 'merge', status: 429, seconds: 0.1, attempt: 2, result: 'rate_limited' }).value('runner_gitlab_requests_total', { op: 'merge', result: 'rate_limited' })).toBe(1)
    // A result outside the list is other; an operation name that is not a code is other too, never a path
    expect(counted('gitlab.request', { op: 'merge', status: 418, result: 'teapot' }).value('runner_gitlab_requests_total', { op: 'merge', result: 'other' })).toBe(1)
    expect(counted('gitlab.request', { op: '/projects/acme%2Fapi', status: 200, result: 'ok' }).value('runner_gitlab_requests_total', { op: 'other', result: 'ok' })).toBe(1)
  })
  it('RUN-07 runner_dev_servers_started_total{result}', () => {
    for (const result of ['started', 'reused', 'refused', 'error']) {
      expect(counted('dev_server.start', { sessionId: randomUUID(), result }).value('runner_dev_servers_started_total', { result })).toBe(1)
    }
    expect(counted('dev_server.start', { result: 'somewhere/else' }).value('runner_dev_servers_started_total', { result: 'other' })).toBe(1)
  })
  it('RUN-17 runner_port_router_connects_total{result} and runner_port_router_connect_seconds, from the debug line of each attempt', () => {
    for (const result of ['ok', 'no_listener', 'timeout', 'limit']) {
      const m = counted('port_router.connect', { port: 5173, result, ms: 3, asked: 1 })
      expect(m.value('runner_port_router_connects_total', { result })).toBe(1)
      expect(m.value('runner_port_router_connect_seconds')).toBe(1)
    }
    expect(counted('port_router.connect', { port: 1, result: 'something/else' }).value('runner_port_router_connects_total', { result: 'other' })).toBe(1)
    // A refusal for another origin never asks the router: counted, not timed
    const origin = counted('port_router.connect', { port: 5173, result: 'origin' })
    expect(origin.value('runner_port_router_connects_total', { result: 'origin' })).toBe(1)
    expect(origin.value('runner_port_router_connect_seconds')).toBeUndefined()
    // A refusal's log line is not a second count
    expect(counted('port_router.refused', { port: 5173, reason: 'origin' }).value('runner_port_router_connects_total', { result: 'ok' })).toBeUndefined()
  })
  it('RUN-07 runner_pty_host_restarts_total: a host started again after one exited, not the first', () => {
    expect(counted('pty_host.started', { pid: 10, node: 'v22.12.0', restarts: 0 }).value('runner_pty_host_restarts_total')).toBeUndefined()
    expect(counted('pty_host.started', { pid: 11, node: 'v22.12.0', restarts: 2 }).value('runner_pty_host_restarts_total')).toBe(1)
  })
  it('RUN-15 runner_artifact_jobs_total{kind,result} and runner_artifact_job_seconds{kind}', () => {
    const m = counted('artifact.job', { kind: 'export', type: 'html', format: 'pdf', result: 'ok', seconds: 0.7 })
    expect(m.value('runner_artifact_jobs_total', { kind: 'export', result: 'ok' })).toBe(1)
    expect(m.value('runner_artifact_job_seconds', { kind: 'export' })).toBe(1)
    // A poster dropped from the queue is counted, not timed
    const dropped = counted('artifact.job', { kind: 'thumbnail', result: 'dropped', reason: 'queue_full' })
    expect(dropped.value('runner_artifact_jobs_total', { kind: 'thumbnail', result: 'dropped' })).toBe(1)
    expect(dropped.value('runner_artifact_job_seconds', { kind: 'thumbnail' })).toBeUndefined()
    expect(counted('artifact.job', { kind: 'render_check', result: 'somewhere/else' }).value('runner_artifact_jobs_total', { kind: 'render_check', result: 'other' })).toBe(1)
  })
  it('RUN-13 runner_lsp_restarts_total{language}: a start after a failure, not a first start or another state', () => {
    expect(counted('lsp.server_state', { language: 'typescript', state: 'starting', rootHash: 'a1b2c3d4e5f6' }).value('runner_lsp_restarts_total', { language: 'typescript' })).toBeUndefined()
    expect(counted('lsp.server_state', { language: 'typescript', state: 'error', reason: 'exited_code_134', rootHash: 'a1b2c3d4e5f6' }).value('runner_lsp_restarts_total', { language: 'typescript' })).toBeUndefined()
    expect(counted('lsp.server_state', { language: 'python', state: 'starting', rootHash: 'a1b2c3d4e5f6', restart: true }).value('runner_lsp_restarts_total', { language: 'python' })).toBe(1)
    // A language outside the three is other, never a server id or a path
    expect(counted('lsp.server_state', { language: '/data/ws/repo', state: 'starting', restart: true }).value('runner_lsp_restarts_total', { language: 'other' })).toBe(1)
  })
  it('RUN-13 runner_debug_sessions_total{type,result}', () => {
    for (const result of ['started', 'failed', 'refused', 'ended', 'stopped_unattended']) {
      expect(counted('debug.session', { type: 'node', result, seconds: 3 }).value('runner_debug_sessions_total', { type: 'node', result })).toBe(1)
    }
    expect(counted('debug.session', { type: 'python', result: 'started' }).value('runner_debug_sessions_total', { type: 'python', result: 'started' })).toBe(1)
    expect(counted('debug.session', { type: 'go', result: 'somewhere/else' }).value('runner_debug_sessions_total', { type: 'other', result: 'other' })).toBe(1)
  })
  it('RUN-04 runner_volume_claim_total{result}', () => {
    expect(counted('volume.claim', { result: 'other_workspace' }).value('runner_volume_claim_total', { result: 'other_workspace' })).toBe(1)
  })
  it('RUN-04 runner_data_key_fetch_seconds (successful fetches with their time)', () => {
    expect(counted('data_key.fetch', { result: 'ok', keyId: 'k', ms: 250 }).value('runner_data_key_fetch_seconds')).toBe(1)
    expect(counted('data_key.fetch', { result: 'skipped' }).value('runner_data_key_fetch_seconds')).toBeUndefined()
  })
  it('RUN-04 runner_credentials_locked: 1 when locked, 0 once unlocked or the protector is installed', () => {
    expect(counted('credentials.locked', { reason: 'locked' }).value('runner_credentials_locked')).toBe(1)
    expect(counted('credentials.locked', { reason: 'unlocked' }).value('runner_credentials_locked')).toBe(0)
    expect(counted('credentials.protector', { name: 'cloud' }).value('runner_credentials_locked')).toBe(0)
  })
  it('RUN-09 runner_egress_decisions_total{allowed,reason} and runner_egress_bytes_total{direction}', () => {
    expect(counted('egress.decision', { host: 'h', allowed: false, reason: 'metadata' }).value('runner_egress_decisions_total', { allowed: 'false', reason: 'metadata' })).toBe(1)
    expect(counted('egress.decision', { host: 'h', allowed: true }).value('runner_egress_decisions_total', { allowed: 'true', reason: 'none' })).toBe(1)
    const bytes = counted('egress.closed', { bytesUp: 10, bytesDown: 2048 })
    expect(bytes.value('runner_egress_bytes_total', { direction: 'up' })).toBe(10)
    expect(bytes.value('runner_egress_bytes_total', { direction: 'down' })).toBe(2048)
  })
  it('RUN-06 browser counters copied from BrowserMetrics keep their labels (method, result, reason)', () => {
    const m = new MetricsRegistry()
    m.setTotal('runner_browser_calls_total', { method: 'navigate', result: 'ok' }, 3)
    m.setTotal('runner_browser_refused_total', { reason: 'private_address' }, 2)
    m.setTotal('runner_browser_crashes_total', undefined, 1)
    m.set('runner_browser_live_sessions', undefined, 2)
    expect(m.value('runner_browser_calls_total', { method: 'navigate', result: 'ok' })).toBe(3)
    expect(m.value('runner_browser_refused_total', { reason: 'private_address' })).toBe(2)
    expect(m.value('runner_browser_crashes_total')).toBe(1)
    expect(m.value('runner_browser_live_sessions')).toBe(2)
  })

  it('RUN-08 runner_busy, runner_idle_stop_total, runner_auto_resume_total{result}, runner_schedule_missed_total, runner_wake_seconds, runner_heartbeat_failures_total (from runner-metrics.ts)', () => {
    const m = new MetricsRegistry()
    setMetricsRegistry(m)
    try {
      setGauge('runner_busy', 1)
      incrementCounter('runner_idle_stop_total')
      incrementCounter('runner_auto_resume_total', 1, { result: 'limit' })
      incrementCounter('runner_schedule_missed_total', 3)
      setGauge('runner_wake_seconds', 2.5)
      incrementCounter('runner_heartbeat_failures_total')
      incrementCounter('not_a_catalogue_metric')
    } finally {
      setMetricsRegistry(null)
      resetMetrics()
    }
    expect(m.value('runner_busy')).toBe(1)
    expect(m.value('runner_idle_stop_total')).toBe(1)
    expect(m.value('runner_auto_resume_total', { result: 'limit' })).toBe(1)
    expect(m.value('runner_schedule_missed_total')).toBe(3)
    expect(m.value('runner_wake_seconds')).toBe(1) // one observation
    expect(m.value('runner_heartbeat_failures_total')).toBe(1)
  })
  it('RUN-14 live-view counters copied from BrowserMetrics', () => {
    const m = new MetricsRegistry()
    m.set('runner_browser_watchers', undefined, 2)
    m.setTotal('runner_browser_frames_sent_total', undefined, 120)
    m.setTotal('runner_browser_frames_dropped_total', undefined, 4)
    m.setTotal('runner_browser_input_total', { result: 'ok' }, 9)
    m.setTotal('runner_browser_takeovers_total', { reason: 'challenge' }, 1)
    expect(m.value('runner_browser_watchers')).toBe(2)
    expect(m.value('runner_browser_frames_sent_total')).toBe(120)
    expect(m.value('runner_browser_frames_dropped_total')).toBe(4)
    expect(m.value('runner_browser_input_total', { result: 'ok' })).toBe(9)
    expect(m.value('runner_browser_takeovers_total', { reason: 'challenge' })).toBe(1)
  })
})
