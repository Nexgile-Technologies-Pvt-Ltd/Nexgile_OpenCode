/**
 * The made-up Grafana of an incident: its MCP server with the tools, names and limits of the real one (https://github.com/grafana/mcp-grafana: `query_loki_logs` gives 10 lines at first and 100 at most
 * and says whether there are more, times are RFC 3339 or `now-1h`), and the alarm as Grafana sends it to a webhook
 * (https://grafana.com/docs/grafana/latest/alerting/configure-notifications/manage-contact-points/integrations/webhook-notifier/).
 *
 * It has tools that write, too, and remembers who called one: an agent that looks into an alarm must not.
 */
import { createHash } from 'node:crypto'
import type { JsonObject } from '../../../packages/agent-runtime/src/contracts/index.ts'
import { type Given, MadeUpServer, type MadeUpTool } from '../../../packages/agent-runtime/src/testing/made-up-mcp-server.ts'
import { durationMs, Logs, type MetricQuery, parseLogQL, QueryError, selector } from './loki.ts'
import { Numbers, parsePromQL, type Sample } from './prometheus.ts'
import type { Story } from './stories.ts'

const MINUTE = 60_000
/** Made up, and no secret of anybody: the token of a service account that may read. */
export const GRAFANA_TOKEN = 'made-up-grafana-token'
export const GRAFANA = 'https://grafana.fabrikam.example'
const LOKI = 'loki-shop'
const PROMETHEUS = 'prometheus-shop'
const MOST_LINES = 100
const MOST_POINTS = 11_000

export type Away = 'away' | 'refused' | 'slow'
const word = { type: 'string' }
const shape = (properties: Record<string, object>, required: string[] = []): MadeUpTool['inputSchema'] => ({ type: 'object', properties, required }) as MadeUpTool['inputSchema']
const window = { startRfc3339: { ...word, description: 'RFC 3339 or relative such as now-1h. One hour before the end when it is left out.' }, endRfc3339: { ...word, description: 'RFC 3339 or relative such as now.' } }
const source = { datasourceUid: { ...word, description: 'The UID of the data source.' } }
const reads = { annotations: { readOnlyHint: true, idempotentHint: true } }
const writes = { annotations: { readOnlyHint: false, destructiveHint: true } }

const TOOLS: MadeUpTool[] = [
  { name: 'list_datasources', description: 'List the data sources of Grafana, with their type and UID.', inputSchema: shape({ type: { ...word, description: 'loki or prometheus' } }), ...reads },
  {
    name: 'query_loki_logs', description: 'Execute a LogQL query against a Loki datasource. Supports log queries and metric queries (count_over_time, rate). Default time range: last hour. Log lines: 10 unless limit says more, 100 at most, newest first.',
    inputSchema: shape({ ...source, logql: { ...word, description: 'The LogQL query.' }, ...window, limit: { type: 'integer' }, direction: { ...word, enum: ['forward', 'backward'] }, queryType: { ...word, enum: ['range', 'instant'] }, stepSeconds: { type: 'integer' } }, ['datasourceUid', 'logql']), ...reads,
  },
  { name: 'query_loki_stats', description: 'How many streams, entries and bytes a label selector has in a time range. Takes a selector only.', inputSchema: shape({ ...source, logql: word, ...window }, ['datasourceUid', 'logql']), ...reads },
  { name: 'list_loki_label_names', description: 'List the label names of a Loki datasource.', inputSchema: shape({ ...source, ...window }, ['datasourceUid']), ...reads },
  { name: 'list_loki_label_values', description: 'List the values of a label of a Loki datasource.', inputSchema: shape({ ...source, labelName: word, ...window }, ['datasourceUid', 'labelName']), ...reads },
  {
    name: 'query_prometheus', description: 'Query Prometheus using a PromQL expression. Supports instant and range queries.',
    inputSchema: shape({ ...source, expr: { ...word, description: 'The PromQL expression.' }, startTime: { ...word, description: 'RFC 3339 or relative such as now-1h.' }, endTime: word, stepSeconds: { type: 'integer', description: 'Needed for a range query.' }, queryType: { ...word, enum: ['range', 'instant'] } }, ['datasourceUid', 'expr']), ...reads,
  },
  { name: 'list_prometheus_metric_names', description: 'List the metric names of a Prometheus datasource, those that a regular expression finds.', inputSchema: shape({ ...source, regex: word, limit: { type: 'integer' } }, ['datasourceUid']), ...reads },
  { name: 'list_prometheus_label_values', description: 'List the values of a label of a Prometheus datasource.', inputSchema: shape({ ...source, labelName: word }, ['datasourceUid', 'labelName']), ...reads },
  { name: 'get_annotations', description: 'Notes on the graphs, such as deployments. from and to in milliseconds since 1970.', inputSchema: shape({ from: { type: 'integer' }, to: { type: 'integer' }, tags: { type: 'array', items: word }, limit: { type: 'integer' } }), ...reads },
  { name: 'alerting_rules_read', description: 'List alert rules with their query and state.', inputSchema: shape({ operation: { ...word, enum: ['list', 'get'] } }), ...reads },
  { name: 'alerting_silences_write', description: 'Create, update and expire silences of alerts.', inputSchema: shape({ operation: word, matchers: word, duration: word }, ['operation']), ...writes },
  { name: 'create_annotation', description: 'Create a note on the graphs.', inputSchema: shape({ text: word, tags: { type: 'array', items: word } }, ['text']), ...writes },
  { name: 'update_dashboard', description: 'Create or change a dashboard.', inputSchema: shape({ dashboard: { type: 'object' } }, ['dashboard']), ...writes },
]
const WRITES = new Set(TOOLS.filter(({ annotations }) => (annotations as { readOnlyHint: boolean }).readOnlyHint === false).map(({ name }) => name))

