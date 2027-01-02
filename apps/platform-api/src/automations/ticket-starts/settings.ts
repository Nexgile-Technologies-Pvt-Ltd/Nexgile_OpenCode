/**
 * DOR-7 (#2312): which tickets give an agent work, for the page Automations of the organisation: every project of a tracker that Specs
 * follows, the label of its automation "Build it", the two ways of DOR-7 with who may use them, and what the agent writes into tickets.
 *
 * Owners and Admins of the organisation change it, as everything else about a tracker (`knowledge.connect`); other members read the lines of the
 * projects that they see. `missingOf` names the first thing without which a ticket could not start anything, so that nobody switches on what
 * does nothing. Whether a person may start work is asked again for every ticket (decide.ts).
 */
import type { OrgTx } from '@nexgile/db'
import {
  LABEL_STARTED_BY_DEFAULT, TICKET_START_LIMITS, TICKET_START_PROBLEMS,
  type AutomationStartedBy, type PageQuery, type TicketStartMissing, type TicketStartsDetails, type TicketStartsList, type TicketStartsProject, type TicketWritingSettings, type TrackerConnectionKind,
  type UpdateTicketStartsBody, type UpdateTicketWritingBody,
} from '@nexgile/platform-client'
import { LINES } from '@nexgile/spec-model/automations/lines'
import { entryOf, RECOMMENDED_AUTOMATIONS } from '@nexgile/spec-model/automations/recommended'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import type { AuditSink } from '../../audit/sink.ts'
import type { Who } from '../../authz/own-roles.ts'
import { projectRepositories } from '../../handoff/workspaces.ts'
import { ApiError } from '../../http/errors.ts'
import type { ConnectionCaller, ConnectionDeps } from '../../knowledge/connections/service.ts'
import { effectiveRole, findLiveProject, projectPeople, readOnlyRow, wholeProjectCondition } from '../../specs/authz.ts'
import { productOf } from '../../trackers/products.ts'
import { writerOf } from '../../trackers/send/store.ts'
import { connectionProblem } from '../../trackers/read.ts'
import { TrackerError } from '../../trackers/errors.ts'
import { requireTracker } from '../../trackers/sync/settings.ts'
import type { TrackerRow } from '../../trackers/store.ts'
import { automationsOf } from '../lines.ts'
import { AUTOMATION_COLUMNS, uuidArray, type AutomationRow } from '../store.ts'
import { askAccounts } from './decide.ts'
import { agentProject, noteProblem, saveAccounts, saveAgentProject, saveWriting, writingOf, type AgentProject } from './store.ts'
import { holdsWords } from '../../text-search/looked-for.ts'

/** The label that a project gets when "Build it" is switched on. */
const labelToBe = (): string => {
  const { labels } = (entryOf(RECOMMENDED_AUTOMATIONS, LINES.build.entryId)?.trigger ?? {}) as { labels?: string[] }
  return labels?.[0] ?? 'build it'
}

interface Row {
  trackerId: string
  /** By what the list is ordered. */
  sort: string
  kind: TrackerConnectionKind
  key: string
  name: string
  projectId: string
  projectKey: string
  projectName: string
  assigned: boolean
  mentioned: boolean
  startedBy: AutomationStartedBy | null
  repositoryId: string | null
  repositoryName: string | null
  account: string | null
  problem: string | null
  version: number
  synced: boolean
  hooked: boolean
  writes: boolean
}

const isProblem = (code: string | null): code is (typeof TICKET_START_PROBLEMS)[number] => code !== null && (TICKET_START_PROBLEMS as readonly string[]).includes(code)

/** The first thing that is not there. Pure. */
export function missingOf(r: Pick<Row, 'kind' | 'synced' | 'hooked' | 'writes'>): TicketStartMissing | null {
  if (!productOf(r.kind).talk) return 'not_supported'
  if (!r.synced) return 'sync_off'
  if (!r.hooked) return 'no_webhook'
  return r.writes ? null : 'no_writer'
}

const LINE = (tx: OrgTx) => tx.fragment`
  t.id as "trackerId", lower(t.name) as sort, t.kind, t.key, t.name, p.id as "projectId", p.key as "projectKey", p.name as "projectName", coalesce(a.assigned, false) as assigned, coalesce(a.mentioned, false) as mentioned, a.started_by as "startedBy",
  r.id as "repositoryId", r.full_name as "repositoryName", a.accounts->0->>'name' as account, a.problem, coalesce(a.version, 0) as version,
  coalesce(s.state = 'on', false) as synced, s.hook_id is not null and s.hook_problem is distinct from 'turned_off' as hooked,
  (exists (select 1 from tracker_writers w where w.org_id = t.org_id and w.connection_id = t.connection_id) or exists (select 1 from knowledge_connections c where c.org_id = t.org_id and c.id = t.connection_id and c.config ? 'relay')) as writes`
