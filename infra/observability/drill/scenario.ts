/**
 * The drill's metrics (OPS-04 M2): one fake exporter that, scraped by the drill's Prometheus, makes every page rule
 * of `infra/observability/alerts/` true at once. Counters grow at a steady rate per minute of real time, so `rate()`
 * and `increase()` see what the promtool unit tests feed in per minute; gauges hold a value. Each series names the page
 * rules it is there for, and `__tests__/alert-drill.test.ts` checks that every enabled page rule is named by at least one series.
 *
 * The rates are those of an outage (10% errors, slow percentiles, a failed decryption a minute), never of production:
 * the exporter listens on 127.0.0.1 only and is stopped with the drill.
 */

export interface DrillSeries {
  name: string
  labels: Record<string, string>
  /** A counter's growth per minute, or a gauge's value. */
  kind: 'counter' | 'gauge'
  value: number
  /** The page rules this series is there for. */
  pages: string[]
  /** The series is gone so many seconds after the drill began. */
  goneAfter?: number
}

const API = { job: 'nexgile-platform-api', instance: 'drill-api-1' }
const RUNNER = { job: 'nexgile-runner', instance: 'drill-runner-1', nexgile_workspace_id: 'drill-workspace-1' }
const AGENTS = { job: 'nexgile-agent-runtime', nexgile_area: 'drill-area' }
const BACKUP = { job: 'nexgile-backup', instance: 'drill-backup-1' }
const SYNTHETIC = { job: 'nexgile-web', instance: 'https://app.drill.invalid/' }

const counter = (name: string, labels: Record<string, string>, perMinute: number, pages: string[]): DrillSeries => ({ name, labels, kind: 'counter', value: perMinute, pages })
const gauge = (name: string, labels: Record<string, string>, value: number, pages: string[]): DrillSeries => ({ name, labels, kind: 'gauge', value, pages })

/** A histogram's bucket series: `buckets` maps each upper bound to the observations per minute at or below it. */
function histogram(name: string, labels: Record<string, string>, buckets: Array<[string, number]>, pages: string[]): DrillSeries[] {
  const total = buckets[buckets.length - 1]![1]
  return [
    ...buckets.map(([le, n]) => counter(`${name}_bucket`, { ...labels, le }, n, pages)),
    counter(`${name}_count`, labels, total, pages),
  ]
}

