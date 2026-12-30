/**
 * Dashboards as code (OPS-04 step 5): the Grafana dashboards of `infra/observability/dashboards/*.json`, written
 * from the definitions below so every dashboard has the same data sources, time settings and deploy markers.
 *
 *   bun run infra/observability/dashboards/build.ts          # write the JSON files
 *   bun run infra/observability/dashboards/build.ts --check  # exit 1 when a file differs from what this writes
 *
 * - Data sources are the variables `prometheus` and `loki` (any data source of that type), so one file serves the
 *   local otel profile, staging and production.
 * - Deploy markers: every dashboard shows the Grafana annotations tagged `deploy` on every graph. The deploy job adds one
 *   after the smoke tests (`apply.ts annotate-deploy`, OPS-03's cloud-deploy.yml) with the release and environment.
 * - Load runs: every dashboard also shows the annotations tagged `load`, which OPS-08's `load:run` adds for each run
 *   (from its start to its end, with the scenario and environment).
 * - The SLO overview reads the rules' recording rules (`nexgile:*:ratio_rate5m`) and the same expressions as the
 *   latency alerts, with each SLO's beta target from docs/cloud/slo.md (OPS-10 moves them to GA with the alerts).
 * - Panels name only series platform-api, the runner, the agent runtime or the collector register; the test checks every
 *   expression's names against their catalogues and parses each with promtool.
 * - A list of traces (`traces: true`, TraceQL) reads the variable `tempo`, which its dashboard brings.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AGENTS_DASHBOARD } from './agents.ts'

export const DASHBOARDS_DIR = import.meta.dir

const API = 'job="nexgile-platform-api"'
const RUNNER = 'job="nexgile-runner"'
const NOT_SCRAPES = 'route!~"metrics\\\\.scrape|health\\\\..*|git\\\\.relay"'
const LATENCY_ROUTES = 'route!~"metrics\\\\.scrape|health\\\\..*|git\\\\.relay|workspaces\\\\.rpc"'

type Unit = 'currencyUSD' | 'percentunit' | 's' | 'ms' | 'short' | 'reqps' | 'bytes' | 'none' | 'ops'

export interface PanelDef {
  title: string
  /** PromQL (or LogQL with `logs: true`, or TraceQL with `traces: true`); `legend` per target. */
  targets: Array<{ expr: string; legend?: string }>
  unit?: Unit
  kind?: 'timeseries' | 'stat'
  logs?: boolean
  /** A table with a line for each span that was found. Its number opens the trace. */
  traces?: boolean
  /** The columns of a list of traces in their order, by the names that Grafana gives them, and what stands above them here. */
  columns?: Array<[name: string, title?: string]>
  description?: string
  /** A horizontal line at this value (the SLO's target or an alert's threshold). */
  threshold?: number
  /** Minimum and maximum of the y axis. */
  min?: number
  max?: number
  width?: 6 | 8 | 12 | 24
}

export interface RowDef {
  title: string
  panels: PanelDef[]
}

export interface DashboardDef {
  uid: string
  title: string
  description: string
  rows: RowDef[]
  /** Extra template variables (after the data sources). */
  variables?: Array<Record<string, unknown>>
}

const p95 = (metric: string, selector: string, window = '$__rate_interval', q = 0.95) =>
  `histogram_quantile(${q}, sum by (le) (rate(${metric}_bucket{${selector}}[${window}])))`
const rate = (metric: string, selector: string, by?: string) =>
  `sum${by ? ` by (${by})` : ''}(rate(${metric}{${selector}}[$__rate_interval]))`
/**
 * The collector's own counters, one signal at a time and added up: rate() drops the metric name, so a `__name__` regex
 * over spans, metric points and log records fails once they carry the same labels, as production's one exporter does.
 */