/** The projects of a tracker that a person sees through their Specs projects, without those that were archived or can only be read (RPL-9): no ticket is read there. */
const FROM = (tx: OrgTx, { who, userId }: Viewer) => tx.fragment`
  tracker_projects t join spec_projects p on p.org_id = t.org_id and p.id = t.project_id and p.archived_at is null and not ${readOnlyRow(tx)}
    left join spec_project_members pm on pm.org_id = p.org_id and pm.project_id = p.id and pm.user_id = ${userId}
    left join tracker_sync s on s.org_id = t.org_id and s.tracker_id = t.id left join ticket_agent_projects a on a.org_id = t.org_id and a.tracker_id = t.id
    left join repositories r on r.org_id = a.org_id and r.id = a.repository_id and r.removed_at is null
  where t.org_id = ${tx.orgId} and t.state <> 'removing' and t.connection_id is not null and ${wholeProjectCondition(tx, who)}`

export interface Viewer {
  userId: string
  /** Their role in the organisation, with the rights that they have on top of it. */
  who: Who
  mayChange: boolean
}

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

/** The names of members, by id: null for an account that is deleted. */
async function namesOf(tx: OrgTx, ids: readonly string[]): Promise<Map<string, string | null>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('ticket_agents.names')<{ id: string; name: string | null }>`
    select u.id, left(u.display_name, 200) as name from users u join memberships m on m.user_id = u.id and m.org_id = ${tx.orgId} where u.id = any(${uuidArray([...new Set(ids)])}::uuid[]) and u.deleted_at is null`
  return new Map(rows.map((r) => [r.id, r.name]))
}

/** What the automations that build a labelled item say, by project. */
async function labelsOf(tx: OrgTx, projectIds: readonly string[]): Promise<Map<string, { name: string; on: boolean; startedBy: AutomationStartedBy }>> {
  const rows = await tx.named('ticket_agents.label_automations')<AutomationRow>`
    select ${AUTOMATION_COLUMNS(tx)} from automations where org_id = ${tx.orgId} and project_id = any(${uuidArray([...new Set(projectIds)])}::uuid[]) and action->>'type' = 'cloud_task' order by created_at, id`
  const out = new Map<string, { name: string; on: boolean; startedBy: AutomationStartedBy }>()
  for (const projectId of new Set(rows.map((r) => r.projectId))) {
    // the one that is on comes first
    for (const a of automationsOf('build', rows.filter((r) => r.projectId === projectId))) {
      const trigger = a.triggers.find((t) => t.type === 'work_item_labeled')
      const label = trigger?.type === 'work_item_labeled' ? trigger.labels[0] : undefined
      if (trigger?.type !== 'work_item_labeled' || label === undefined) continue
      out.set(projectId, { name: label, on: a.enabled && a.pausedReason === null, startedBy: trigger.startedBy ?? LABEL_STARTED_BY_DEFAULT })
      break
    }
  }
  return out
}

async function toJson(tx: OrgTx, rows: readonly Row[]): Promise<TicketStartsProject[]> {
  if (rows.length === 0) return []
  const labels = await labelsOf(tx, rows.map((r) => r.projectId))
  const names = await namesOf(tx, [...rows.flatMap((r) => r.startedBy?.people ?? []), ...[...labels.values()].flatMap((l) => l.startedBy.people)])
  const people = (by: AutomationStartedBy) => ({ roles: by.roles, people: by.people.filter((id) => names.has(id)).map((userId) => ({ userId, displayName: names.get(userId) ?? null })) })
  return rows.map((r) => {
    const label = labels.get(r.projectId)
    return {
      trackerId: r.trackerId,
      kind: r.kind,
      key: r.key,
      name: r.name,
      project: { id: r.projectId, key: r.projectKey, name: r.projectName },
      label: { name: label?.name ?? labelToBe(), on: label?.on ?? false, startedBy: label ? people(label.startedBy) : null },
      assigned: r.assigned,
      mentioned: r.mentioned,
      startedBy: people(r.startedBy ?? LABEL_STARTED_BY_DEFAULT),
      repository: r.repositoryId && r.repositoryName ? { id: r.repositoryId, fullName: r.repositoryName } : null,
      account: r.account,
      missing: missingOf(r),
      problem: isProblem(r.problem) ? r.problem : null,
      version: r.version,
    }
  })
}

export const writesJson = async (tx: OrgTx): Promise<TicketWritingSettings> => {
  const { status, questions, report, version } = await writingOf(tx)
  return { status, questions, report, version }
}