export const DRILL_SERIES: DrillSeries[] = [
  // OPS-04's API SLOs: 10% of requests answer 500, half take 100 ms to 1 s (p95 about 0.95 s)
  counter('http_requests_total', { ...API, route: 'orgs.get', method: 'GET', status: '200' }, 900, ['ApiAvailabilityBudgetBurnFast', 'ApiAvailabilityBudgetBurnSlow']),
  counter('http_requests_total', { ...API, route: 'orgs.get', method: 'GET', status: '500' }, 100, ['ApiAvailabilityBudgetBurnFast', 'ApiAvailabilityBudgetBurnSlow']),
  ...histogram('http_request_duration_seconds', { ...API, route: 'orgs.get', method: 'GET' }, [['0.1', 500], ['1', 1000], ['10', 1000], ['+Inf', 1000]], ['ApiLatencyP95']),
  // The MCP endpoint: 10% 500 (its own SLO), and 20% of tool calls failing (HND-01)
  counter('http_requests_total', { ...API, route: 'mcp.post', method: 'POST', status: '200' }, 90, ['SpecsMcpAvailabilityBudgetBurnFast', 'SpecsMcpAvailabilityBudgetBurnSlow']),
  counter('http_requests_total', { ...API, route: 'mcp.post', method: 'POST', status: '500' }, 10, ['SpecsMcpAvailabilityBudgetBurnFast', 'SpecsMcpAvailabilityBudgetBurnSlow']),
  counter('mcp_tool_calls_total', { ...API, tool: 'get_spec', outcome: 'success' }, 80, ['SpecsMcpToolFailures']),
  counter('mcp_tool_calls_total', { ...API, tool: 'get_spec', outcome: 'failure' }, 20, ['SpecsMcpToolFailures']),

  // The gateway: 10% of connections fail and 10% of upgrades error; the relay adds about 91 ms
  counter('gateway_connects_total', { ...API, result: 'opened' }, 90, ['GatewayConnectBudgetBurnFast', 'GatewayConnectBudgetBurnSlow']),
  counter('gateway_connects_total', { ...API, result: 'failed' }, 10, ['GatewayConnectBudgetBurnFast', 'GatewayConnectBudgetBurnSlow']),
  counter('gateway_upgrades_total', { ...API, outcome: 'opened' }, 90, ['GatewayUpgradeErrors']),
  counter('gateway_upgrades_total', { ...API, outcome: 'error' }, 10, ['GatewayUpgradeErrors']),
  ...histogram('gateway_relay_latency_seconds', { ...API, direction: 'to_runner' }, [['0.01', 50], ['0.1', 100], ['+Inf', 100]], ['GatewayAddedLatencyP95']),

  // Tasks: slow starts both ways, one waiting for 5 minutes, 20% of turns lost
  ...histogram('gateway_task_start_seconds', { ...API, runner_was: 'running' }, [['1', 50], ['10', 100], ['+Inf', 100]], ['TaskStartRunningP95']),
  ...histogram('gateway_task_start_seconds', { ...API, runner_was: 'stopped' }, [['10', 5], ['60', 10], ['+Inf', 10]], ['TaskStartStoppedP95']),
  gauge('gateway_task_start_pending_oldest_seconds', API, 300, ['TaskQueueAge']),
  counter('runner_turns_started_total', RUNNER, 100, ['TaskDurabilityBudgetBurnFast', 'TaskDurabilityBudgetBurnSlow']),
  counter('runner_turns_lost_total', RUNNER, 20, ['TaskDurabilityBudgetBurnFast', 'TaskDurabilityBudgetBurnSlow']),

  // Runner starts: slow wakes and creates, 1 in 10 starts timing out
  ...histogram('gateway_wake_seconds', API, [['10', 2], ['60', 10], ['+Inf', 10]], ['RunnerWakeP95']),
  ...histogram('runner_start_seconds', API, [['60', 5], ['120', 10], ['+Inf', 10]], ['RunnerCreateP95', 'RunnerStartFailures']),
  counter('runner_wake_seconds_count', API, 4, ['RunnerStartFailures']),
  counter('runner_failures_total', { ...API, reason: 'start_timeout' }, 2, ['RunnerStartFailures']),

  // Specs co-editing: slow propagation and persistence, a full buffer, the listener down, a restore mismatch
  ...histogram('specs_collab_propagation_seconds', API, [['0.3', 100], ['1', 200], ['+Inf', 200]], ['SpecsEditPropagationP95']),
  ...histogram('specs_collab_persist_latency_seconds', API, [['0.1', 50], ['1', 100], ['+Inf', 100]], ['SpecsCollabPersistSlow']),
  gauge('specs_collab_buffered_bytes', API, 10_000_000, ['SpecsCollabBufferHigh']),
  gauge('specs_collab_fanout_connected', API, 0, ['SpecsCollabFanoutDisconnected']),
  counter('specs_version_restores_total', { ...API, result: 'mismatch' }, 1, ['SpecsVersionRestoreMismatch']),

  // The company map: a quarter of the questions has no memory for its closed process, and 6 of 8 databases of customers are away
  counter('data_across_questions_total', { ...API, state: 'ok', reason: 'none' }, 30, ['CompanyMapAnswersFail']),
  counter('data_across_questions_total', { ...API, state: 'failed', reason: 'no_room' }, 10, ['CompanyMapAnswersFail']),
  gauge('data_sources', { ...API, system: 'postgresql', state: 'ready' }, 2, ['DataSourcesMostAway']),
  gauge('data_sources', { ...API, system: 'postgresql', state: 'away' }, 6, ['DataSourcesMostAway']),

  // The database: 95% of its storage, an instance on a standby, transactions waiting for the pool
  gauge('db_server_database_size_bytes', API, 95, ['DatabaseStorageCritical']),
  gauge('db_server_storage_limit_bytes', API, 100, ['DatabaseStorageCritical']),
  gauge('db_server_in_recovery', API, 1, ['DatabaseFailover']),
  gauge('db_pool_waiting', { ...API, pool: 'app' }, 3, ['DatabasePoolWaiting']),

  // The rest of the platform
  counter('jobs_dead_total', { ...API, kind: 'privacy.deletion' }, 1, ['JobsDeadPrivacy']),
  counter('storage_operation_seconds_count', { ...API, op: 'get' }, 100, ['ObjectStorageErrors']),
  counter('storage_errors_total', { ...API, op: 'get' }, 5, ['ObjectStorageErrors']),
  counter('auth_sign_in_total', { ...API, outcome: 'succeeded' }, 10, ['SignInFailuresHigh']),
  counter('auth_sign_in_total', { ...API, outcome: 'provider_unavailable' }, 10, ['SignInFailuresHigh']),
  counter('secrets_decrypt_total', { ...API, outcome: 'failure' }, 1, ['SecretDecryptionFailures']),
  counter('audit_chain_verify_failures_total', API, 1, ['AuditChainBroken']),
  gauge('audit_unsealed_rows', API, 150_000, ['AuditUnsealedRows']),
  counter('quota_stops_total', API, 3, ['QuotaStopsHigh']),
  counter('billing_events_failed_total', { ...API, reason: 'unmapped_price' }, 1, ['BillingEventsFailed']),
  gauge('email_outbox_pending', API, 1500, ['EmailOutboxBacklog']),
  counter('api_token_auth_failures_total', { ...API, reason: 'unknown' }, 200, ['ApiTokenGuessing']),
  counter('abuse_signals_total', { ...API, rule: 'mining', action: 'suspend' }, 1, ['AbuseMining']),
  counter('oauth_verify_total', { ...API, outcome: 'ok' }, 90, ['OAuthVerifyErrors']),
  counter('oauth_verify_total', { ...API, outcome: 'error' }, 10, ['OAuthVerifyErrors']),

  // The runner's pages
  counter('runner_volume_claim_total', { ...RUNNER, result: 'other_workspace' }, 1, ['RunnerVolumeOfAnotherWorkspace']),
  counter('runner_egress_decisions_total', { ...RUNNER, allowed: 'false', reason: 'metadata' }, 1, ['RunnerMetadataAddress']),
  counter('runner_sandbox_launch_total', { ...RUNNER, purpose: 'hook', result: 'unavailable' }, 1, ['RunnerSandboxUnavailable']),

  // CNS-5's agent runtime: no policy lets a call through, and after three minutes it ends and sends nothing more
  counter('nexgile_tool_refusals_total', { ...AGENTS, nexgile_code: 'not_allowed' }, 10, ['AgentGatewayRefusesAll']),
  { ...gauge('nexgile_runs_open', { ...AGENTS, nexgile_state: 'running' }, 3, ['AgentRuntimeSilent']), goneAfter: 180 },

  // OPS-06's dump job: the last good dump 51 hours before the drill began, and its bucket's protection off
  gauge('backup_last_success_timestamp', { ...BACKUP, kind: 'dump' }, Math.floor(Date.now() / 1000) - 51 * 3600, ['BackupDumpMissing']),
  gauge('backup_bucket_protected', { ...BACKUP, kind: 'dump' }, 0, ['BackupBucketUnprotected']),

  // OPS-04's synthetic checks: the web check fails at two of its locations (Synthetic Monitoring writes probe_success
  // once per run; every scrape here is a failed run)
  gauge('probe_success', { ...SYNTHETIC, probe: 'Frankfurt' }, 0, ['SyntheticCheckFailing', 'WebAppAvailabilityBudgetBurnFast', 'WebAppAvailabilityBudgetBurnSlow']),
  gauge('probe_success', { ...SYNTHETIC, probe: 'London' }, 0, ['SyntheticCheckFailing', 'WebAppAvailabilityBudgetBurnFast', 'WebAppAvailabilityBudgetBurnSlow']),
  // The app's certificate, as one location reads it, expires 3 days after the drill began
  gauge('probe_ssl_earliest_cert_expiry', { job: 'nexgile-tls-app', instance: 'https://app.drill.invalid/', probe: 'Frankfurt' }, Math.floor(Date.now() / 1000) + 3 * 86400, ['TlsCertificateExpiringSoon']),
]

