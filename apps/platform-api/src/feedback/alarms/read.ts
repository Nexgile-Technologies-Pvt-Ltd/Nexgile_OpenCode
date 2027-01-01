/**
 * The forms of alarms (BTN-4): what Prometheus Alertmanager, Grafana, Sentry, Datadog and PagerDuty post, and a simple JSON of
 * our own, read into one list of `Alarm`. Nobody says which tool it is: each form is known by its own fields. The forms are
 * the ones in the tools' public documentation (docs/specs/feedback.md#alarms-from-production names the pages);
 * `__tests__/examples` holds three messages of each tool.
 *
 * This file only reads: no clock, no database, nothing hidden yet (hide.ts), and the values are as the sender wrote them, but for
 * control characters. A field of an unexpected type counts as left out, so that a tool's new version costs a detail and not the
 * alarm. What is no alarm at all is a sentence for whoever set it up (`problem`).
 */
import { withoutBidiControls, type AlarmTool } from '@nexgile/platform-client'

export interface Alarm {
  state: 'firing' | 'resolved'
  /** The rule's name, which stays while its words change: `HighErrorRate`. */
  name: string | null
  service: string | null
  environment: string | null
  severity: string | null
  /** What the rule is about, where a sender says it besides the name: a metric, a scope, a kind of its own. */
  kind: string | null
  /** The one line for people, with its numbers: `38 timeouts in 10 minutes`. */
  summary: string | null
  text: string | null
  beganAt: Date | null
  endedAt: Date | null
  link: string | null
  /** The other labels, in the sender's order. */
  labels: Array<[string, string]>
  /** The sender's own mark of "the same alarm". */
  ownId: string | null
  /** The sender's id of this message, the same when it is sent again after a lost answer. */
  messageId: string | null
  /** What an end ends, where the sender says it for certain: an incident of its own, or a monitor with its scope. Only with `saidAt`. */
  run: string | null
  /** When the sender says that what this message tells happened. With `run` it puts a beginning and its end into their order, however late one of them comes (ends.ts). */
  saidAt: Date | null
}

export type ReadAlarms = { ok: true; tool: AlarmTool; alarms: Alarm[] } | { ok: false; problem: string }

export const NOT_UNDERSTOOD =
  'This is not an alarm of Prometheus Alertmanager, Grafana, Sentry, Datadog or PagerDuty, and not our own form, which needs at least a "name" or a "text".'

type Json = Record<string, unknown>

const obj = (v: unknown): Json | null => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null)
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

const CONTROLS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g
/** Words of the sender as text, without what no text may hold; null for nothing, and for anything that is neither words nor a number. */
function words(v: unknown): string | null {
  const text = typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : typeof v === 'boolean' ? String(v) : ''
  return withoutBidiControls(text).toWellFormed().replace(/\r\n?/g, '\n').replace(CONTROLS, ' ').trim() || null
}
const line = (v: unknown): string | null => words(v)?.replace(/\s+/g, ' ') ?? null
const firstOf = (...values: unknown[]): string | null => {
  for (const v of values) {
    const w = words(v)
    if (w) return w
  }
  return null
}

const EARLIEST = Date.UTC(2000, 0, 1)
const LATEST = Date.UTC(2100, 0, 1)
/** A time in any of the forms the tools write: RFC 3339 with its zone, seconds or milliseconds since 1970, also as text. `0001-01-01…` is none. */
export function timeOf(v: unknown): Date | null {
  let ms = Number.NaN
  if (typeof v === 'number' || (typeof v === 'string' && /^\d{9,16}(?:\.\d+)?$/.test(v.trim()))) {
    const n = Number(v)
    ms = n < 1e11 ? n * 1000 : n < 1e14 ? n : n / 1000
  } else if (typeof v === 'string') {
    const text = v.trim()
    // a time without a zone is UTC, not the zone of this machine
    ms = Date.parse(/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?$/.test(text) ? `${text.replace(' ', 'T')}Z` : text)
  }
  return ms >= EARLIEST && ms < LATEST ? new Date(Math.floor(ms)) : null
}