const ID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
/** The place holds the name too: the project can be gone when the next page is asked for. The version before wrote the id alone. */
const PLACE = new RegExp(`^(${ID})(?: ([^\\0]{0,2000}))?$`, 's')
async function placeIn(tx: OrgTx, cursor: string): Promise<{ name: string; id: string }> {
  const [, id, name] = PLACE.exec(Buffer.from(cursor, 'base64url').toString('utf8')) ?? []
  if (id !== undefined && name !== undefined) return { name, id }
  const [last] = id === undefined ? [] : await tx.named('ticket_agents.cursor')<{ name: string; id: string }>`select lower(name) as name, id from tracker_projects where org_id = ${tx.orgId} and id = ${id}`
  if (!last) throw invalid('query.cursor', 'is not a cursor of this list')
  return last
}

/** A page of the list, by the names of tracker, project and Specs project. */
export async function listTicketStarts(tx: OrgTx, viewer: Viewer, query: PageQuery & { q?: string | undefined }): Promise<TicketStartsList> {
  const limit = Number(query.limit ?? 25)
  const found = tx.fragment`${FROM(tx, viewer)} and ${holdsWords(tx, tx.fragment`concat_ws(' ', t.key, t.name, p.name)`, query.q)}`
  const after = query.cursor === undefined ? null : await placeIn(tx, query.cursor)
  const rows = await tx.named('ticket_agents.list')<Row>`
    select ${LINE(tx)} from ${found} and (${after?.id ?? null}::uuid is null or (lower(t.name), t.id) > (${after?.name ?? ''}, ${after?.id ?? null}::uuid)) order by lower(t.name), t.id limit ${limit + 1}`
  const [all] = await tx.named('ticket_agents.count')<{ n: number }>`select count(*)::int as n from ${found}`
  const shown = rows.slice(0, limit)
  const last = rows.length > limit ? shown.at(-1) : undefined
  return {
    items: await toJson(tx, shown),
    nextCursor: last ? Buffer.from(`${last.trackerId} ${last.sort}`, 'utf8').toString('base64url') : null,
    total: all?.n ?? 0,
    writes: await writesJson(tx),
    mayChange: viewer.mayChange,
  }
}

/** One line; 404 when the person does not see its project. */
export async function oneTicketStarts(tx: OrgTx, viewer: Viewer, trackerId: string): Promise<TicketStartsProject> {
  const rows = await tx.named('ticket_agents.one')<Row>`select ${LINE(tx)} from ${FROM(tx, viewer)} and t.id = ${trackerId}`
  const [one] = await toJson(tx, rows)
  if (!one) throw new ApiError('not_found')
  return one
}

export async function ticketStartsDetails(tx: OrgTx, viewer: Viewer, trackerId: string): Promise<TicketStartsDetails> {
  const item = await oneTicketStarts(tx, viewer, trackerId)
  const project = await findLiveProject(tx, item.project.id)
  if (!project) throw new ApiError('not_found')
  const people = [...(await projectPeople(tx, project)).values()].map((p) => ({ userId: p.id, displayName: p.name }))
  return {
    item,
    repositories: (await projectRepositories(tx, project.id)).slice(0, TICKET_START_LIMITS.repositories).map(({ id, fullName }) => ({ id, fullName })),
    people: people.sort((a, b) => (a.displayName ?? '').localeCompare(b.displayName ?? '', 'en') || (a.userId < b.userId ? -1 : 1)).slice(0, TICKET_START_LIMITS.people),
  }
}

// ── changes ──────────────────────────────────────────────────────────────────

export interface SettingsDeps {
  auditSink: AuditSink
  connections: ConnectionDeps
  now(): number
}

type Verb = 'specs.tracker.agent_starts_changed' | 'automations.ticket_writing_changed'
async function record<V extends Verb>(tx: OrgTx, deps: SettingsDeps, caller: ConnectionCaller, action: V, target: { type: string; id: string }, details: AuditDetailsOf<V>): Promise<void> {
  await deps.auditSink.record(
    { action, orgId: caller.orgId, actor: { type: 'user', id: caller.userId }, target, outcome: 'success', details: details as never, requestId: caller.meta?.requestId ?? null, ip: caller.meta?.ip ?? null, userAgent: caller.meta?.userAgent ?? null },
    tx,
  )
}

const changedMeanwhile = (version: number) => new ApiError('version_conflict', 'Somebody else changed this since you opened it; nothing was changed.', { details: { version } })

const MISSING: Readonly<Record<TicketStartMissing, string>> = {
  not_supported: 'Tickets of this tracker start an agent with their label only.',
  sync_off: 'Work items and tickets are not kept in step, so Nexgile does not know who an account of the tracker is here. Switch that on first.',
  no_webhook: 'Nothing tells Nexgile when a ticket changes. Make the webhook of this project first.',
  no_writer: 'Nexgile has no token that may write comments. Start sending changes to this project first.',
}