/** The log lines the drill sends to Loki: each makes one log rule true (`count_over_time` over its window). */
export interface DrillLogLines {
  rule: string
  count: number
  fields: Record<string, string>
}

export const DRILL_LOG_LINES: DrillLogLines[] = [
  { rule: 'PermissionProbing', count: 120, fields: { event: 'authz_denied', user_id: 'drill-user-1', org_id: 'drill-org-1', action: 'org.update' } },
  { rule: 'GitSsrfProbing', count: 25, fields: { event: 'git_ssrf_refused', org_id: 'drill-org-1' } },
  { rule: 'AuditChainBrokenLine', count: 1, fields: { event: 'audit.chain_broken', chain_id: 'drill-org-1', seq: '42', reason: 'hash_mismatch' } },
  { rule: 'RevokedTokenInUse', count: 15, fields: { event: 'api_token_auth_failed', reason: 'revoked', actor_type: 'api_token', actor_id: 'drill-token-1' } },
  { rule: 'StorageUsageDrift', count: 1, fields: { event: 'storage_usage_drift', org_id: 'drill-org-1', stored_bytes: '314572800', recomputed_bytes: '104857600' } },
  { rule: 'RunnerExits', count: 5, fields: { event: 'runner_crashed', workspace_id: 'drill-workspace-1', exit_code: '70' } },
]

const escapeLabel = (v: string) => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')

/** The exporter's text exposition after `elapsedSeconds` of the drill. */
export function exposition(elapsedSeconds: number): string {
  const lines: string[] = []
  const typed = new Set<string>()
  for (const s of DRILL_SERIES) {
    if (s.goneAfter !== undefined && elapsedSeconds >= s.goneAfter) continue
    // A histogram's buckets and count are one family; `_count` and `_bucket` series of a family need no TYPE line
    const family = s.name.replace(/_(bucket|count)$/, '')
    if (!typed.has(s.name) && family === s.name) {
      lines.push(`# TYPE ${s.name} ${s.kind}`)
      typed.add(s.name)
    }
    const value = s.kind === 'counter' ? (s.value * elapsedSeconds) / 60 : s.value
    const labels = Object.entries(s.labels).map(([k, v]) => `${k}="${escapeLabel(v)}"`).join(',')
    lines.push(`${s.name}{${labels}} ${value}`)
  }
  return `${lines.join('\n')}\n`
}