const COLLECTOR_SIGNALS = ['spans', 'metric_points', 'log_records'] as const
const otelcolRate = (counter: string, signals: readonly string[] = COLLECTOR_SIGNALS) =>
  signals.map((signal) => `(sum(rate(otelcol_${counter}_${signal}_total[$__rate_interval])) or vector(0))`).join(' + ')

/** The availability SLOs: recording rule, beta target (docs/cloud/slo.md), what the error ratio counts. */
export const AVAILABILITY_SLOS = [
  { title: 'API availability', record: 'nexgile:api_errors:ratio_rate5m', target: 0.995, of: 'requests' },
  { title: 'Gateway connect success', record: 'nexgile:gateway_connect_errors:ratio_rate5m', target: 0.995, of: 'connections' },
  { title: 'Task durability', record: 'nexgile:task_lost:ratio_rate5m', target: 0.99, of: 'tasks' },
  { title: 'Web app availability', record: 'nexgile:web_errors:ratio_rate5m', target: 0.999, of: 'synthetic runs' },
  { title: 'Specs MCP endpoint availability', record: 'nexgile:mcp_errors:ratio_rate5m', target: 0.995, of: 'requests' },
] as const

/** The latency SLOs over their 7-day window: the alert's expression and the beta target in seconds. */
export const LATENCY_SLOS = [
  { title: 'API latency: p95', expr: p95('http_request_duration_seconds', `${API},${LATENCY_ROUTES}`, '7d'), target: 0.3 },
  { title: 'API latency: p99', expr: p95('http_request_duration_seconds', `${API},${LATENCY_ROUTES}`, '7d', 0.99), target: 1 },
  { title: 'Gateway added latency: p95', expr: p95('gateway_relay_latency_seconds', `${API},direction="to_runner"`, '7d'), target: 0.05 },
  { title: 'Task start, runner running: p95', expr: p95('gateway_task_start_seconds', `${API},runner_was="running"`, '7d'), target: 5 },
  { title: 'Task start, runner stopped: p95', expr: p95('gateway_task_start_seconds', `${API},runner_was="stopped"`, '7d'), target: 40 },
  { title: 'Runner wake time: p50', expr: p95('gateway_wake_seconds', API, '7d', 0.5), target: 20 },
  { title: 'Runner wake time: p95', expr: p95('gateway_wake_seconds', API, '7d'), target: 45 },
  { title: 'Runner create time: p95', expr: p95('runner_start_seconds', API, '7d'), target: 90 },
  { title: 'Specs edit propagation: p95', expr: p95('specs_collab_propagation_seconds', API, '7d'), target: 0.5 },
] as const

/**
 * The synthetic SLIs measured as a share of good minutes (OPS-10's launch check reads the same names). The co-editing
 * probe is on the Specs launch page (docs/launch/specs.md) until SPC-02 runs in staging.
 */
export const SYNTHETIC_SLOS = [{ title: 'Specs co-editing availability', metric: 'nexgile_synthetic_specs_collab_up', target: 0.995 }] as const

const httpRows = (job: string, name: string): RowDef => ({
  title: name,
  panels: [
    { title: 'Requests by status', targets: [{ expr: rate('http_requests_total', `job="${job}",${NOT_SCRAPES}`, 'status'), legend: '{{status}}' }], unit: 'reqps' },
    {
      title: 'Share of 5xx',
      targets: [{ expr: `${rate('http_requests_total', `job="${job}",status=~"5..",${NOT_SCRAPES}`)} / ${rate('http_requests_total', `job="${job}",${NOT_SCRAPES}`)}`, legend: '5xx' }],
      unit: 'percentunit',
      min: 0,
    },
    {
      title: 'Duration p50, p95, p99',
      targets: [0.5, 0.95, 0.99].map((q) => ({ expr: p95('http_request_duration_seconds', `job="${job}",${LATENCY_ROUTES}`, '$__rate_interval', q), legend: `p${Math.round(q * 100)}` })),
      unit: 's',
    },
    { title: 'Slowest routes, p95', targets: [{ expr: `topk(5, histogram_quantile(0.95, sum by (le, route) (rate(http_request_duration_seconds_bucket{job="${job}",${LATENCY_ROUTES}}[$__rate_interval]))))`, legend: '{{route}}' }], unit: 's' },
    { title: 'In flight', targets: [{ expr: `sum(http_requests_in_flight{job="${job}"})`, legend: 'in flight' }], unit: 'short' },
    { title: 'Rate limit refusals', targets: [{ expr: rate('rate_limit_refusals_total', `job="${job}"`, 'route'), legend: '{{route}}' }], unit: 'reqps' },
  ],
})