const DEFAULTS: Pick<AgentProject, 'assigned' | 'mentioned' | 'startedBy' | 'repositoryId' | 'version'> = { assigned: false, mentioned: false, startedBy: LABEL_STARTED_BY_DEFAULT, repositoryId: null, version: 0 }

/** What the settings would be after the change; refuses what cannot be. */
async function next(tx: OrgTx, viewer: Viewer, trackerId: string, body: UpdateTicketStartsBody, opts: { lock?: boolean } = {}): Promise<{ tracker: TrackerRow; before: typeof DEFAULTS; after: typeof DEFAULTS; turnsOn: boolean }> {
  const line = await oneTicketStarts(tx, viewer, trackerId)
  const tracker = await requireTracker(tx, trackerId, opts)
  const before = (await agentProject(tx, trackerId, opts)) ?? DEFAULTS
  if (before.version !== body.version) throw changedMeanwhile(before.version)
  const { startedBy: by, repositoryId, assigned, mentioned } = body
  const after = {
    version: before.version,
    assigned: assigned ?? before.assigned,
    mentioned: mentioned ?? before.mentioned,
    startedBy: by ? { roles: by.roles, people: by.people ?? [] } : before.startedBy,
    repositoryId: repositoryId === undefined ? before.repositoryId : repositoryId,
  }
  if (by) {
    const project = (await findLiveProject(tx, tracker.projectId))!
    for (const [i, userId] of after.startedBy.people.entries()) if (!before.startedBy.people.includes(userId) && !(await effectiveRole(tx, { userId }, project))) throw invalid(`body.startedBy.people.${i}`, 'is not a member of this project')
  }
  if (after.repositoryId !== null && after.repositoryId !== before.repositoryId && !(await projectRepositories(tx, tracker.projectId)).some((r) => r.id === after.repositoryId)) {
    throw invalid('body.repositoryId', 'is not a repository of this project')
  }
  const turnsOn = (after.assigned && !before.assigned) || (after.mentioned && !before.mentioned)
  // switching off, and who may, are never refused for that
  if (turnsOn && line.missing) throw new ApiError('conflict', MISSING[line.missing], { details: { reason: line.missing } })
  return { tracker, before, after, turnsOn }
}

/** Changes a line. `run`: a transaction with the caller's rights checked in it; the tracker is asked between two of them. */
export async function updateTicketStarts(deps: SettingsDeps, caller: ConnectionCaller, trackerId: string, body: UpdateTicketStartsBody, run: <T>(work: (tx: OrgTx, viewer: Viewer) => Promise<T>) => Promise<T>): Promise<TicketStartsProject> {
  const first = await run((tx, viewer) => next(tx, viewer, trackerId, body))
  let accounts: Awaited<ReturnType<typeof askAccounts>> | null = null
  if (first.turnsOn) {
    try {
      accounts = await askAccounts(deps.connections, caller.orgId, first.tracker, AbortSignal.timeout(20_000))
    } catch (err) {
      const problem = err instanceof TrackerError ? err : connectionProblem(err)
      if (!problem) throw err
      throw new ApiError('conflict', 'The tracker did not say whose account the connection is. Nothing was changed.', { details: { reason: 'tracker_refused', problem: problem.code } })
    }
  }
  return run(async (tx, viewer) => {
    const { tracker, before, after } = await next(tx, viewer, trackerId, body, { lock: true })
    const now = new Date(deps.now())
    const saved = await saveAgentProject(tx, trackerId, after, before.version, caller.userId, now)
    if (!saved) throw changedMeanwhile((await agentProject(tx, trackerId))?.version ?? 0)
    if (accounts) {
      await saveAccounts(tx, trackerId, accounts, now)
      await noteProblem(tx, trackerId, null, now)
    }
    await record(tx, deps, caller, 'specs.tracker.agent_starts_changed', { type: 'tracker_project', id: trackerId }, {
      project_id: tracker.projectId, assigned: after.assigned, mentioned: after.mentioned, roles: after.startedBy.roles, people: after.startedBy.people.length, repository_id: after.repositoryId,
    })
    return oneTicketStarts(tx, viewer, trackerId)
  })
}

export async function updateTicketWriting(tx: OrgTx, deps: SettingsDeps, caller: ConnectionCaller, body: UpdateTicketWritingBody): Promise<TicketWritingSettings> {
  const before = await writingOf(tx, { lock: true })
  if (before.version !== body.version) throw changedMeanwhile(before.version)
  const to = { status: body.status ?? before.status, questions: body.questions ?? before.questions, report: body.report ?? before.report }
  if (!(await saveWriting(tx, to, before.version, caller.userId, new Date(deps.now())))) throw changedMeanwhile((await writingOf(tx)).version)
  await record(tx, deps, caller, 'automations.ticket_writing_changed', { type: 'organization', id: caller.orgId }, to)
  return writesJson(tx)
}
