/**
 * The rows of requests between projects (SGN-5, `project_requests`): reading and locking them, what each side sees of
 * one, and the settings of a receiving project (`spec_projects.settings.requests`). `service.ts` changes them for people,
 * `links.ts` when a work item changes, `reminders.ts` when nobody answers.
 *
 * A row holds both sides; `summaryJson` is the one place that decides what a side sees of the other: the project's name,
 * the key of its work item, and nothing else.
 */
import type { OrgTx } from '@nexgile/db'
import {
  PROJECT_REQUEST_LIMITS,
  projectRequestKey,
  workItemKey,
  type ProjectRequest,
  type ProjectRequestSettings,
  type ProjectRequestSide,
  type ProjectRequestState,
  type ProjectRequestSummary,
  type ProjectRequestWarning,
  type WorkItemStatus,
} from '@nexgile/platform-client'
import { addWorkingDays } from '@nexgile/spec-model/urgent-fix'
import { ApiError } from '../../http/errors.ts'
import { allowedSpecsActions, findLiveProject, readOnlyRow, viewableProjectCondition, type SpecsAction } from '../authz.ts'
import { uuidArray } from '../work-items/rules.ts'

export const PROJECT_REQUESTS_FLAG = 'specs.project_requests'

/** While a request is in one of these, the item it was sent for waits. */
export const OPEN_REQUEST_STATES = ['sent', 'accepted'] as const satisfies readonly ProjectRequestState[]
export const isOpen = (state: ProjectRequestState): boolean => (OPEN_REQUEST_STATES as readonly string[]).includes(state)

export interface RequestRow {
  id: string
  number: number
  /** The asking project. */
  projectId: string
  projectKey: string
  projectName: string
  /** Archived, or its system was switched off, so that it can only be read: nothing changes there any more, and nobody is told. */
  projectClosed: boolean
  /** The receiving project; null once it is deleted for good. */
  toProjectId: string | null
  toProjectKey: string | null
  toProjectName: string
  /** The same, or deleted for good. */
  toProjectClosed: boolean
  title: string
  need: string
  /** `YYYY-MM-DD`. */
  neededBy: string
  state: ProjectRequestState
  acceptedFor: string | null
  reason: string | null
  /** The item it was sent for; `itemHidden`: its spec is deleted. */
  itemId: string | null
  itemNumber: number | null
  itemTitle: string | null
  itemStatus: WorkItemStatus | null
  itemAssigneeId: string | null
  itemHidden: boolean
  /** The spec it was sent for. */
  specId: string | null
  specSlug: string | null
  specTitle: string | null
  specHidden: boolean
  /** The item that answers, of the receiving project. */
  answerId: string | null
  answerNumber: number | null
  answerTitle: string | null
  answerStatus: WorkItemStatus | null
  answerHidden: boolean
  createdBy: string | null
  createdByName: string | null
  answeredBy: string | null
  answeredByName: string | null
  sentAt: Date
  answeredAt: Date | null
  version: number
  sentUs: string
}

export const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10)