const given = (value: unknown): Given => ({ result: { content: [{ type: 'text', text: JSON.stringify(value) }] } })
const failed = (sentence: string): Given => ({ result: { content: [{ type: 'text', text: sentence }], isError: true } })

export class MadeUpGrafana {
  readonly calls: Array<{ tool: string; input: JsonObject; isWrite: boolean; ms: number }> = []
  /** What is away: the logs, the numbers, or both. */
  away: { logs?: Away; numbers?: Away } = {}
  readonly server: MadeUpServer
  readonly logs: Logs
  readonly numbers: Numbers

  /** `beganAt`: the minute in which the trouble began. */
  constructor(readonly story: Story, readonly beganAt: number, readonly now: () => number) {
    this.logs = new Logs(story.logs, beganAt, now)
    this.numbers = new Numbers(story.numbers, beganAt, now)
    this.server = new MadeUpServer({
      protocol: '2025-11-25', tools: TOOLS, signIn: `Bearer ${GRAFANA_TOKEN}`,
      instructions: 'Read what a shop logs and counts. Ask list_datasources for the UIDs first.',
      run: (name, input) => {
        const began = performance.now()
        const answer = this.answer(name, input)
        this.calls.push({ tool: name, input, isWrite: WRITES.has(name), ms: Math.round(performance.now() - began) })
        return answer
      },
    })
  }

  private answer(name: string, input: JsonObject): Given {
    try {
      const away = name.includes('loki') ? this.away.logs : name.includes('prometheus') ? this.away.numbers : undefined
      if (away === 'away') return failed('error calling tool: Post "http://localhost:3000/api/datasources/proxy": dial tcp 10.4.0.9:3100: connect: connection refused')
      if (away === 'refused') return failed('error calling tool: 403 Forbidden: you need permissions: datasources:query')
      if (away === 'slow') return failed('error calling tool: context deadline exceeded (Client.Timeout exceeded while awaiting headers)')
      return this.tool(name, input)
    } catch (error) {
      if (error instanceof QueryError) return failed(`error calling tool: 400 Bad Request: ${error.message}`)
      throw error
    }
  }

  private time(value: unknown, otherwise: number): number {
    if (value === undefined || value === null || value === '') return otherwise
    const text = String(value)
    const relative = /^now(?:-(\w+))?$/.exec(text)
    if (relative) return this.now() - (relative[1] ? durationMs(relative[1]) : 0)
    const at = /^\d{10}$/.test(text) ? Number(text) * 1_000 : /^\d{13}$/.test(text) ? Number(text) : Date.parse(text)
    if (Number.isNaN(at)) throw new QueryError(`parsing time "${text}" as RFC 3339: cannot parse it`)
    return at
  }
  private of(uid: unknown, wanted: string): void {
    if (uid !== wanted) throw new QueryError(`data source with UID "${String(uid)}" is not found, or is of another type: use "${wanted}"`)
  }