export const DASHBOARDS: DashboardDef[] = [
  {
    uid: 'nexgile-service-overview',
    title: 'Nexgile: service overview',
    description: 'Rate, errors and duration of each service (OPS-04 step 5).',
    rows: [
      httpRows('nexgile-platform-api', 'platform-api'),
      httpRows('nexgile-knowledge-extract', 'knowledge-extract'),
      {
        title: 'Runners',
        panels: [
          { title: 'Runners up', targets: [{ expr: `sum(runner_up{${RUNNER}})`, legend: 'up' }], unit: 'short' },
          { title: 'RPC requests by code', targets: [{ expr: rate('runner_rpc_requests_total', RUNNER, 'code'), legend: '{{code}}' }], unit: 'reqps' },
          { title: 'RPC duration p95 by channel group', targets: [{ expr: `histogram_quantile(0.95, sum by (le, channel_group) (rate(runner_rpc_duration_seconds_bucket{${RUNNER}}[$__rate_interval])))`, legend: '{{channel_group}}' }], unit: 's' },
          { title: 'Turns by outcome', targets: [{ expr: rate('runner_turns_total', RUNNER, 'outcome'), legend: '{{outcome}}' }], unit: 'ops' },
        ],
      },
      {
        title: 'Telemetry pipeline',
        panels: [
          {
            title: 'Collector: sent',
            targets: COLLECTOR_SIGNALS.map((signal) => ({ expr: otelcolRate('exporter_sent', [signal]), legend: signal.replace('_', ' ') })),
            unit: 'ops',
          },
          {
            title: 'Collector: lost',
            description: 'Failed sends after the retries, queue overflows and refusals by the memory limit (CollectorDroppingData).',
            targets: [
              { expr: otelcolRate('exporter_send_failed'), legend: 'failed sends' },
              { expr: otelcolRate('exporter_enqueue_failed'), legend: 'queue full' },
              { expr: otelcolRate('receiver_refused'), legend: 'refused' },
            ],
            unit: 'ops',
          },
          { title: 'Collector: queue', targets: [{ expr: 'sum(otelcol_exporter_queue_size)', legend: 'batches waiting' }, { expr: 'sum(otelcol_exporter_queue_capacity)', legend: 'capacity' }], unit: 'short' },
          { title: 'Runner telemetry dropped', targets: [{ expr: rate('runner_telemetry_dropped_total', RUNNER, 'signal'), legend: '{{signal}}' }], unit: 'ops' },
        ],
      },
    ],
  },
  {
    uid: 'nexgile-slo-overview',
    title: 'Nexgile: SLO overview',
    description: 'Every SLI of docs/cloud/slo.md with its target and the error budget left (OPS-04 step 3).',
    rows: [
      {
        title: 'Availability, 30 days',
        panels: AVAILABILITY_SLOS.flatMap((slo) => [
          { title: `${slo.title}: 30 days`, kind: 'stat' as const, unit: 'percentunit' as Unit, targets: [{ expr: `1 - avg_over_time(${slo.record}[30d])` }], threshold: slo.target, width: 6 as const },
          {
            title: `${slo.title}: budget left`,
            kind: 'stat' as const,
            unit: 'percentunit' as Unit,
            description: `1 minus the share of the 30-day error budget (${((1 - slo.target) * 100).toFixed(1)}% of ${slo.of}) spent so far.`,
            targets: [{ expr: `1 - avg_over_time(${slo.record}[30d]) / ${+(1 - slo.target).toFixed(4)}` }],
            threshold: 0,
            width: 6 as const,
          },
          { title: `${slo.title}: error ratio`, unit: 'percentunit' as Unit, targets: [{ expr: slo.record, legend: '5 min' }], threshold: 1 - slo.target, width: 12 as const },
        ]),
      },
      {
        title: 'Latency, 7 days',
        panels: LATENCY_SLOS.map((slo) => ({ title: slo.title, kind: 'stat' as const, unit: 's' as Unit, targets: [{ expr: slo.expr }], threshold: slo.target, width: 8 as const })),
      },
      {
        title: 'Synthetic probes',
        panels: SYNTHETIC_SLOS.map((slo) => ({ title: `${slo.title}: 30 days`, kind: 'stat' as const, unit: 'percentunit' as Unit, targets: [{ expr: `avg_over_time(${slo.metric}[30d])` }], threshold: slo.target, width: 12 as const })),
      },
    ],
  },
  {
    uid: 'nexgile-runners',
    title: 'Nexgile: runners',
    description: 'Runner states, wake and create durations, failures and host capacity (OPS-04 step 5).',
    rows: [
      {
        title: 'States and capacity',
        panels: [
          { title: 'Workspaces by state', targets: [{ expr: `max by (state) (runners_by_state{${API}})`, legend: '{{state}}' }], unit: 'short' },
          { title: 'Running by resource class', targets: [{ expr: `max by (resource_class) (runners_running{${API}})`, legend: '{{resource_class}}' }], unit: 'short' },
          { title: 'Capacity', targets: [{ expr: `max(capacity_running_runners{${API}})`, legend: 'holding a runner' }, { expr: `max(capacity_max_running_runners{${API}})`, legend: 'most at once' }], unit: 'short' },
          { title: 'Refused for capacity', targets: [{ expr: rate('capacity_rejected_total', API), legend: '503 capacity_full' }], unit: 'ops' },
          { title: 'Waiting in line for a workspace', targets: [{ expr: `max(runners_line_waiting{${API}})`, legend: 'requests' }], unit: 'short' },
          { title: 'The oldest request in line has waited', targets: [{ expr: `max(runners_line_oldest_wait_seconds{${API}})`, legend: 'oldest' }], unit: 's' },
        ],
      },
      {
        title: 'Start and wake',
        panels: [
          { title: 'Wake (what a person waits for) p50 and p95', targets: [0.5, 0.95].map((q) => ({ expr: p95('gateway_wake_seconds', API, '$__rate_interval', q), legend: `p${q * 100}` })), unit: 's', threshold: 45 },
          { title: 'Create p95', targets: [{ expr: p95('runner_start_seconds', API), legend: 'p95' }], unit: 's', threshold: 90 },
          { title: 'Failures by reason', targets: [{ expr: rate('runner_failures_total', API, 'reason'), legend: '{{reason}}' }], unit: 'ops' },
          { title: 'Crash restarts and provider errors', targets: [{ expr: rate('runner_restarts_total', API), legend: 'restarts' }, { expr: rate('runner_provider_errors_total', API, 'method'), legend: 'provider {{method}}' }], unit: 'ops' },
        ],
      },
      {
        title: 'On the runners',
        panels: [
          { title: 'Heartbeat age (oldest)', targets: [{ expr: `max(runner_heartbeat_age_seconds{${API}})`, legend: 'seconds' }], unit: 's' },
          { title: 'Resident memory by workspace (top 10)', targets: [{ expr: `topk(10, max by (nexgile_workspace_id) (runner_process_resident_bytes{${RUNNER}}))`, legend: '{{nexgile_workspace_id}}' }], unit: 'bytes' },
          { title: 'Event loop lag (top 10)', targets: [{ expr: `topk(10, max by (nexgile_workspace_id) (runner_event_loop_lag_seconds{${RUNNER}}))`, legend: '{{nexgile_workspace_id}}' }], unit: 's' },
          { title: 'Out-of-memory kills', targets: [{ expr: `sum(increase(runner_oom_kills_total{${RUNNER}}[$__rate_interval]))`, legend: 'kills' }], unit: 'short' },
        ],
      },
    ],
  },
  {
    uid: 'nexgile-gateway',
    title: 'Nexgile: gateway',
    description: 'Gateway connections, forward latency, close reasons and task starts (OPS-04 step 5).',
    rows: [
      {
        title: 'Connections',
        panels: [
          { title: 'Open connections', targets: [{ expr: `sum(gateway_connections_open{${API}})`, legend: 'browser' }, { expr: `sum(gateway_token_connections_open{${API}})`, legend: 'token' }], unit: 'short' },
          { title: 'Connects by result', targets: [{ expr: rate('gateway_connects_total', API, 'result'), legend: '{{result}}' }], unit: 'ops' },
          { title: 'Upgrades by outcome', targets: [{ expr: rate('gateway_upgrades_total', API, 'outcome'), legend: '{{outcome}}' }], unit: 'ops' },
          { title: 'Closes by code', targets: [{ expr: rate('gateway_closes_total', API, 'code'), legend: '{{code}}' }], unit: 'ops' },
        ],
      },
      {
        title: 'Latency',
        panels: [
          { title: 'Added latency p95 by direction', targets: [{ expr: `histogram_quantile(0.95, sum by (le, direction) (rate(gateway_relay_latency_seconds_bucket{${API}}[$__rate_interval])))`, legend: '{{direction}}' }], unit: 's', threshold: 0.05 },
          { title: 'Upstream connect p95', targets: [{ expr: p95('gateway_upstream_connect_seconds', API), legend: 'p95' }], unit: 's' },
          { title: 'Task start p95', targets: [{ expr: `histogram_quantile(0.95, sum by (le, runner_was) (rate(gateway_task_start_seconds_bucket{${API}}[$__rate_interval])))`, legend: 'runner {{runner_was}}' }], unit: 's' },
          { title: 'Oldest task waiting to start', targets: [{ expr: `max(gateway_task_start_pending_oldest_seconds{${API}})`, legend: 'seconds' }], unit: 's', threshold: 120 },
        ],
      },
      {
        title: 'Traffic',
        panels: [
          { title: 'Messages by direction', targets: [{ expr: rate('gateway_messages_total', API, 'direction'), legend: '{{direction}}' }], unit: 'ops' },
          { title: 'Bytes by direction', targets: [{ expr: rate('gateway_bytes_total', API, 'direction'), legend: '{{direction}}' }], unit: 'bytes' },
          { title: 'Refused channels', targets: [{ expr: rate('gateway_refused_channels_total', API, 'code'), legend: '{{code}}' }], unit: 'ops' },
          { title: 'Token handshake failures', targets: [{ expr: rate('gateway_token_handshake_failures_total', API, 'reason'), legend: '{{reason}}' }], unit: 'ops' },
        ],
      },
    ],
  },
  {
    uid: 'nexgile-database',
    title: 'Nexgile: database',
    description: 'Database connections, storage, pools and slow queries (OPS-04 step 5). CPU comes from the cloud provider with OPS-02.',
    rows: [
      {
        title: 'Server',
        panels: [
          { title: 'Connections', targets: [{ expr: `max(db_server_connections{${API}})`, legend: 'held' }, { expr: `max(db_server_max_connections{${API}})`, legend: 'max_connections' }], unit: 'short' },
          { title: 'Storage', targets: [{ expr: `max(db_server_database_size_bytes{${API}})`, legend: 'database size' }, { expr: `max(db_server_storage_limit_bytes{${API}}) > 0`, legend: 'storage' }], unit: 'bytes' },
          { title: 'Standby in recovery (0 after a failover)', targets: [{ expr: `max(db_server_in_recovery{${API}})`, legend: 'in recovery' }], unit: 'none', min: 0, max: 1 },
          { title: 'Server restarts', targets: [{ expr: `count(changes(db_server_start_time_seconds{${API}}[$__rate_interval]) > 0)`, legend: 'instances that saw a restart' }], unit: 'short' },
        ],
      },
      {
        title: 'Pools and queries',
        panels: [
          { title: 'Transactions running by pool', targets: [{ expr: `sum by (pool) (db_pool_in_use{${API}})`, legend: '{{pool}}' }], unit: 'short' },
          { title: 'Waiting for a connection by pool', targets: [{ expr: `sum by (pool) (db_pool_waiting{${API}})`, legend: '{{pool}}' }], unit: 'short' },
          { title: 'Slowest queries, p95', targets: [{ expr: `topk(5, histogram_quantile(0.95, sum by (le, name) (rate(db_query_duration_seconds_bucket{${API}}[$__rate_interval]))))`, legend: '{{name}}' }], unit: 's' },
          { title: 'Slow query lines', logs: true, targets: [{ expr: 'sum by (name) (count_over_time({service_name="nexgile-platform-api"} | event="db_slow_query" [$__auto]))', legend: '{{name}}' }], unit: 'short' },
        ],
      },
      {
        title: 'Jobs',
        panels: [
          { title: 'Queue depth by kind', targets: [{ expr: `max by (kind) (jobs_queue_depth{${API}})`, legend: '{{kind}}' }], unit: 'short' },
          { title: 'Failed and dead by kind', targets: [{ expr: rate('jobs_failed_total', API, 'kind'), legend: 'failed {{kind}}' }, { expr: rate('jobs_dead_total', API, 'kind'), legend: 'dead {{kind}}' }], unit: 'ops' },
        ],
      },
    ],
  },
  {
    uid: 'nexgile-specs',
    title: 'Nexgile: specs',
    description: 'Co-editing sessions, edit propagation and the MCP endpoint (OPS-04 step 5).',
    rows: [
      {
        title: 'Co-editing',
        panels: [
          { title: 'Connections and open rooms', targets: [{ expr: `sum(specs_collab_connections{${API}})`, legend: 'connections' }, { expr: `sum(specs_collab_rooms_open{${API}})`, legend: 'rooms' }], unit: 'short' },
          { title: 'Edit propagation p95', targets: [{ expr: p95('specs_collab_propagation_seconds', API), legend: 'p95' }], unit: 's', threshold: 0.5 },
          { title: 'Persist latency p95', targets: [{ expr: p95('specs_collab_persist_latency_seconds', API), legend: 'p95' }], unit: 's' },
          { title: 'Rejected and closed', targets: [{ expr: rate('specs_collab_rejected_total', API, 'reason'), legend: 'rejected {{reason}}' }, { expr: rate('specs_collab_closes_total', API, 'code'), legend: 'closed {{code}}' }], unit: 'ops' },
          { title: 'Buffered bytes', targets: [{ expr: `max(specs_collab_buffered_bytes{${API}})`, legend: 'largest' }], unit: 'bytes' },
          { title: 'Co-editing synthetic check (M3)', targets: [{ expr: 'min(nexgile_synthetic_specs_collab_up)', legend: 'up' }], unit: 'none', min: 0, max: 1 },
        ],
      },
      {
        title: 'MCP',
        panels: [
          { title: 'Requests by status', targets: [{ expr: rate('http_requests_total', `${API},route="mcp.post"`, 'status'), legend: '{{status}}' }], unit: 'reqps' },
          { title: 'Error ratio (SLO)', targets: [{ expr: 'nexgile:mcp_errors:ratio_rate5m', legend: '5 min' }], unit: 'percentunit', threshold: 0.005 },
          { title: 'Tool calls by outcome', targets: [{ expr: rate('mcp_tool_calls_total', API, 'outcome'), legend: '{{outcome}}' }], unit: 'ops' },
          { title: 'Active clients', targets: [{ expr: `max(mcp_clients_active{${API}})`, legend: 'clients' }], unit: 'short' },
        ],
      },
    ],
  },
  AGENTS_DASHBOARD,
]

