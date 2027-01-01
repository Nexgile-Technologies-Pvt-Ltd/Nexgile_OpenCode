/**
 * The rows of the incidents (AUT-6, `incident_*`): read and written inside the caller's transaction. Who holds what: `holdIncidents` before new
 * incidents are made or alarms are given to one; the row of an incident (`lockIncident`) before anything else of it changes. A thread's row comes before
 * the row of its incident.
 */
import type { OrgTx } from '@nexgile/db'
import type { AlarmMerge, AlarmState, AlarmTool, IncidentEventKind, IncidentMessageKind, IncidentProblem, IncidentRepairState, IncidentReport, IncidentState, IncidentTell, IncidentWhy } from '@nexgile/platform-client'
import { textArray } from '../modules/oauth/clients.ts'
import { uuidArray } from '../modules/storage/lifecycle.ts'
import { packEncrypted, unpackEncrypted } from '../notifications/email-data.ts'
import type { DecryptForOrg, EncryptForOrg } from '../notifications/email-data.ts'

export { textArray, uuidArray }

/** One at a time in an organisation: which alarm belongs to which incident, and their numbers. */
export async function holdIncidents(tx: OrgTx): Promise<void> {
  await tx.named('incidents.hold')`select pg_advisory_xact_lock(hashtextextended(${`incidents:${tx.orgId}`}, 0))`
}

// ── agents ──────────────────────────────────────────────────────────────────

export interface AgentRow {
  id: string
  name: string
  isOn: boolean
  onSince: Date
  projectIds: string[]
  tools: AlarmTool[]
  severities: string[]
  services: string[]
  environments: string[]
  workspaceId: string | null
  repositoryIds: string[]
  sources: string[]
  readCommands: string[]
  secrets: string[]
  note: string | null
  tell: IncidentTell
  tellHost: string | null
  roomId: string | null
  mayRepair: boolean
  budgetUsd: number
  perDay: number
  timeZone: string
  actsFor: string | null
  actsForName: string | null
  problem: IncidentProblem | null
  problemAt: Date | null
  version: number
}
const AGENT = (tx: OrgTx) => tx.fragment`
  a.id, a.name, a.is_on as "isOn", a.on_since as "onSince", to_jsonb(a.project_ids) as "projectIds", to_jsonb(a.tools) as tools, to_jsonb(a.severities) as severities, to_jsonb(a.services) as services,
  to_jsonb(a.environments) as environments, (select w.id from workspaces w where w.org_id = a.org_id and w.id = a.workspace_id and w.state not in ('deleted', 'deleting') and w.desired_state <> 'deleted') as "workspaceId",
  to_jsonb(a.repository_ids) as "repositoryIds", to_jsonb(a.sources) as sources,
  to_jsonb(a.read_commands) as "readCommands", to_jsonb(a.secrets) as secrets, a.note, a.tell, a.tell_host as "tellHost", a.room_id as "roomId", a.may_repair as "mayRepair",
  a.budget_usd::float8 as "budgetUsd", a.per_day as "perDay", a.time_zone as "timeZone", a.acts_for as "actsFor", (select u.display_name from users u where u.id = a.acts_for) as "actsForName",
  a.problem, a.problem_at as "problemAt", a.version`