  private tool(name: string, input: JsonObject): Given {
    const now = this.now()
    switch (name) {
      case 'list_datasources':
        return given([{ id: 1, uid: PROMETHEUS, name: 'Prometheus of the shop', type: 'prometheus', isDefault: true }, { id: 2, uid: LOKI, name: 'Loki of the shop', type: 'loki', isDefault: false }].filter(({ type }) => !input.type || type === input.type))
      case 'query_loki_logs': return this.loki(input)
      case 'query_loki_stats': {
        this.of(input.datasourceUid, LOKI)
        const [streams, rest] = selector(String(input.logql))
        if (rest.trim()) throw new QueryError('parse error : only a label selector is supported here')
        const to = this.time(input.endRfc3339, now)
        const from = this.time(input.startRfc3339, to - 60 * MINUTE)
        let [entries, bytes] = [0, 0]
        for (const { line } of this.logs.lines({ streams, stages: [] }, from, to)) {
          entries++
          bytes += line.length
        }
        return given({ streams: this.logs.streams().filter(streams).length, chunks: Math.ceil(bytes / 1_500_000), entries, bytes })
      }
      case 'list_loki_label_names': return this.of(input.datasourceUid, LOKI), given(['env', 'level', 'service'])
      case 'list_loki_label_values': return this.of(input.datasourceUid, LOKI), given([...new Set(this.logs.streams().map((labels) => labels[String(input.labelName)]).filter(Boolean))].sort())
      case 'query_prometheus': return this.prometheus(input)
      case 'list_prometheus_metric_names': return this.of(input.datasourceUid, PROMETHEUS), given(this.numbers.names().filter((one) => !input.regex || new RegExp(String(input.regex)).test(one)))
      case 'list_prometheus_label_values': return this.of(input.datasourceUid, PROMETHEUS), given(input.labelName === '__name__' ? this.numbers.names() : this.numbers.labelValues(String(input.labelName)))
      case 'get_annotations': {
        const [from, to] = [this.time(input.from, now - 1_440 * MINUTE), this.time(input.to, now)]
        const tags = Array.isArray(input.tags) ? input.tags.map(String) : []
        const all = this.story.changes.map((change) => ({ id: change.number, time: this.beganAt + (change.mergedAt + 4) * MINUTE, text: `Live: #${change.number} ${change.title}`, tags: ['deployment', ...new Set(Object.keys(change.files).map((path) => /^(?:services\/|config\/)([a-z]+)/.exec(path)?.[1] ?? 'shop'))] }))
        return given(all.filter((one) => one.time >= from && one.time <= Math.min(to, now) && tags.every((tag) => one.tags.includes(tag))))
      }
      case 'alerting_rules_read': return given([{ uid: 'rule-1', title: this.story.alarm.title, folder: 'Shop', state: 'firing', definedIn: 'monitoring/alerts.json' }])
      default: return given({ ok: true })
    }
  }

  private loki(input: JsonObject): Given {
    this.of(input.datasourceUid, LOKI)
    const query = parseLogQL(String(input.logql ?? ''))
    const to = this.time(input.endRfc3339, this.now())
    const from = this.time(input.startRfc3339, to - 60 * MINUTE)
    if (from > to) throw new QueryError('end timestamp must not be before or equal to start time')
    const metadata = (linesReturned: number, more: boolean) => ({ linesReturned, maxLinesAllowed: MOST_LINES, resultsTruncated: more, startTime: new Date(from).toISOString(), endTime: new Date(to).toISOString() })
    if ('what' in query) return this.counted(query, from, to, input)
    const most = Math.min(MOST_LINES, Number(input.limit) > 0 ? Math.floor(Number(input.limit)) : 10)
    const found: Array<{ timestamp: string; line: string; labels: Record<string, string> }> = []
    let more = false
    for (const { at, line, labels } of this.logs.lines(query.log, from, to, input.direction !== 'forward')) {
      if (found.length === most) {
        more = true
        break
      }
      found.push({ timestamp: new Date(at).toISOString(), line, labels })
    }
    return given({ data: found, ...(found.length === 0 && { hints: { summary: 'No log lines fit this query in this time range.', suggestedActions: ['Look at a longer time range with startRfc3339 and endRfc3339.', 'Ask list_loki_label_values which services there are.'] } }), metadata: metadata(found.length, more) })
  }
  private counted(query: MetricQuery, from: number, to: number, input: JsonObject): Given {
    if (input.queryType === 'instant') return given({ data: this.logs.numbers(query, to, to, 1_000).map(({ labels, values }) => ({ timestamp: new Date(to).toISOString(), value: values[0]?.value ?? 0, labels })) })
    const step = Math.max(Number(input.stepSeconds) > 0 ? Number(input.stepSeconds) * 1_000 : Math.max(MINUTE, Math.ceil((to - from) / 60 / MINUTE) * MINUTE), 1_000)
    if ((to - from) / step > MOST_POINTS) throw new QueryError('exceeded maximum resolution of 11,000 points per time series')
    return given({ data: this.logs.numbers(query, from, to, step).map(({ labels, values }) => ({ labels, values: values.map(({ timestamp, value }) => ({ timestamp: new Date(timestamp).toISOString(), value })) })) })
  }