/** The rows `where` picks (`r` is the request); `tail` orders and limits them. */
export function requestsOf(tx: OrgTx, where: ReturnType<OrgTx['fragment']>, tail: ReturnType<OrgTx['fragment']> = tx.fragment`order by r.sent_at desc, r.id desc`): Promise<RequestRow[]> {
  return tx.named('specs.project_requests.read')<RequestRow>`
    select r.id, r.number, r.project_id as "projectId", ap.key as "projectKey", ap.name as "projectName", (ap.archived_at is not null or ${readOnlyRow(tx, tx.fragment`ap`)}) as "projectClosed",
      r.to_project_id as "toProjectId", tp.key as "toProjectKey", coalesce(tp.name, r.to_project_name) as "toProjectName", (tp.id is null or tp.archived_at is not null or ${readOnlyRow(tx, tx.fragment`tp`)}) as "toProjectClosed",
      r.title, r.need, r.needed_by::text as "neededBy", r.state, r.accepted_for::text as "acceptedFor", r.refusal_reason as reason,
      r.item_id as "itemId", i.number as "itemNumber", i.title as "itemTitle", i.status as "itemStatus", i.assignee_user_id as "itemAssigneeId", coalesce(si.deleted_at is not null, false) as "itemHidden",
      r.spec_id as "specId", s.slug as "specSlug", s.title as "specTitle", coalesce(s.deleted_at is not null, false) as "specHidden",
      r.answer_item_id as "answerId", a.number as "answerNumber", a.title as "answerTitle", a.status as "answerStatus", coalesce(sa.deleted_at is not null, false) as "answerHidden",
      r.created_by as "createdBy", cb.display_name as "createdByName", r.answered_by as "answeredBy", ab.display_name as "answeredByName",
      r.sent_at as "sentAt", r.answered_at as "answeredAt", r.version, (extract(epoch from r.sent_at) * 1000000)::bigint::text as "sentUs"
    from project_requests r
    join spec_projects ap on ap.org_id = r.org_id and ap.id = r.project_id
    left join spec_projects tp on tp.org_id = r.org_id and tp.id = r.to_project_id
    left join work_items i on i.org_id = r.org_id and i.id = r.item_id
    left join specs si on si.org_id = i.org_id and si.id = i.spec_id
    left join specs s on s.org_id = r.org_id and s.id = r.spec_id
    left join work_items a on a.org_id = r.org_id and a.id = r.answer_item_id
    left join specs sa on sa.org_id = a.org_id and sa.id = a.spec_id
    left join users cb on cb.id = r.created_by
    left join users ab on ab.id = r.answered_by
    where r.org_id = ${tx.orgId} and ${where} ${tail}`
}

export const keyOfRequest = (r: Pick<RequestRow, 'projectKey' | 'number'>): string => projectRequestKey(r.projectKey, r.number)

/** The side `projectId` is on, or null: the request is none of its business. */
export function sideOf(r: Pick<RequestRow, 'projectId' | 'toProjectId'>, projectId: string): ProjectRequestSide | null {
  if (r.projectId === projectId) return 'asked'
  return r.toProjectId === projectId ? 'received' : null
}

/** The request as a project of one of its two sides finds it, or 404. */
export async function readRequest(tx: OrgTx, projectId: string, requestId: string): Promise<{ row: RequestRow; side: ProjectRequestSide }> {
  const [row] = await requestsOf(tx, tx.fragment`r.id = ${requestId}::uuid`)
  const side = row ? sideOf(row, projectId) : null
  if (!row || !side) throw new ApiError('not_found')
  return { row, side }
}

/** `readRequest`, with the request's row locked first. */
export async function lockRequest(tx: OrgTx, projectId: string, requestId: string): Promise<{ row: RequestRow; side: ProjectRequestSide }> {
  await tx.named('specs.project_requests.lock_row')`select 1 from project_requests where org_id = ${tx.orgId} and id = ${requestId} for update`
  return readRequest(tx, projectId, requestId)
}

// ── what is wrong with one ──────────────────────────────────────────────────

/** The item that answers was canceled or is gone (with its spec, or for good). */
export const answerGone = (r: Pick<RequestRow, 'answerId' | 'answerStatus' | 'answerHidden'>): boolean => r.answerId === null || r.answerHidden || r.answerStatus === 'canceled'

/** What the request was sent for was canceled or is gone. */
export function askingGone(r: Pick<RequestRow, 'itemId' | 'itemStatus' | 'itemHidden' | 'specId' | 'specHidden'>): boolean {
  if (r.itemId) return r.itemHidden || r.itemStatus === 'canceled'
  return r.specId === null || r.specHidden
}

/** The day from which a request sent at `sentAt` counts as unanswered. */
export const unansweredFrom = (sentAt: Date): string => addWorkingDays(dayOf(sentAt.getTime()), PROJECT_REQUEST_LIMITS.unansweredWorkingDays)

/** What somebody on `side` should look at, on the day `today`. */
export function warningsOf(r: RequestRow, side: ProjectRequestSide, today: string): ProjectRequestWarning[] {
  if (!isOpen(r.state)) return []
  const out: ProjectRequestWarning[] = []
  if (r.state === 'accepted' && r.acceptedFor !== null && r.acceptedFor > r.neededBy) out.push('late')
  if (r.state === 'sent' && today >= unansweredFrom(r.sentAt)) out.push('unanswered')
  if (r.state === 'accepted' && answerGone(r)) out.push('item_canceled')
  if (askingGone(r)) out.push('asking_canceled')
  if (side === 'asked' ? r.toProjectClosed : r.projectClosed) out.push('project_gone')
  return out
}