const PROMETHEUS = { type: 'prometheus', uid: '${prometheus}' }
const LOKI = { type: 'loki', uid: '${loki}' }
const TEMPO = { type: 'tempo', uid: '${tempo}' }

/** A line for each span, the newest first, with the time that it took. */
const traceTable = (panel: PanelDef, id: number, gridPos: object): Record<string, unknown> => ({
  id,
  type: 'table',
  title: panel.title,
  ...(panel.description ? { description: panel.description } : {}),
  datasource: TEMPO,
  gridPos,
  fieldConfig: { defaults: { custom: { filterable: true } }, overrides: [] },
  options: { showHeader: true, cellHeight: 'sm' },
  transformations: [
    {
      id: 'organize',
      options: {
        excludeByName: { 'Trace Service': true, 'Trace Name': true, 'service.name': true },
        includeByName: {},
        indexByName: Object.fromEntries((panel.columns ?? []).map(([name], i) => [name, i])),
        renameByName: Object.fromEntries((panel.columns ?? []).filter(([, title]) => title !== undefined)),
      },
    },
  ],
  targets: panel.targets.map((t, i) => ({ refId: String.fromCharCode(65 + i), datasource: TEMPO, queryType: 'traceql', query: t.expr, tableType: 'spans', limit: 100, spss: 20 })),
})

