/**
 * The incidents as people see them (AUT-6): the list, one incident, and what a reader may do there. Who sees one: those who may read its project in Specs, and may open the
 * repositories that the agent read for it. For everybody else it is not there.
 */
import type { OrgTx } from '@nexgile/db'
import {
  feedbackKey, INCIDENT_LIMITS, type Incident, type IncidentMessage, type IncidentRepairState, type IncidentRow, type IncidentTime,
} from '@nexgile/platform-client'
import type { Standing } from '../authz/own-roles.ts'
import { hasEnded, linkOf, readThreadRow, type ThreadRow } from '../cowork/threads/store.ts'
import { mayWork } from '../cowork/threads/service.ts'
import { TOOL_NAMES } from '../feedback/alarms/view.ts'
import { placeFor } from '../modules/runners/access.ts'
import type { OpenRepositories } from '../security/findings/access.ts'
import { viewableProjectCondition } from '../specs/authz.ts'
import { isRepairable } from './begin.ts'
import { cut, openLink, shownWords, withOpenLinks } from './clean.ts'
import { alarmsOf, eventsOf, INCIDENT, messagesOf, type IncidentDbRow, uuidArray } from './store.ts'
import { placesOf, pageOf } from './tell.ts'

export interface Reader {
  /** Null: a token of the organisation itself. */
  userId: string | null
  standing: Standing
  open: OpenRepositories
  /** `incidents.write`. */
  mayWrite: boolean
  /** They may start threads from outside. */
  mayStart: boolean
  publicUrl: string
}

/** Projects of the organisation that somebody sees, as rows `p`. */
export const viewable = (tx: OrgTx, { userId, standing }: Pick<Reader, 'userId' | 'standing'>) => tx.fragment`
  spec_projects p left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${userId}::uuid where p.org_id = ${tx.orgId} and ${viewableProjectCondition(tx, standing)}`
const isSeen = (tx: OrgTx, reader: Pick<Reader, 'userId' | 'standing' | 'open'>) => tx.fragment`
  i.project_id in (select p.id from ${viewable(tx, reader)}) and ${reader.open.ids === null ? tx.fragment`true` : tx.fragment`i.repository_ids <@ ${uuidArray(reader.open.ids)}::uuid[]`}`

/** The repositories that incidents are about: whether somebody may open them is asked before. */
export const repositoriesOfIncidents = async (tx: OrgTx): Promise<string[]> =>
  (await tx.named('incidents.repositories')<{ id: string }>`select distinct unnest(repository_ids) as id from incidents where org_id = ${tx.orgId} union select unnest(repository_ids) from incident_agents where org_id = ${tx.orgId}`).map(({ id }) => id)

type Listed = IncidentDbRow & { projectKey: string; projectName: string; times: number; alarms: number }
const LISTED = (tx: OrgTx) => tx.fragment`${INCIDENT(tx)}, o.key as "projectKey", o.name as "projectName", n.times, n.alarms`
const FROM = (tx: OrgTx) => tx.fragment`incidents i join spec_projects o on o.org_id = i.org_id and o.id = i.project_id cross join lateral (
  select count(*)::int as alarms, greatest(1, coalesce(sum(case when k.is_current then f.times else k.seen_times end), 1))::int as times
  from incident_alarms k join feedback_items f on f.org_id = k.org_id and f.id = k.item_id where k.org_id = i.org_id and k.incident_id = i.id) n`

const rowJson = (i: Listed): IncidentRow => ({
  id: i.id, number: i.number, title: i.report?.title ?? shownWords(i.title), project: { id: i.projectId, key: i.projectKey, name: i.projectName }, service: i.service, environment: i.environment, severity: i.severity, tool: i.tool,
  isStorm: i.isStorm, state: i.state, why: i.state === 'not_looked' || i.state === 'failed' ? i.why : null, beganAt: i.beganAt.toISOString(), lastAlarmAt: i.lastAlarmAt.toISOString(), overAt: i.overAt?.toISOString() ?? null, times: i.times, alarms: i.alarms,
  found: i.report?.found ?? null, cause: i.report?.causes[0]?.what ?? null, repair: i.repairState,
})

export interface ListQuery {
  state: 'all' | 'open' | 'over'
  project?: string | undefined
  item?: string | undefined
  q?: string | undefined
  /** The number of the last one of the page before. */
  before: number | null
  limit: number
}
/** The newest first. */
export async function listIncidents(tx: OrgTx, reader: Reader, query: ListQuery): Promise<{ items: IncidentRow[]; next: number | null; total: number }> {
  const words = query.q?.toLowerCase() ?? ''
  const asked = tx.fragment`
    i.org_id = ${tx.orgId} and ${isSeen(tx, reader)} ${query.state === 'all' ? tx.fragment`` : query.state === 'open' ? tx.fragment`and i.over_at is null` : tx.fragment`and i.over_at is not null`}
    ${query.project ? tx.fragment`and i.project_id = ${query.project}` : tx.fragment``}
    ${query.item ? tx.fragment`and exists (select 1 from incident_alarms k where k.org_id = i.org_id and k.incident_id = i.id and k.item_id = ${query.item})` : tx.fragment``}
    ${words ? tx.fragment`and position(${words} in lower(concat_ws(' ', '#' || i.number, i.title, i.report ->> 'title', i.service, i.environment, i.report -> 'causes' -> 0 ->> 'what'))) > 0` : tx.fragment``}`
  const rows = await tx.named('incidents.list')<Listed>`select ${LISTED(tx)} from ${FROM(tx)} where ${asked} ${query.before === null ? tx.fragment`` : tx.fragment`and i.number < ${query.before}`} order by i.number desc limit ${query.limit + 1}`
  const [count] = await tx.named('incidents.count')<{ n: number }>`select count(*)::int as n from incidents i where ${asked}`
  const items = rows.slice(0, query.limit)
  return { items: items.map(rowJson), next: rows.length > query.limit ? items.at(-1)!.number : null, total: count!.n }
}