/** SQL: the request `r` is open and comes later than it is needed, or was needed before the day `today`. */
export const lateRequest = (tx: OrgTx, today: string) => tx.fragment`r.state in ('sent', 'accepted') and (r.accepted_for > r.needed_by or r.needed_by < ${today}::date)`

// ── settings of a receiving project ─────────────────────────────────────────

export interface RequestSettings {
  allowed: boolean
  personId: string | null
}

/** The project's settings; until somebody says so, a project the whole organisation sees takes requests, a private one does not. */
export function requestSettingsOf(settings: unknown, visibility: 'private' | 'organisation'): RequestSettings {
  const own = (settings as { requests?: unknown } | null)?.requests
  const given = own && typeof own === 'object' ? (own as Record<string, unknown>) : {}
  return {
    allowed: typeof given.allowed === 'boolean' ? given.allowed : visibility === 'organisation',
    personId: typeof given.personId === 'string' ? given.personId : null,
  }
}

/** SQL: whether the project `p` takes requests (`requestSettingsOf`'s rule). */
export const takesRequests = (tx: OrgTx) => tx.fragment`(coalesce((p.settings #>> '{requests,allowed}')::boolean, p.visibility = 'organisation') and not ${readOnlyRow(tx)})`

export async function readRequestSettings(tx: OrgTx, projectId: string, forUpdate = false): Promise<RequestSettings | null> {
  const lock = forUpdate ? tx.fragment`for no key update` : tx.fragment``
  const [row] = await tx.named('specs.project_requests.settings')<{ settings: unknown; visibility: 'private' | 'organisation' }>`
    select settings, visibility from spec_projects where org_id = ${tx.orgId} and id = ${projectId} and archived_at is null ${lock}`
  return row ? requestSettingsOf(row.settings, row.visibility) : null
}

export async function settingsJson(tx: OrgTx, s: RequestSettings): Promise<ProjectRequestSettings> {
  if (!s.personId) return { allowed: s.allowed, person: null }
  // someone who left the organisation is named no more
  const [row] = await tx.named('specs.project_requests.settings_person')<{ displayName: string | null }>`
    select u.display_name as "displayName" from memberships m join users u on u.id = m.user_id where m.org_id = ${tx.orgId} and m.user_id = ${s.personId}`
  return { allowed: s.allowed, person: row ? { userId: s.personId, displayName: row.displayName?.slice(0, 200) ?? null } : null }
}

// ── who may do what ─────────────────────────────────────────────────────────

/** The specs actions `userId` has on the live project; none when it is gone or they have no role on it. */
export async function projectActionsOf(tx: OrgTx, projectId: string, userId: string): Promise<ReadonlySet<SpecsAction>> {
  const project = await findLiveProject(tx, projectId)
  return new Set(project ? (await allowedSpecsActions(tx, { userId }, project)).allowed : [])
}

/** Whether `userId` answers for the receiving project: its Owners and Admins, and the person it names while they may write there. */
export async function mayAnswer(tx: OrgTx, projectId: string, userId: string): Promise<boolean> {
  const actions = await projectActionsOf(tx, projectId, userId)
  if (actions.has('project.manage')) return true
  return actions.has('workItem.write') && (await readRequestSettings(tx, projectId))?.personId === userId
}

/** The keys of those of `projectIds` that are live and that `userId` may see. */
export async function visibleProjectKeys(tx: OrgTx, userId: string, projectIds: ReadonlyArray<string | null>): Promise<Map<string, string>> {
  const ids = [...new Set(projectIds.filter((id): id is string => id !== null))]
  if (ids.length === 0) return new Map()
  const [me] = await tx.named('specs.project_requests.org_role')<{ role: 'owner' | 'admin' | 'editor' | 'viewer' }>`select role from memberships where org_id = ${tx.orgId} and user_id = ${userId}`
  if (!me) return new Map()
  const rows = await tx.named('specs.project_requests.visible_projects')<{ id: string; key: string }>`
    select p.id, p.key from spec_projects p left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${userId}
    where p.org_id = ${tx.orgId} and p.archived_at is null and p.id = any(${uuidArray(ids)}::uuid[]) and ${viewableProjectCondition(tx, me.role)}`
  return new Map(rows.map((r) => [r.id, r.key]))
}

// ── JSON ────────────────────────────────────────────────────────────────────