function panelJson(panel: PanelDef, id: number, gridPos: { x: number; y: number; w: number; h: number }): Record<string, unknown> {
  if (panel.traces) return traceTable(panel, id, gridPos)
  const kind = panel.kind ?? 'timeseries'
  const steps: Array<{ color: string; value: number | null }> = [{ color: 'green', value: null }]
  if (panel.threshold !== undefined) steps.push({ color: 'red', value: panel.threshold })
  // An SLI or budget is good above its target; a latency or error ratio is good below it
  const goodAbove = kind === 'stat' && panel.unit === 'percentunit'
  const thresholds = panel.threshold === undefined
    ? { mode: 'absolute', steps }
    : { mode: 'absolute', steps: goodAbove ? [{ color: 'red', value: null }, { color: 'green', value: panel.threshold }] : steps }
  return {
    id,
    type: kind,
    title: panel.title,
    ...(panel.description ? { description: panel.description } : {}),
    datasource: panel.logs ? LOKI : PROMETHEUS,
    gridPos,
    fieldConfig: {
      defaults: {
        unit: panel.unit ?? 'short',
        ...(panel.min !== undefined ? { min: panel.min } : {}),
        ...(panel.max !== undefined ? { max: panel.max } : {}),
        thresholds,
        ...(kind === 'timeseries' ? { custom: { thresholdsStyle: { mode: panel.threshold === undefined ? 'off' : 'line' }, spanNulls: false } } : {}),
        ...(kind === 'stat' ? { decimals: panel.unit === 'percentunit' ? 3 : 2 } : {}),
      },
      overrides: [],
    },
    options: kind === 'stat'
      ? { reduceOptions: { calcs: ['lastNotNull'], fields: '', values: false }, colorMode: 'value', graphMode: 'none', textMode: 'value' }
      : { legend: { displayMode: 'list', placement: 'bottom', showLegend: true }, tooltip: { mode: 'multi', sort: 'desc' } },
    targets: panel.targets.map((t, i) => ({
      refId: String.fromCharCode(65 + i),
      datasource: panel.logs ? LOKI : PROMETHEUS,
      expr: t.expr,
      ...(t.legend ? { legendFormat: t.legend } : {}),
      ...(kind === 'stat' ? { instant: true, range: false } : { range: true }),
    })),
  }
}