/** `labels` as pairs, a value that is no word left out; an array of `[key, value]`, `{ key, value }` or `key:value` too. */
function pairsOf(v: unknown): Array<[string, string]> {
  const raw: Array<[unknown, unknown]> = []
  const one = (text: string) => {
    const at = text.indexOf(':')
    if (at > 0) raw.push([text.slice(0, at), text.slice(at + 1)])
    else raw.push(['tag', text])
  }
  if (typeof v === 'string') v.split(',').map((t) => t.trim()).filter(Boolean).forEach(one)
  else if (Array.isArray(v)) {
    for (const item of v) {
      if (typeof item === 'string') one(item)
      else if (Array.isArray(item)) raw.push([item[0], item[1]])
      else if (obj(item)) raw.push([(item as Json).key ?? (item as Json).name, (item as Json).value])
    }
  } else if (obj(v)) raw.push(...Object.entries(v as Json))
  return raw.flatMap(([k, value]): Array<[string, string]> => {
    const key = line(k)
    const text = words(value)
    return key && text ? [[key, text]] : []
  })
}

const SERVICE = ['service', 'service_name', 'service.name', 'app', 'application', 'app_kubernetes_io_name', 'app.kubernetes.io/name', 'component', 'deployment', 'statefulset', 'container', 'job']
const ENVIRONMENT = ['environment', 'env', 'deployment_environment', 'deployment.environment', 'stage']
const SEVERITY = ['severity', 'priority', 'level']

/** The first of `names` among the labels, in any case, taken out of them. */
function take(labels: Array<[string, string]>, names: readonly string[]): string | null {
  for (const name of names) {
    const at = labels.findIndex(([k]) => k.toLowerCase() === name)
    if (at !== -1) return line(labels.splice(at, 1)[0]![1])
  }
  return null
}

const EMPTY: Omit<Alarm, 'state'> = {
  name: null, service: null, environment: null, severity: null, kind: null, summary: null, text: null, beganAt: null, endedAt: null, link: null, labels: [], ownId: null, messageId: null, run: null, saidAt: null,
}
const alarm = (state: Alarm['state'], fields: Partial<Alarm>): Alarm => ({ ...EMPTY, ...fields, state })

// ---- Prometheus Alertmanager, and Grafana, which sends the same form with more in it ----

/** `{"B":44.2,"C":1}` as `B 44.2, C 1`: Grafana's numbers, for rules without words of their own. */
const valuesOf = (v: unknown): string | null => pairsOf(v).map(([k, n]) => `${k} ${n}`).join(', ') || null

function readAlertmanager(body: Json): { tool: AlarmTool; alarms: Alarm[] } {
  const alerts = list(body.alerts).map(obj).filter((a) => a !== null)
  const isGrafana = 'orgId' in body || 'state' in body || alerts.some((a) => 'silenceURL' in a || 'valueString' in a || 'dashboardURL' in a || 'panelURL' in a)
  const alarms = alerts.map((a) => {
    const labels = pairsOf(a.labels)
    const notes = obj(a.annotations) ?? {}
    const name = take(labels, ['alertname'])
    const state = line(a.status ?? body.status)?.toLowerCase() === 'resolved' ? 'resolved' : 'firing'
    const values = isGrafana ? valuesOf(a.values) : null
    const summary = firstOf(notes.summary, notes.title, notes.message)
    const more = firstOf(notes.description, summary === words(notes.message) ? null : notes.message)
    return alarm(state, {
      name,
      service: take(labels, SERVICE),
      environment: take(labels, ENVIRONMENT),
      severity: take(labels, SEVERITY),
      summary: line(summary),
      text: [more, values && `Values: ${values}`].filter(Boolean).join('\n\n') || null,
      beganAt: timeOf(a.startsAt),
      endedAt: state === 'resolved' ? timeOf(a.endsAt) : null,
      link: isGrafana ? firstOf(a.panelURL, a.dashboardURL, a.generatorURL, body.externalURL) : firstOf(a.generatorURL, body.externalURL),
      labels: labels.filter(([k]) => !/^__/.test(k)),
      ownId: line(a.fingerprint),
    })
  })
  return { tool: isGrafana ? 'grafana' : 'alertmanager', alarms }
}

/** Grafana's older alerts (up to version 8): one rule in one message. */
function readOldGrafana(body: Json): Alarm[] {
  const state = line(body.state)?.toLowerCase()
  if (state === 'paused' || state === 'pending') return []
  const labels = pairsOf(body.tags)
  return [
    alarm(state === 'ok' ? 'resolved' : 'firing', {
      name: line(body.ruleName),
      service: take(labels, SERVICE),
      environment: take(labels, ENVIRONMENT),
      severity: take(labels, SEVERITY),
      text: [words(body.message), list(body.evalMatches).map(obj).flatMap((m) => (m ? [`${line(m.metric) ?? 'value'} ${line(m.value) ?? '-'}`] : [])).join(', ')].filter(Boolean).join('\n\n') || null,
      link: words(body.ruleUrl),
      labels,
      ownId: words(body.ruleId) && `rule:${words(body.ruleId)}`,
    }),
  ]
}