export const readAgents = (tx: OrgTx): Promise<AgentRow[]> => tx.named('incidents.agents')<AgentRow>`select ${AGENT(tx)} from incident_agents a where a.org_id = ${tx.orgId} order by a.created_at, a.id`
export async function readAgent(tx: OrgTx, id: string | null, { lock = false } = {}): Promise<AgentRow | null> {
  if (id === null) return null
  const [row] = await tx.named('incidents.agent')<AgentRow>`select ${AGENT(tx)} from incident_agents a where a.org_id = ${tx.orgId} and a.id = ${id} ${lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}
const LABEL = 'incident-agent-webhook'
export const encryptedAddress = async (tx: OrgTx, encrypt: EncryptForOrg, id: string, address: string): Promise<Uint8Array> => packEncrypted(await encrypt(tx, { label: LABEL, id }, address))
export async function addressOf(tx: OrgTx, decrypt: DecryptForOrg, id: string): Promise<string | null> {
  const [row] = await tx.named('incidents.agent_address')<{ encrypted: Uint8Array | null }>`select tell_address as encrypted from incident_agents where org_id = ${tx.orgId} and id = ${id} and tell = 'webhook'`
  return row?.encrypted ? new TextDecoder().decode(await decrypt(tx, { label: LABEL, id }, unpackEncrypted(new Uint8Array(row.encrypted)))) : null
}
export async function noteProblem(tx: OrgTx, agentId: string, problem: IncidentProblem | null, at: Date): Promise<void> {
  await tx.named('incidents.agent_problem')`
    update incident_agents set problem = ${problem}, problem_at = ${problem === null ? null : at} where org_id = ${tx.orgId} and id = ${agentId} and problem is distinct from ${problem}`
}
/** Incidents that got a thread by themselves in the last 24 hours, by their agent. */
export async function lookedToday(tx: OrgTx, now: Date): Promise<Map<string, number>> {
  const rows = await tx.named('incidents.today')<{ id: string; n: number }>`
    select agent_id as id, count(*)::int as n from incidents where org_id = ${tx.orgId} and agent_id is not null and begun_at > ${new Date(now.getTime() - 86_400_000)} group by agent_id`
  return new Map(rows.map(({ id, n }) => [id, n]))
}

// ── incidents ───────────────────────────────────────────────────────────────

export interface IncidentDbRow {
  id: string
  number: number
  agentId: string | null
  projectId: string
  title: string
  service: string | null
  environment: string | null
  severity: string | null
  tool: AlarmTool
  isStorm: boolean
  repositoryIds: string[]
  state: IncidentState
  why: IncidentWhy | null
  beganAt: Date
  firstAlarmAt: Date
  lastAlarmAt: Date
  overAt: Date | null
  round: number
  begunAt: Date | null
  threadId: string | null
  report: IncidentReport | null
  reportAt: Date | null
  reports: number
  says: number
  saidAt: Date | null
  repairState: IncidentRepairState | null
  repairWhy: IncidentWhy | null
  repairRound: number
  repairThreadId: string | null
  repairBy: string | null
  repairNumber: number | null
  repairUrl: string | null
  draft: string | null
  draftVersion: number
  draftAt: Date | null
  draftBy: string | null
  version: number
  createdAt: Date
}
export const INCIDENT = (tx: OrgTx) => tx.fragment`
  i.id, i.number, i.agent_id as "agentId", i.project_id as "projectId", i.title, i.service, i.environment, i.severity, i.tool, i.is_storm as "isStorm", to_jsonb(i.repository_ids) as "repositoryIds", i.state, i.why,
  i.began_at as "beganAt", i.first_alarm_at as "firstAlarmAt", i.last_alarm_at as "lastAlarmAt", i.over_at as "overAt", i.round, i.begun_at as "begunAt", i.thread_id as "threadId", i.report, i.report_at as "reportAt",
  i.reports, i.says, i.said_at as "saidAt", i.repair_state as "repairState", i.repair_why as "repairWhy", i.repair_round as "repairRound", i.repair_thread_id as "repairThreadId", i.repair_by as "repairBy",
  i.repair_number as "repairNumber", i.repair_url as "repairUrl", i.draft, i.draft_version as "draftVersion", i.draft_at as "draftAt", i.draft_by as "draftBy", i.version, i.created_at as "createdAt"`

export async function readIncident(tx: OrgTx, id: string, { lock = false } = {}): Promise<IncidentDbRow | null> {
  const [row] = await tx.named('incidents.incident')<IncidentDbRow>`select ${INCIDENT(tx)} from incidents i where i.org_id = ${tx.orgId} and i.id = ${id} ${lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}
export const lockIncident = (tx: OrgTx, id: string): Promise<IncidentDbRow | null> => readIncident(tx, id, { lock: true })
export async function incidentOfThread(tx: OrgTx, threadId: string): Promise<IncidentDbRow | null> {
  const [row] = await tx.named('incidents.of_thread')<IncidentDbRow>`select ${INCIDENT(tx)} from incidents i where i.org_id = ${tx.orgId} and (i.thread_id = ${threadId} or i.repair_thread_id = ${threadId}) for update`
  return row ?? null
}
/** Those of an agent and a project that alarms of now may belong to. */
export const openIncidents = (tx: OrgTx, agentId: string, projectId: string, since: Date): Promise<IncidentDbRow[]> => tx.named('incidents.open')<IncidentDbRow>`
  select ${INCIDENT(tx)} from incidents i where i.org_id = ${tx.orgId} and i.agent_id = ${agentId} and i.project_id = ${projectId} and (i.over_at is null or i.over_at > ${since}) and i.last_alarm_at > ${new Date(since.getTime() - 7 * 86_400_000)}
  order by i.created_at desc, i.id desc limit 200 for update`

const COLUMNS = {
  title: 'title', isStorm: 'is_storm', repositoryIds: 'repository_ids', state: 'state', why: 'why', beganAt: 'began_at', lastAlarmAt: 'last_alarm_at', overAt: 'over_at', round: 'round', begunAt: 'begun_at', threadId: 'thread_id',
  report: 'report', reportAt: 'report_at', reports: 'reports', says: 'says', saidAt: 'said_at', repairState: 'repair_state', repairWhy: 'repair_why', repairRound: 'repair_round', repairThreadId: 'repair_thread_id',
  repairBy: 'repair_by', repairNumber: 'repair_number', repairUrl: 'repair_url', draft: 'draft', draftVersion: 'draft_version', draftAt: 'draft_at', draftBy: 'draft_by', severity: 'severity',
} as const satisfies Partial<Record<keyof IncidentDbRow, string>>
export type IncidentPatch = Partial<Pick<IncidentDbRow, keyof typeof COLUMNS>>

/** Changes a locked incident, and answers it as it is then. */
export async function saveIncident(tx: OrgTx, before: IncidentDbRow, patch: IncidentPatch, at: Date): Promise<IncidentDbRow> {
  const next = { ...before, ...patch }
  await tx.named('incidents.save')`
    update incidents set title = ${next.title}, is_storm = ${next.isStorm}, severity = ${next.severity}, repository_ids = ${uuidArray(next.repositoryIds)}::uuid[], state = ${next.state}, why = ${next.why}, began_at = ${next.beganAt},
      last_alarm_at = ${next.lastAlarmAt}, over_at = ${next.overAt}, round = ${next.round}, begun_at = ${next.begunAt}, thread_id = ${next.threadId}, report = ${next.report}::jsonb, report_at = ${next.reportAt}, reports = ${next.reports},
      says = ${next.says}, said_at = ${next.saidAt}, repair_state = ${next.repairState}, repair_why = ${next.repairWhy}, repair_round = ${next.repairRound}, repair_thread_id = ${next.repairThreadId}, repair_by = ${next.repairBy},
      repair_number = ${next.repairNumber}, repair_url = ${next.repairUrl}, draft = ${next.draft}, draft_version = ${next.draftVersion}, draft_at = ${next.draftAt}, draft_by = ${next.draftBy},
      version = version + 1, changed_at = ${at}
    where org_id = ${tx.orgId} and id = ${before.id}`
  return { ...next, version: before.version + 1 }
}

export type NewIncident = Pick<IncidentDbRow, 'agentId' | 'projectId' | 'title' | 'service' | 'environment' | 'severity' | 'tool' | 'isStorm' | 'repositoryIds' | 'state' | 'why' | 'beganAt' | 'firstAlarmAt' | 'lastAlarmAt' | 'overAt' | 'round'>
/** The caller holds the incidents (`holdIncidents`), so the numbers follow each other. */
export async function insertIncident(tx: OrgTx, n: NewIncident, at: Date): Promise<IncidentDbRow> {
  const id = Bun.randomUUIDv7()
  await tx.named('incidents.insert')`
    insert into incidents (org_id, id, number, agent_id, project_id, title, service, environment, severity, tool, is_storm, repository_ids, state, why, began_at, first_alarm_at, last_alarm_at, over_at, round, created_at, changed_at)
    select ${tx.orgId}, ${id}, coalesce(max(number), 0) + 1, ${n.agentId}, ${n.projectId}, ${n.title}, ${n.service}, ${n.environment}, ${n.severity}, ${n.tool}, ${n.isStorm}, ${uuidArray(n.repositoryIds)}::uuid[], ${n.state}, ${n.why},
      ${n.beganAt}, ${n.firstAlarmAt}, ${n.lastAlarmAt}, ${n.overAt}, ${n.round}, ${at}, ${at} from incidents where org_id = ${tx.orgId}`
  return (await lockIncident(tx, id))!
}

// ── alarms ──────────────────────────────────────────────────────────────────

export interface AlarmSeen {
  itemId: string
  number: number
  title: string
  tool: AlarmTool
  severity: string | null
  service: string | null
  environment: string | null
  state: AlarmState
  beganAt: Date
  resolvedAt: Date | null
  times: number
  lastAt: Date
  /** When the item was made, or when it came back. */
  newAt: Date
  isMany: boolean
  /** That which has it now, and since when all alarms of that are over. */
  incidentId: string | null
  incidentOverAt: Date | null
  seenTimes: number | null
  seenState: AlarmState | null
  seenBeganAt: Date | null
}
/** The alarms of a project that no incident has and that came lately, and those of an incident that say something else than when they were looked at last. */
export const alarmsToTake = (tx: OrgTx, projectId: string, since: Date): Promise<AlarmSeen[]> => tx.named('incidents.alarms_to_take')<AlarmSeen>`
  select a.item_id as "itemId", f.number, f.title, a.tool, a.severity, a.service, a.environment, a.state, a.began_at as "beganAt", a.resolved_at as "resolvedAt", f.times, coalesce(f.last_at, f.created_at) as "lastAt",
    greatest(a.created_at, a.back_at) as "newAt", a.fingerprint is null as "isMany", k.incident_id as "incidentId", i.over_at as "incidentOverAt", k.seen_times as "seenTimes", k.seen_state as "seenState", k.seen_began_at as "seenBeganAt"
  from feedback_alarms a join feedback_items f on f.org_id = a.org_id and f.id = a.item_id left join incident_alarms k on k.org_id = a.org_id and k.item_id = a.item_id and k.is_current
    left join incidents i on i.org_id = k.org_id and i.id = k.incident_id
  where a.org_id = ${tx.orgId} and a.project_id = ${projectId} and case when k.item_id is null then coalesce(f.last_at, f.created_at) > ${since} and f.status not in ('declined', 'duplicate')
    else k.seen_times <> f.times or k.seen_state <> a.state or k.seen_began_at <> a.began_at end
  order by a.began_at, a.item_id limit 1000`
/** An incident has these alarms now, as they stand. One that belonged to an incident of some days ago stays in that one's list, as it stood then. */
export async function giveAlarms(tx: OrgTx, incidentId: string, alarms: readonly AlarmSeen[], at: Date): Promise<void> {
  if (alarms.length === 0) return
  await tx.named('incidents.take_alarms')`update incident_alarms set is_current = false where org_id = ${tx.orgId} and item_id = any(${uuidArray(alarms.map((a) => a.itemId))}::uuid[]) and is_current and incident_id <> ${incidentId}`
  await tx.named('incidents.give_alarms')`
    insert into incident_alarms as k (org_id, item_id, incident_id, added_at, seen_times, seen_state, seen_began_at)
    select ${tx.orgId}::uuid, w.id, ${incidentId}::uuid, ${at}, w.times, w.state, w.began from jsonb_to_recordset((${{ v: alarms.map((a) => ({ id: a.itemId, times: a.times, state: a.state, began: a.beganAt.toISOString() })) }}::jsonb) -> 'v') as w(id uuid, times int, state text, began timestamptz)
    on conflict (org_id, incident_id, item_id) do update set seen_times = excluded.seen_times, seen_state = excluded.seen_state, seen_began_at = excluded.seen_began_at, is_current = true`
}
export interface IncidentAlarmRow {
  itemId: string
  number: number
  title: string
  tool: AlarmTool
  state: AlarmState
  service: string | null
  environment: string | null
  severity: string | null
  text: string | null
  body: string
  link: string | null
  times: number
  beganAt: Date
  resolvedAt: Date | null
  isLookedAt: boolean
  /** False: it belongs to a later incident now, and stands here as it was. */
  isCurrent: boolean
  merges: AlarmMerge[] | null
  /** Titles of the alarms that the item "Many alarms at once" holds. */
  others: string[] | null
}
/** The alarms of an incident as they stand, the first one first, with those that go on before those that are over. */
export const alarmsOf = (tx: OrgTx, incidentId: string, limit: number): Promise<IncidentAlarmRow[]> => tx.named('incidents.alarms')<IncidentAlarmRow>`
  select a.item_id as "itemId", f.number, f.title, a.tool, case when k.is_current then a.state else 'resolved' end as state, a.service, a.environment, a.severity, a.latest_text as text, left(f.body, 2000) as body, a.link,
    case when k.is_current then f.times else k.seen_times end as times, case when k.is_current then a.began_at else k.seen_began_at end as "beganAt", case when k.is_current then a.resolved_at end as "resolvedAt", k.is_current as "isCurrent",
    a.looked_at is not null as "isLookedAt", a.merges, (select jsonb_agg(o ->> 't') from jsonb_array_elements(a.others -> 'alarms') o) as others
  from incident_alarms k join feedback_alarms a on a.org_id = k.org_id and a.item_id = k.item_id join feedback_items f on f.org_id = a.org_id and f.id = a.item_id
  where k.org_id = ${tx.orgId} and k.incident_id = ${incidentId} order by 5, "beganAt", a.item_id limit ${limit}`
export interface EarlierRow {
  id: string
  number: number
  beganAt: Date
  report: IncidentReport
}
/** Incidents of before with a report that had one of the same alarms, or were about the same service: the newest first. */
export const earlierOf = (tx: OrgTx, incident: Pick<IncidentDbRow, 'id' | 'projectId' | 'service'>, since: Date): Promise<EarlierRow[]> => tx.named('incidents.earlier')<EarlierRow>`
  select i.id, i.number, i.began_at as "beganAt", i.report from incidents i where i.org_id = ${tx.orgId} and i.project_id = ${incident.projectId} and i.id <> ${incident.id} and i.report is not null and i.began_at > ${since}
    and (lower(i.service) = lower(${incident.service}::text) or exists (select 1 from incident_alarms o join incident_alarms k on k.org_id = o.org_id and k.item_id = o.item_id and k.incident_id = ${incident.id} where o.org_id = i.org_id and o.incident_id = i.id))
  order by i.began_at desc, i.id desc limit 3`
export async function alarmNumbers(tx: OrgTx, incidentId: string): Promise<{ alarms: number; firing: number; overAt: Date | null }> {
  const [row] = await tx.named('incidents.alarm_numbers')<{ alarms: number; firing: number; overAt: Date | null }>`
    select count(*)::int as alarms, (count(*) filter (where k.is_current and a.state = 'firing'))::int as firing, max(a.resolved_at) as "overAt"
    from incident_alarms k join feedback_alarms a on a.org_id = k.org_id and a.item_id = k.item_id where k.org_id = ${tx.orgId} and k.incident_id = ${incidentId}`
  return row!
}

// ── events and messages ─────────────────────────────────────────────────────

/** `text`: of an alarm or of what somebody did; `source`, `url`: where it is. `why`: a code. */
export interface EventData {
  text?: string
  source?: string
  url?: string
  why?: string
  n?: number
}
export interface NewEvent {
  kind: IncidentEventKind
  at: Date
  data?: EventData
  isNews?: boolean
  by?: string | null
}
export async function writeEvents(tx: OrgTx, incidentId: string, events: readonly NewEvent[]): Promise<void> {
  if (events.length === 0) return
  await tx.named('incidents.events_insert')`
    insert into incident_events (org_id, id, incident_id, at, kind, data, is_news, by_user)
    select ${tx.orgId}::uuid, w.id, ${incidentId}::uuid, w.at, w.kind, w.data, w.news, w.by from jsonb_to_recordset((${{ v: events.map((e) => ({ id: Bun.randomUUIDv7(), at: e.at.toISOString(), kind: e.kind, data: e.data ?? {}, news: e.isNews ?? false, by: e.by ?? null })) }}::jsonb) -> 'v')
      as w(id uuid, at timestamptz, kind text, data jsonb, news boolean, by uuid)`
}
export interface EventRow {
  id: string
  at: Date
  kind: IncidentEventKind
  data: EventData
  by: string | null
  byName: string | null
}
/** The last ones, the first of them first. */
export const eventsOf = async (tx: OrgTx, incidentId: string, limit: number): Promise<EventRow[]> => (await tx.named('incidents.events')<EventRow>`
  select e.id, e.at, e.kind, e.data, e.by_user as by, u.display_name as "byName" from incident_events e left join users u on u.id = e.by_user
  where e.org_id = ${tx.orgId} and e.incident_id = ${incidentId} order by e.at desc, e.id desc limit ${limit}`).reverse()
export const newsOf = (tx: OrgTx, incidentId: string): Promise<EventRow[]> => tx.named('incidents.news')<EventRow>`
  select e.id, e.at, e.kind, e.data, null as by, null as "byName" from incident_events e where e.org_id = ${tx.orgId} and e.incident_id = ${incidentId} and e.is_news order by e.at, e.id limit 500`
export async function newsWasTold(tx: OrgTx, incidentId: string, ids: readonly string[] | null): Promise<void> {
  await tx.named('incidents.news_told')`
    update incident_events set is_news = false where org_id = ${tx.orgId} and incident_id = ${incidentId} and is_news ${ids === null ? tx.fragment`` : tx.fragment`and id = any(${uuidArray(ids)}::uuid[])`}`
}

/** What is told: words, and links under them. */
export interface Told {
  text: string
  links: Array<{ label: string; url: string }>
}
export interface MessageDbRow {
  id: string
  incidentId: string
  kind: IncidentMessageKind
  n: number
  place: string
  content: Told
  state: 'waiting' | 'sent' | 'failed'
  problem: IncidentProblem | null
  tries: number
  wantedAt: Date
  sentAt: Date | null
}
const MESSAGE = (tx: OrgTx) => tx.fragment`m.id, m.incident_id as "incidentId", m.kind, m.n, m.place, m.content, m.state, m.problem, m.tries, m.wanted_at as "wantedAt", m.sent_at as "sentAt"`
/** The caller holds the incident's row, so the numbers of a kind follow each other. */
export async function insertMessage(tx: OrgTx, incidentId: string, kind: IncidentMessageKind, place: string, content: Told, at: Date): Promise<string> {
  const id = Bun.randomUUIDv7()
  await tx.named('incidents.message_insert')`
    insert into incident_messages (org_id, id, incident_id, kind, n, place, content, wanted_at)
    select ${tx.orgId}, ${id}, ${incidentId}, ${kind}, coalesce(max(n), 0) + 1, ${place}, ${content}::jsonb, ${at} from incident_messages where org_id = ${tx.orgId} and incident_id = ${incidentId} and kind = ${kind}`
  return id
}
export async function readMessage(tx: OrgTx, id: string): Promise<MessageDbRow | null> {
  const [row] = await tx.named('incidents.message')<MessageDbRow>`select ${MESSAGE(tx)} from incident_messages m where m.org_id = ${tx.orgId} and m.id = ${id} for update`
  return row ?? null
}
export const messagesOf = async (tx: OrgTx, incidentId: string): Promise<MessageDbRow[]> =>
  (await tx.named('incidents.messages')<MessageDbRow>`select ${MESSAGE(tx)} from incident_messages m where m.org_id = ${tx.orgId} and m.incident_id = ${incidentId} order by m.wanted_at desc, m.id desc limit 20`).reverse()
export async function settleMessage(tx: OrgTx, id: string, to: Pick<MessageDbRow, 'state' | 'problem' | 'tries' | 'sentAt'>): Promise<void> {
  await tx.named('incidents.message_settle')`update incident_messages set state = ${to.state}, problem = ${to.problem}, tries = ${to.tries}, sent_at = ${to.sentAt} where org_id = ${tx.orgId} and id = ${id}`
}