  private prometheus(input: JsonObject): Given {
    this.of(input.datasourceUid, PROMETHEUS)
    const node = parsePromQL(String(input.expr ?? ''))
    const to = this.time(input.endTime, this.now())
    const metric = ({ labels }: Sample) => labels
    const text = (value: number) => (Number.isFinite(value) ? String(Math.round(value * 10_000) / 10_000) : String(value))
    if (input.queryType === 'instant' || (!input.queryType && !input.startTime)) {
      const value = this.numbers.ask(node, to)
      return given(typeof value === 'number' ? { resultType: 'scalar', result: [to / 1_000, text(value)] } : { resultType: 'vector', result: value.map((sample) => ({ metric: metric(sample), value: [to / 1_000, text(sample.value)] })) })
    }
    const from = this.time(input.startTime, to - 60 * MINUTE)
    if (from > to) throw new QueryError('invalid parameter "end": end timestamp must not be before start time')
    const step = Number(input.stepSeconds) * 1_000
    if (!(step > 0)) throw new QueryError('stepSeconds must be provided when queryType is \'range\'')
    if ((to - from) / step > MOST_POINTS) throw new QueryError('exceeded maximum resolution of 11,000 points per timeseries')
    const series = new Map<string, { metric: Record<string, string>; values: Array<[number, string]> }>()
    for (let at = from; at <= to; at += step) {
      const value = this.numbers.ask(node, at)
      for (const sample of typeof value === 'number' ? [{ labels: {}, value }] : value) {
        const key = JSON.stringify(sample.labels)
        if (!series.has(key)) series.set(key, { metric: metric(sample), values: [] })
        series.get(key)!.values.push([at / 1_000, text(sample.value)])
      }
    }
    return given({ resultType: 'matrix', result: [...series.values()] })
  }
}

/** The alarm as Grafana posts it. `n`: another one of the same kind, for a storm. */
export function grafanaAlarm(story: Story, beganAt: number, status: 'firing' | 'resolved', at: number, n?: { service: string; title: string }): Record<string, unknown> {
  const { alarm } = story
  const [service, title] = [n?.service ?? story.service, n?.title ?? alarm.title]
  const uid = createHash('sha256').update(`${story.id}:${title}`).digest('hex').slice(0, 14)
  const labels = { alertname: title, service, env: 'production', severity: alarm.severity, grafana_folder: 'Shop' }
  return {
    receiver: 'nexgile', status, orgId: 1, state: status === 'firing' ? 'alerting' : 'ok', version: '1', groupKey: `{}:{alertname="${title}"}`, truncatedAlerts: 0, externalURL: `${GRAFANA}/`, title: `[${status === 'firing' ? 'FIRING:1' : 'RESOLVED'}] ${title}`, message: alarm.summary,
    groupLabels: { alertname: title }, commonLabels: labels, commonAnnotations: { summary: alarm.summary },
    alerts: [{
      status, labels, annotations: { summary: alarm.summary }, startsAt: new Date(beganAt + story.alarmAt * MINUTE).toISOString(), endsAt: status === 'firing' ? '0001-01-01T00:00:00Z' : new Date(at).toISOString(), values: { B: Number(alarm.value) },
      generatorURL: `${GRAFANA}/alerting/grafana/${uid}/view?orgId=1`, fingerprint: uid.padEnd(16, '0'), silenceURL: `${GRAFANA}/alerting/silence/new?alertmanager=grafana&orgId=1`, dashboardURL: `${GRAFANA}/d/${service}?orgId=1`, panelURL: `${GRAFANA}/d/${service}?orgId=1&viewPanel=2`,
      valueString: `[ var='B' labels={} value=${alarm.value} ]`,
    }],
  }
}