// ---- Sentry ----

/** The project's short name in an address of Sentry: `…/projects/<organisation>/<project>/…`. */
const sentryProject = (...urls: unknown[]): string | null => {
  for (const url of urls) {
    const slug = /\/projects\/[^/]+\/([^/?#]+)/.exec(words(url) ?? '')?.[1] ?? /^https?:\/\/[^/]+\/[^/]+\/([a-z0-9_-]+)\/(?:issues|events)\//i.exec(words(url) ?? '')?.[1]
    if (slug && !/^(?:issues|organizations)$/.test(slug)) return slug
  }
  return null
}

function sentryEvent(event: Json, over: Json = {}): Alarm {
  const labels = pairsOf(event.tags)
  const meta = obj(event.metadata) ?? {}
  const issue = firstOf(event.issue_id, event.groupID, over.issue)
  const title = line(firstOf(event.title, event.message, over.message, meta.type))
  const place = line(firstOf(event.culprit, over.culprit))
  const detail = firstOf(meta.value, obj(event.logentry)?.formatted)
  return alarm('firing', {
    name: line(firstOf(meta.type, title)),
    service: take(labels, ['service', 'service_name']) ?? line(over.project) ?? sentryProject(event.url, event.issue_url),
    environment: line(event.environment) ?? take(labels, ENVIRONMENT),
    severity: line(event.level) ?? line(over.level),
    kind: place,
    summary: title,
    text: [detail && title?.includes(detail) ? null : detail, place && `In ${place}`].filter(Boolean).join('\n\n') || null,
    beganAt: timeOf(event.datetime) ?? timeOf(event.timestamp) ?? timeOf(event.received),
    link: firstOf(event.web_url, over.url),
    // who it happened to is nobody's business here
    labels: labels.filter(([k]) => !/^(?:environment|level|user(?:\..*)?)$/.test(k)),
    ownId: issue && `issue:${issue}`,
    messageId: words(event.event_id),
  })
}

function readSentry(body: Json): Alarm[] | null {
  const data = obj(body.data)
  const action = line(body.action)?.toLowerCase()
  if (data && action) {
    const event = obj(data.event) ?? obj(data.error)
    if (event) return [sentryEvent(event)]
    const metric = obj(data.metric_alert)
    if (metric) {
      const rule = obj(metric.alert_rule) ?? {}
      const projects = list(metric.projects).map(line).filter((p) => p !== null)
      const resolved = action === 'resolved'
      const id = firstOf(rule.id, metric.id)
      return [
        alarm(resolved ? 'resolved' : 'firing', {
          name: line(firstOf(rule.name, metric.title)),
          service: projects.length === 1 ? projects[0]! : null,
          environment: line(rule.environment),
          severity: resolved ? null : action,
          kind: line(rule.aggregate),
          summary: line(firstOf(data.description_title, metric.title)),
          text: words(data.description_text),
          beganAt: timeOf(metric.date_started) ?? timeOf(metric.date_detected),
          endedAt: resolved ? timeOf(metric.date_closed) : null,
          link: words(data.web_url),
          labels: projects.length > 1 ? [['projects', projects.join(', ')]] : [],
          ownId: id && `rule:${id}`,
          // an incident that was closed never goes on: the next one has an id of its own
          run: words(metric.id) && `incident:${words(metric.id)}`,
          saidAt: resolved ? timeOf(metric.date_closed) : (timeOf(metric.date_started) ?? timeOf(metric.date_detected)),
        }),
      ]
    }
    const issue = obj(data.issue)
    if (issue) {
      const state = action === 'resolved' ? 'resolved' : action === 'created' || action === 'unresolved' ? 'firing' : null
      if (!state) return []
      const project = obj(issue.project) ?? {}
      const place = line(issue.culprit)
      return [
        alarm(state, {
          name: line(firstOf(obj(issue.metadata)?.type, issue.title)),
          service: line(firstOf(project.name, project.slug)),
          severity: line(issue.level),
          kind: place,
          summary: line(issue.title),
          text: [words(obj(issue.metadata)?.value), place && `In ${place}`].filter((t) => t && !line(issue.title)?.includes(t)).join('\n\n') || null,
          beganAt: timeOf(action === 'created' ? issue.firstSeen : issue.lastSeen) ?? timeOf(issue.firstSeen),
          link: firstOf(issue.web_url, issue.permalink),
          labels: line(issue.shortId) ? [['issue', line(issue.shortId)!]] : [],
          ownId: words(issue.id) && `issue:${words(issue.id)}`,
        }),
      ]
    }
    // an installation, a comment, a seat: Sentry says so to the same address, and it is no alarm
    if (obj(body.installation) || obj(data.installation) || 'comment_id' in data) return []
  }
  // the older WebHooks plugin of a project
  const event = obj(body.event)
  if (event && ('project_slug' in body || 'project_name' in body || 'culprit' in body)) {
    return [sentryEvent(event, { issue: body.id, project: body.project_name ?? body.project_slug ?? body.project, level: body.level, culprit: body.culprit, message: body.message, url: body.url })]
  }
  return null
}

// ---- Datadog ----

const DATADOG_TRANSITION = /^\[((?:re-)?(?:triggered|warn|recovered|no data|renotify)[^\]{]*?)(?:\s+on\s+\{([^}]*)\})?\]\s*/i

function readDatadog(body: Json): Alarm[] {
  let title = line(firstOf(body.title, body.alert_title)) ?? ''
  title = title.replace(/^\[P[1-5]\]\s*/i, '')
  const mark = DATADOG_TRANSITION.exec(title)
  if (mark) title = title.slice(mark[0].length)
  title = title.replace(/^\[P[1-5]\]\s*/i, '')
  const says = [body.alert_transition, mark?.[1], body.alert_status].map((v) => line(v)?.toLowerCase() ?? '')
  const isResolved = says[0] ? /recover|^ok$|resolved/.test(says[0]) : says[1] ? /recover/.test(says[1]) : /recover|^ok$/.test(says[2]!) || line(body.alert_type)?.toLowerCase() === 'success'
  const labels = pairsOf(body.tags)
  const scope = line(firstOf(body.alert_scope, mark?.[2]))
  for (const [k, v] of pairsOf(scope ?? '')) if (!labels.some(([key]) => key === k)) labels.push([k, v])
  const host = line(body.hostname)
  if (host && !labels.some(([k]) => k === 'host')) labels.push(['host', host])
  const id = words(body.alert_id)
  // `$ID` names the event; some templates put the monitor's id there, which is the same for every message of it
  const event = words(body.id)
  const at = firstOf(body.last_updated, body.date)
  // what a monitor's message has only for Datadog itself: its marks, its pictures, and whom it tells
  const text = words(body.body)?.replace(/%%%/g, '').replace(/\[?!\[(?:(?!!\[)[^\]])*\]\((?:(?!\]\()[^)])*\)(?:\]\((?:(?!\]\()[^)])*\))?/g, '').replace(/(^|\s)@[\w.-]+(?:@[\w.-]+)?/g, '$1').replace(/(?<![ \t])[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim()
  const group = id ? `monitor:${id}|${scope ?? ''}` : words(body.aggreg_key)
  return [
    alarm(isResolved ? 'resolved' : 'firing', {
      name: line(body.alert_title)?.replace(/^\[P[1-5]\]\s*/i, '').replace(DATADOG_TRANSITION, '') ?? (title || null),
      service: take(labels, SERVICE),
      environment: take(labels, ENVIRONMENT),
      severity: line(firstOf(body.alert_priority, body.priority)) ?? take(labels, SEVERITY) ?? (isResolved ? null : line(body.alert_type)),
      kind: [line(body.alert_metric), scope].filter(Boolean).join(' ') || null,
      summary: title || null,
      text: text || null,
      beganAt: timeOf(body.date) ?? timeOf(body.last_updated),
      endedAt: isResolved ? (timeOf(body.date) ?? timeOf(body.last_updated)) : null,
      link: firstOf(body.link, body.url),
      labels,
      ownId: group,
      messageId: event && event !== id && at ? `${event} ${at} ${says[0] || says[1]}`.trim() : null,
      run: group,
      // of its two times the one that makes an end early and a beginning late: what is in doubt goes on
      saidAt: isResolved ? (timeOf(body.date) ?? timeOf(body.last_updated)) : (timeOf(body.last_updated) ?? timeOf(body.date)),
    }),
  ]
}

// ---- PagerDuty (webhooks v3) ----

/** A key PagerDuty made up for one incident says nothing about the next one. */
const RANDOM_KEY = /^(?:[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[A-Z0-9]{14,40}|\d+)$/i

function readPagerDuty(event: Json): Alarm[] {
  const type = line(event.event_type)!.toLowerCase()
  const state = /^incident\.(?:triggered|reopened)$/.test(type) ? 'firing' : type === 'incident.resolved' ? 'resolved' : null
  const data = obj(event.data)
  // somebody took it, passed it on or wrote a note: people already work with it there
  if (!state || !data) return []
  const key = words(data.incident_key)
  return [
    alarm(state, {
      name: line(data.title),
      service: line(obj(data.service)?.summary),
      severity: line(obj(data.priority)?.summary) ?? line(data.urgency),
      summary: line(data.title),
      text: words(obj(data.body)?.details),
      beganAt: timeOf(type === 'incident.reopened' ? (data.reopened_at ?? event.occurred_at) : data.created_at) ?? timeOf(event.occurred_at),
      endedAt: state === 'resolved' ? (timeOf(data.resolved_at) ?? timeOf(event.occurred_at)) : null,
      link: words(data.html_url),
      labels: words(data.number) ? [['incident', `#${words(data.number)}`]] : [],
      ownId: key && !RANDOM_KEY.test(key) ? `key:${key}` : null,
      messageId: words(event.id),
      run: words(data.id) && `incident:${words(data.id)}`,
      saidAt: timeOf(event.occurred_at),
    }),
  ]
}

// ---- our own form ----

const FIRING = /^(?:firing|alerting|triggered|open|critical|warning|problem)$/i
const RESOLVED = /^(?:resolved|ok|recovered|closed)$/i

function readOwn(body: Json): Alarm | string {
  const labels = pairsOf(body.labels)
  const said = line(body.state) ?? line(body.status)
  if (said && !FIRING.test(said) && !RESOLVED.test(said)) return 'The "state" of an alarm is "firing" or "resolved".'
  const name = line(body.name)
  const [summary, text] = [line(body.title), words(body.text)]
  if (!name && !summary && !text) return NOT_UNDERSTOOD
  const state = said && RESOLVED.test(said) ? 'resolved' : 'firing'
  return alarm(state, {
    name,
    service: line(body.service) ?? take(labels, SERVICE),
    environment: line(body.environment) ?? take(labels, ENVIRONMENT),
    severity: line(body.severity) ?? take(labels, SEVERITY),
    kind: line(body.kind),
    summary,
    text,
    beganAt: timeOf(body.began),
    endedAt: state === 'resolved' ? timeOf(body.ended) : null,
    link: words(body.link),
    labels,
    ownId: line(body.same),
    messageId: words(body.id),
  })
}

// ---- which one it is ----

export function readAlarms(body: unknown): ReadAlarms {
  const one = obj(body)
  if (one) {
    const event = obj(one.event)
    if (event && typeof event.event_type === 'string') return { ok: true, tool: 'pagerduty', alarms: readPagerDuty(event) }
    const sentry = readSentry(one)
    if (sentry) return { ok: true, tool: 'sentry', alarms: sentry }
    if (Array.isArray(one.alerts)) return { ok: true, ...readAlertmanager(one) }
    if (typeof one.ruleName === 'string' && 'state' in one) return { ok: true, tool: 'grafana', alarms: readOldGrafana(one) }
    if ('alert_transition' in one || 'alert_title' in one || 'alert_id' in one || (typeof one.event_type === 'string' && ('title' in one || 'body' in one))) return { ok: true, tool: 'datadog', alarms: readDatadog(one) }
  }
  const own = Array.isArray(body) ? body : one && Array.isArray(one.alarms) ? one.alarms : one ? [one] : []
  if (own.length === 0 && !Array.isArray(body) && !(one && Array.isArray(one.alarms))) return { ok: false, problem: NOT_UNDERSTOOD }
  const alarms: Alarm[] = []
  for (const item of own) {
    const read = obj(item) ? readOwn(item as Json) : NOT_UNDERSTOOD
    if (typeof read === 'string') return { ok: false, problem: read }
    alarms.push(read)
  }
  return { ok: true, tool: 'own', alarms }
}