/** One dashboard's JSON model. */
export function dashboardJson(def: DashboardDef): Record<string, unknown> {
  const panels: Array<Record<string, unknown>> = []
  let id = 1
  let y = 0
  for (const row of def.rows) {
    panels.push({ id: id++, type: 'row', title: row.title, collapsed: false, gridPos: { x: 0, y, w: 24, h: 1 }, panels: [] })
    y += 1
    let x = 0
    for (const panel of row.panels) {
      const w = panel.width ?? (panel.kind === 'stat' ? 6 : 12)
      const h = panel.kind === 'stat' ? 4 : 8
      if (x + w > 24) {
        x = 0
        y += 8
      }
      panels.push(panelJson(panel, id++, { x, y, w, h }))
      x += w
    }
    y += 8
  }
  return {
    uid: def.uid,
    title: def.title,
    description: def.description,
    tags: ['nexgile', 'ops-04'],
    editable: false,
    graphTooltip: 1,
    schemaVersion: 39,
    version: 1,
    refresh: '1m',
    time: { from: 'now-6h', to: 'now' },
    timezone: 'browser',
    annotations: {
      list: [
        {
          builtIn: 1,
          datasource: { type: 'grafana', uid: '-- Grafana --' },
          enable: true,
          hide: true,
          iconColor: 'rgba(0, 211, 255, 1)',
          name: 'Annotations & Alerts',
          type: 'dashboard',
        },
        {
          datasource: { type: 'grafana', uid: '-- Grafana --' },
          enable: true,
          iconColor: 'purple',
          name: 'Deploys',
          target: { type: 'tags', tags: ['deploy'], limit: 100, matchAny: false },
        },
        {
          // OPS-08: each load run, start to end (infra/load/driver/store.ts annotateRun), so its graphs explain themselves
          datasource: { type: 'grafana', uid: '-- Grafana --' },
          enable: true,
          iconColor: 'orange',
          name: 'Load tests',
          target: { type: 'tags', tags: ['load'], limit: 100, matchAny: false },
        },
      ],
    },
    templating: {
      list: [
        { name: 'prometheus', label: 'Metrics', type: 'datasource', query: 'prometheus', current: {}, hide: 0, refresh: 1 },
        { name: 'loki', label: 'Logs', type: 'datasource', query: 'loki', current: {}, hide: 0, refresh: 1 },
        ...(def.variables ?? []),
      ],
    },
    panels,
  }
}

export const fileOf = (def: DashboardDef) => `${def.uid.replace(/^nexgile-/, '')}.json`
export const render = (def: DashboardDef) => `${JSON.stringify(dashboardJson(def), null, 2)}\n`

/** Every PromQL or LogQL expression of a dashboard, with what it is. */
export function expressions(def: DashboardDef): Array<{ panel: string; expr: string; logs: boolean }> {
  return def.rows.flatMap((r) => r.panels.filter((p) => !p.traces).flatMap((p) => p.targets.map((t) => ({ panel: p.title, expr: t.expr, logs: p.logs === true }))))
}

if (import.meta.main) {
  const check = process.argv.includes('--check')
  let stale = 0
  for (const def of DASHBOARDS) {
    const path = join(DASHBOARDS_DIR, fileOf(def))
    const want = render(def)
    let have = ''
    try {
      have = readFileSync(path, 'utf8')
    } catch {}
    if (have === want) continue
    if (check) {
      console.error(`${fileOf(def)} differs from what build.ts writes: run bun run infra/observability/dashboards/build.ts`)
      stale++
    } else {
      writeFileSync(path, want)
      console.log(`wrote ${fileOf(def)}`)
    }
  }
  process.exit(stale ? 1 : 0)
}
