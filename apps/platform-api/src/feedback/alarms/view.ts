/** Alarms as the pages, the agent and MCP see them (BTN-4), read with their items inside the caller's transaction. */
import type { OrgTx } from '@nexgile/db'
import { FEEDBACK_ALARM_LIMITS, feedbackKey, type AlarmMerge, type AlarmState, type AlarmTool, type FeedbackAlarm, type FeedbackAlarmSummary } from '@nexgile/platform-client'
import { alarmFacts } from '@nexgile/spec-model/feedback-verdict'
import { uuidArray } from '../store.ts'
import { inParts } from './minutes.ts'
import { partNames, serviceKey } from './parts.ts'
import type { Others } from './rows.ts'

export const TOOL_NAMES: Readonly<Record<AlarmTool, string>> = { alertmanager: 'Prometheus Alertmanager', grafana: 'Grafana', sentry: 'Sentry', datadog: 'Datadog', pagerduty: 'PagerDuty', own: 'monitoring' }

const iso = (d: Date): string => new Date(d).toISOString()

/** `alarm`, `minutes` and `minutesTo` of a list's row; null for an item that is no alarm. */
export function alarmSummary(r: { alarm: AlarmState | null; minutes: number[] | null; minutesTo: Date | null }, now: number): FeedbackAlarmSummary | null {
  if (!r.alarm || !r.minutes || !r.minutesTo) return null
  return { state: r.alarm, lastHour: inParts({ counts: r.minutes, to: new Date(r.minutesTo).getTime() }, now, FEEDBACK_ALARM_LIMITS.parts) }
}

interface Row {
  tool: AlarmTool
  state: AlarmState
  service: string | null
  environment: string | null
  severity: string | null
  latestText: string | null
  link: string | null
  beganAt: Date
  resolvedAt: Date | null
  minutes: number[]
  minutesTo: Date
  others: Others | null
  merges: AlarmMerge[] | null
  followsId: string | null
  followsNumber: number | null
}

export async function alarmOfItem(tx: OrgTx, item: { id: string; projectId: string; body: string }, now: number): Promise<FeedbackAlarm | null> {
  const [r] = await tx.named('feedback.alarm_of_item')<Row>`
    select a.tool, a.state, a.service, a.environment, a.severity, a.latest_text as "latestText", a.link, a.began_at as "beganAt", a.resolved_at as "resolvedAt",
      to_jsonb(a.minutes) as minutes, a.minutes_to as "minutesTo", a.others, case when a.looked_at is not null then a.merges end as merges, f.id as "followsId", f.number as "followsNumber"
    from feedback_alarms a left join feedback_items f on f.org_id = a.org_id and f.id = a.follows
    where a.org_id = ${tx.orgId} and a.item_id = ${item.id}`
  if (!r) return null
  const parts = r.service ? (await partNames(tx, item.projectId, [r.service])).get(serviceKey(r.service))! : []
  return {
    tool: r.tool,
    state: r.state,
    service: r.service,
    environment: r.environment,
    severity: r.severity,
    text: r.latestText && !item.body.includes(r.latestText) ? r.latestText : null,
    link: r.link,
    beganAt: iso(r.beganAt),
    resolvedAt: r.resolvedAt && iso(r.resolvedAt),
    lastHour: inParts({ counts: r.minutes, to: new Date(r.minutesTo).getTime() }, now, FEEDBACK_ALARM_LIMITS.parts),
    follows: r.followsId && r.followsNumber ? { id: r.followsId, key: feedbackKey(r.followsNumber) } : null,
    parts: parts.map((name) => ({ name })),
    merges: r.merges,
    many: r.others && {
      alarms: [...r.others.alarms].sort((a, b) => b.a - a.a).map((o) => ({ title: o.t, state: o.s, times: o.n, lastAt: new Date(o.a).toISOString() })),
      more: r.others.more.length,
    },
  }
}

/** What the agent is told of the items that are alarms, besides their words: how often, since when, about what, and after which merge. */
export async function alarmFactsOf(tx: OrgTx, projectId: string, itemIds: readonly string[]): Promise<Map<string, string>> {
  if (itemIds.length === 0) return new Map()
  const rows = await tx.named('feedback.alarm_facts')<Pick<Row, 'tool' | 'state' | 'service' | 'beganAt' | 'resolvedAt' | 'merges'> & { id: string; times: number; lastAt: Date }>`
    select a.item_id as id, a.tool, a.state, a.service, a.began_at as "beganAt", a.resolved_at as "resolvedAt", case when a.looked_at is not null then a.merges end as merges, i.times, coalesce(i.last_at, i.created_at) as "lastAt"
    from feedback_alarms a join feedback_items i on i.org_id = a.org_id and i.id = a.item_id
    where a.org_id = ${tx.orgId} and a.item_id = any(${uuidArray(itemIds)}::uuid[])`
  const names = await partNames(tx, projectId, rows.map((r) => r.service))
  return new Map(
    rows.map((r) => [
      r.id,
      alarmFacts({
        tool: TOOL_NAMES[r.tool],
        isOver: r.state === 'resolved',
        service: r.service,
        parts: (r.service && names.get(serviceKey(r.service))) || [],
        times: r.times,
        beganAt: new Date(r.beganAt).getTime(),
        lastAt: new Date(r.lastAt).getTime(),
        merges: r.merges ?? [],
      }),
    ]),
  )
}

/** How often the alarms of each theme came, and when last: nobody of the "people behind it". */
export async function alarmsOfThemes(tx: OrgTx, themeIds: readonly string[]): Promise<Map<string, { times: number; lastAt: string }>> {
  if (themeIds.length === 0) return new Map()
  const ids = uuidArray(themeIds)
  const rows = await tx.named('feedback.alarms_of_themes')<{ themeId: string; times: number; lastAt: Date }>`
    select r.theme_id as "themeId", sum(i.times)::int as times, max(coalesce(i.last_at, i.created_at)) as "lastAt" from (
      select h.theme_id, h.id from feedback_items h where h.org_id = ${tx.orgId} and h.theme_id = any(${ids}::uuid[]) and h.source = 'alarm'
      union
      select o.theme_id, o.item_id from feedback_quotes o where o.org_id = ${tx.orgId} and o.theme_id = any(${ids}::uuid[])
    ) r join feedback_items i on i.org_id = ${tx.orgId} and i.id = r.id and i.source = 'alarm' and i.status <> 'declined'
    group by r.theme_id`
  return new Map(rows.map((r) => [r.themeId, { times: r.times, lastAt: iso(r.lastAt) }]))
}