const iso = (d: Date | null): string | null => (d ? new Date(d).toISOString() : null)

export interface RequestView {
  side: ProjectRequestSide
  today: string
  /** `visibleProjectKeys` of the reader. */
  keys: ReadonlyMap<string, string>
}

/** What a reader on `side` sees of a request: its own side's item, and of the other its project's name and its item's key. */
export function summaryJson(r: RequestRow, v: RequestView): ProjectRequestSummary {
  const asked = v.side === 'asked'
  const itemKey = r.itemId && r.itemNumber !== null && !r.itemHidden ? workItemKey(r.projectKey, r.itemNumber) : null
  const answerKey = r.answerId && r.answerNumber !== null && r.toProjectKey && !r.answerHidden ? workItemKey(r.toProjectKey, r.answerNumber) : null
  const item = asked
    ? itemKey && { id: r.itemId!, key: itemKey, title: r.itemTitle ?? '', status: r.itemStatus! }
    : answerKey && { id: r.answerId!, key: answerKey, title: r.answerTitle ?? '', status: r.answerStatus! }
  const otherId = asked ? r.toProjectId : r.projectId
  return {
    id: r.id,
    key: keyOfRequest(r),
    side: v.side,
    title: r.title,
    neededBy: r.neededBy,
    state: r.state,
    acceptedFor: r.acceptedFor,
    sentAt: iso(r.sentAt)!,
    answeredAt: iso(r.answeredAt),
    project: { name: asked ? r.toProjectName : r.projectName, key: (otherId && v.keys.get(otherId)) ?? null, gone: asked ? r.toProjectClosed : r.projectClosed },
    item: item || null,
    spec: asked && r.specId && !r.specHidden ? { id: r.specId, slug: r.specSlug ?? '', title: r.specTitle ?? '' } : null,
    otherItemKey: asked ? answerKey : itemKey,
    warnings: warningsOf(r, v.side, v.today),
    version: r.version,
  }
}

/** What `userId` may do with the request now, on their side. */
export async function allowedActs(tx: OrgTx, r: RequestRow, side: ProjectRequestSide, userId: string): Promise<ProjectRequest['allowed']> {
  if (side === 'asked') {
    if (!isOpen(r.state) || !(await projectActionsOf(tx, r.projectId, userId)).has('workItem.write')) return []
    return r.toProjectClosed ? ['withdraw'] : ['edit', 'withdraw']
  }
  if (!r.toProjectId || r.state === 'withdrawn' || r.state === 'done' || !(await mayAnswer(tx, r.toProjectId, userId))) return []
  const out: ProjectRequest['allowed'] = []
  if (!r.projectClosed && mayAccept(r)) out.push('accept')
  if (r.state !== 'refused') out.push('refuse')
  if (r.state === 'accepted' && !answerGone(r)) out.push('move')
  return out
}

/** A request takes a yes when nobody said one, when it was refused, or when the item that answered is gone. */
export const mayAccept = (r: RequestRow): boolean => r.state === 'sent' || r.state === 'refused' || (r.state === 'accepted' && answerGone(r))

export async function requestJson(tx: OrgTx, r: RequestRow, side: ProjectRequestSide, userId: string, today: string): Promise<ProjectRequest> {
  const keys = await visibleProjectKeys(tx, userId, [side === 'asked' ? r.toProjectId : r.projectId])
  const [who, name] = side === 'asked' ? [r.createdBy, r.createdByName] : [r.answeredBy, r.answeredByName]
  return {
    ...summaryJson(r, { side, today, keys }),
    need: r.need,
    reason: r.reason,
    by: who ? { userId: who, displayName: name?.slice(0, 200) ?? null } : null,
    allowed: await allowedActs(tx, r, side, userId),
  }
}

// ── counting ────────────────────────────────────────────────────────────────

/** The open requests of each list of a project. */
export async function countOpen(tx: OrgTx, projectId: string): Promise<{ asked: number; received: number }> {
  const [row] = await tx.named('specs.project_requests.count')<{ asked: number; received: number }>`
    select (select count(*)::int from project_requests where org_id = ${tx.orgId} and project_id = ${projectId} and state in ('sent', 'accepted')) as asked,
      (select count(*)::int from project_requests where org_id = ${tx.orgId} and to_project_id = ${projectId} and state in ('sent', 'accepted')) as received`
  return row ?? { asked: 0, received: 0 }
}