/** One that the reader may see. */
export async function seenIncident(tx: OrgTx, reader: Pick<Reader, 'userId' | 'standing' | 'open'>, id: string): Promise<Listed | null> {
  const [row] = await tx.named('incidents.seen')<Listed>`select ${LISTED(tx)} from ${FROM(tx)} where i.org_id = ${tx.orgId} and i.id = ${id} and ${isSeen(tx, reader)}`
  return row ?? null
}

const NOT_AT_WORK: ReadonlySet<IncidentRepairState | null> = new Set<IncidentRepairState | null>([null, 'failed', 'no_change', 'closed'])
/** Whether a repair can be asked for now. */
export const repairIsFree = (incident: Pick<IncidentDbRow, 'report' | 'repairState'>): boolean => isRepairable(incident.report) && NOT_AT_WORK.has(incident.repairState)

export async function incidentJson(tx: OrgTx, reader: Reader, row: Listed): Promise<Incident> {
  const places = await placesOf(tx, reader.publicUrl, row.id)
  const report = row.report ? withOpenLinks(row.report, places) : null
  const page = await pageOf(tx, reader.publicUrl, row.id)
  const thread = row.threadId ? await readThreadRow(tx, row.threadId) : null
  const repair = row.repairThreadId ? await readThreadRow(tx, row.repairThreadId) : null
  const opens = async (t: ThreadRow | null) => t !== null && reader.userId !== null && !t.workspaceGone && (await placeFor(tx, t.workspaceId, reader.userId)) !== null
  const mayOpen = await opens(thread)
  const mayOpenRepair = await opens(repair)
  const [agent] = row.agentId ? await tx.named('incidents.agent_name')<{ id: string; name: string }>`select id, name from incident_agents where org_id = ${tx.orgId} and id = ${row.agentId}` : []
  const ref = (t: ThreadRow | null, isOpen: boolean): Incident['thread'] => (t ? { id: t.id, state: t.state, link: isOpen ? linkOf(t, reader.publicUrl) : null } : null)

  const events = await eventsOf(tx, row.id, INCIDENT_LIMITS.times)
  const timeLine: IncidentTime[] = [
    ...events.map(({ at, kind, data, by, byName }): IncidentTime => ({
      at: at.toISOString(), kind, text: data.text ? shownWords(data.text) : null, source: data.source ? { name: data.source, ...(openLink(places, data.url) ? { url: data.url! } : {}) } : null,
      by: by ? { userId: by, displayName: byName } : null, why: (data.why as IncidentTime['why']) ?? null,
    })),
    ...(report?.times ?? []).map(({ at, text, source }): IncidentTime => ({ at: new Date(at).toISOString(), kind: 'found', text, source, by: null, why: null })),
  ].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
  const spent = [thread, repair].filter((t): t is ThreadRow => t !== null)
  const pullRequest = row.repairUrl ? { number: row.repairNumber!, url: openLink(places, row.repairUrl) ?? page, checks: repair?.pullRequest?.checks ?? null } : null
  return {
    ...rowJson(row),
    version: row.version,
    agent: agent ?? null,
    begunAt: row.begunAt?.toISOString() ?? null,
    report,
    reportAt: row.reportAt?.toISOString() ?? null,
    reports: row.reports,
    said: mayOpen && !report && thread && hasEnded(thread) && thread.report ? cut(shownWords(thread.report), 4_000) : null,
    thread: ref(thread, mayOpen),
    question: mayOpen && thread?.state === 'needs_you' ? (thread.question?.text ?? null) : null,
    repairThread: ref(repair, mayOpenRepair),
    repairWhy: row.repairWhy,
    pullRequest,
    alarmList: (await alarmsOf(tx, row.id, INCIDENT_LIMITS.alarms)).map((a) => ({
      itemId: a.itemId, key: feedbackKey(a.number), title: shownWords(a.title), tool: a.tool, state: a.state, times: a.times, beganAt: a.beganAt.toISOString(), overAt: a.resolvedAt?.toISOString() ?? null, link: openLink(places, a.link),
    })),
    timeLine,
    messages: (await messagesOf(tx, row.id)).map((m): IncidentMessage => ({ id: m.id, kind: m.kind, place: m.place, text: m.content.text, links: m.content.links, at: (m.sentAt ?? m.wantedAt).toISOString(), state: m.state, problem: m.problem })),
    draft: row.draft === null ? null : { text: row.draft, version: row.draftVersion, at: row.draftAt!.toISOString(), by: row.draftBy ? { userId: row.draftBy, displayName: await nameOf(tx, row.draftBy) } : null },
    spentUsd: spent.length > 0 && spent.every((t) => t.costKnown) ? spent.reduce((sum, t) => sum + t.spentUsd, 0) : null,
    mayWrite: reader.mayWrite,
    mayTell: reader.mayWrite && reader.mayStart && mayOpen && (await mayWork(tx, thread!.workspaceId, reader.userId!)),
    mayRepair: reader.mayWrite && reader.mayStart && repairIsFree(row),
  }
}
async function nameOf(tx: OrgTx, userId: string): Promise<string | null> {
  const [user] = await tx.named('incidents.name')<{ name: string | null }>`select display_name as name from users where id = ${userId}`
  return user?.name ?? null
}

export const toolName = (row: Pick<IncidentDbRow, 'tool'>): string => TOOL_NAMES[row.tool]
