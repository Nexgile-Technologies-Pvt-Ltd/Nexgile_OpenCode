/**
 * What people do with requests between projects (SGN-5): the asking project sends, edits and withdraws; the receiving
 * one accepts with a date, refuses with a reason and moves the date. The routes decide who may stand on a side
 * (`routes.ts`); who answers for the receiving one is `mayAnswer`, checked here.
 *
 * - **Accepted.** Without a work item, one is made in the receiving project from the title and the need; with one, that
 *   item answers. The date promised becomes its due date, and from then on follows it (`links.ts`), so the two never
 *   differ. A finished item makes the request done at once.
 * - An item that is there already is refused when it waits for the asking one (`refuseCircle`).
 * - The request's key is written to the line of the asking item in `tasks.md` while the request stands (sent, accepted or
 *   done), by the write-back every record change of a work item uses.
 * - Rows are locked in one order, work item before request, as a change of the item does.
 * - Every change takes the version it was made on (409 `version_conflict`) and writes `specs.project_request.*` in the
 *   actor's own project, and in the other one without the person: ids, keys, dates and fields, never a word of the
 *   request.
 */
import type { OrgTx } from '@nexgile/db'
import {
  PROJECT_REQUEST_LIMITS,
  WORK_ITEM_REF_PATTERN,
  type AcceptProjectRequestBody,
  type CreateProjectRequestBody,
  type ProjectRequestSettings,
  type RefuseProjectRequestBody,
  type UpdateProjectRequestBody,
  type UpdateProjectRequestSettingsBody,
} from '@nexgile/platform-client'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { requireUnchanged } from '../../http/unchanged.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { createSpecsNotifier } from '../../notifications/producers.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import type { SpecsChangeActor } from '../store.ts'
import { enqueueReconcile } from '../work-items/queue.ts'
import { findItem, readItem, type WorkItemRow } from '../work-items/records.ts'
import { createWorkItem, updateWorkItem, type WorkItemsContext } from '../work-items/service.ts'
import { lockCircles, refuseCircle } from './links.ts'
import { tellAskers, tellReceivers } from './people.ts'
import {
  answerGone,
  dayOf,
  isOpen,
  keyOfRequest,
  lockRequest,
  mayAccept,
  mayAnswer,
  projectActionsOf,
  readRequest,
  readRequestSettings,
  settingsJson,
  takesRequests,
  type RequestRow,
} from './store.ts'

/** What the functions here write with: the context of a work item change, with a notifier. */
export function requestWrites(deps: AppDeps): WorkItemsContext {
  return {
    audit: deps.auditSink,
    now: deps.now,
    onLimit: (limit) => deps.metrics.specsLimitReached.inc({ limit }),
    onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
    logger: deps.logger,
    notifier: createSpecsNotifier(deps.notifier),
  }
}

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
const refused = (reason: string, message: string) => new ApiError('conflict', message, { details: { reason } })

type RequestVerb = Extract<Parameters<typeof recordSpecsEvent>[2]['verb'], `specs.project_request.${string}`>
type SideVerb = Exclude<RequestVerb, 'specs.project_request.settings_changed'>
type Extra<V extends SideVerb> = Omit<AuditDetailsOf<V>, 'project_id' | 'request' | 'side'>

/** The change in the feed and the audit log of both projects: the actor in their own, nobody in the other. */
async function record<V extends SideVerb>(tx: OrgTx, w: WorkItemsContext, r: RequestRow, actor: SpecsChangeActor, side: 'asked' | 'received', verb: V, extra: Extra<V>): Promise<void> {
  for (const at of ['asked', 'received'] as const) {
    const projectId = at === 'asked' ? r.projectId : r.toProjectId
    if (!projectId || (at === 'asked' ? r.projectClosed : r.toProjectClosed)) continue
    const data = { project_id: projectId, request: keyOfRequest(r), side: at, ...extra } as unknown as AuditDetailsOf<V>
    await recordSpecsEvent(tx, w, {
      projectId,
      verb,
      objectType: 'project_request',
      objectId: r.id,
      ...(at === side ? { ...eventActor(actor), meta: actor.meta } : { source: 'system' as const, actorUserId: null }),
      data,
    })
  }
}

/** The asking item's line of `tasks.md` names the requests that stand: written again after this change. */
async function writeLine(tx: OrgTx, r: RequestRow): Promise<void> {
  if (!r.itemId) return
  const [item] = await tx.named('specs.project_requests.item_spec')<{ specId: string | null }>`select spec_id as "specId" from work_items where org_id = ${tx.orgId} and id = ${r.itemId}`
  if (item?.specId) await enqueueReconcile(tx, item.specId, { itemId: r.id, version: r.version })
}

/** The request, locked, at the version the change was made on, seen from the side the change belongs to. */
async function changed(tx: OrgTx, projectId: string, requestId: string, version: number, side: 'asked' | 'received'): Promise<RequestRow> {
  const found = await lockRequest(tx, projectId, requestId)
  if (found.side !== side) throw otherSide(side)
  if (found.row.version !== version) throw new ApiError('version_conflict', undefined, { details: { version: found.row.version } })
  return found.row
}

const otherSide = (side: 'asked' | 'received') =>
  refused('other_side', side === 'asked' ? 'Only the project that sent this request can change it.' : 'Only the project this request was sent to can answer it.')
const closed = (r: RequestRow) => refused(r.state, 'This request is not open any more.')

// ── the asking side ─────────────────────────────────────────────────────────

/** What is needed, as it may be stored: personal data the organisation hides is masked, and markers may not make it too long. */
async function storedNeed(tx: OrgTx, text: string): Promise<string> {
  const need = await enforceText(tx, text, PROJECT_REQUEST_LIMITS.needBytes)
  if (Buffer.byteLength(need) > PROJECT_REQUEST_LIMITS.needBytes) throw invalid('body.need', `must be at most ${PROJECT_REQUEST_LIMITS.needBytes} bytes`)
  return need
}

async function count(tx: OrgTx, where: ReturnType<OrgTx['fragment']>): Promise<number> {
  const [row] = await tx.named('specs.project_requests.open_count')<{ n: number }>`
    select count(*)::int as n from project_requests where org_id = ${tx.orgId} and state in ('sent', 'accepted') and ${where}`
  return row?.n ?? 0
}

function limitReached(w: WorkItemsContext, limit: 'open_requests_per_item' | 'open_requests_per_project', max: number): ApiError {
  w.logger?.info('Specs limit reached', { event: 'specs.limit_reached', limit })
  return new ApiError('limit_reached', `The limit ${limit} (${max}) is reached.`, { details: { limit, max } })
}

/** Sends a request to a project that takes them, for an open work item or a spec of the asking one. */
export async function createRequest(tx: OrgTx, w: WorkItemsContext, actor: SpecsChangeActor, projectId: string, body: CreateProjectRequestBody): Promise<string> {
  if (body.neededBy < dayOf(w.now())) throw invalid('body.neededBy', 'must not be before today')
  const [to] = await tx.named('specs.project_requests.to_project')<{ id: string; name: string }>`
    select p.id, p.name from spec_projects p
    where p.org_id = ${tx.orgId} and p.id = ${body.toProjectId} and p.id <> ${projectId} and p.archived_at is null and p.kind not in ('org_knowledge', 'private') and ${takesRequests(tx)}`
  // the same answer for a project that takes none and for one that does not exist
  if (!to) throw invalid('body.toProjectId', 'must be another project of the organisation that takes requests')
  const itemId = body.item === undefined ? null : await openItemOf(tx, projectId, body.item)
  if (body.specId) {
    const [spec] = await tx.named('specs.project_requests.spec')<{ id: string }>`select id from specs where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${body.specId} and deleted_at is null`
    if (!spec) throw invalid('body.specId', 'must be a spec of this project')
  }
  // one request of a project at a time, so that its number is free and its limits hold
  await tx.named('specs.project_requests.number_lock')`select pg_advisory_xact_lock(hashtextextended(${`project_requests:${projectId}`}, 0))`
  if (itemId && (await count(tx, tx.fragment`item_id = ${itemId}`)) >= PROJECT_REQUEST_LIMITS.openPerItem) throw limitReached(w, 'open_requests_per_item', PROJECT_REQUEST_LIMITS.openPerItem)
  if ((await count(tx, tx.fragment`project_id = ${projectId}`)) >= PROJECT_REQUEST_LIMITS.openPerProject) throw limitReached(w, 'open_requests_per_project', PROJECT_REQUEST_LIMITS.openPerProject)
  const id = Bun.randomUUIDv7()
  const at = new Date(w.now())
  const need = await storedNeed(tx, body.need)
  await tx.named('specs.project_requests.insert')`
    insert into project_requests (id, org_id, project_id, number, item_id, spec_id, to_project_id, to_project_name, title, need, needed_by, created_by, sent_at, updated_at)
    select ${id}, ${tx.orgId}, ${projectId}, coalesce(max(number), 0) + 1, ${itemId}::uuid, ${body.specId ?? null}::uuid, ${to.id}, ${to.name}, ${body.title}, ${need}, ${body.neededBy}::date, ${actor.userId}, ${at}, ${at}
    from project_requests where org_id = ${tx.orgId} and project_id = ${projectId}`
  const { row } = await readRequest(tx, projectId, id)
  await record(tx, w, row, actor, 'asked', 'specs.project_request.sent', { needed_by: row.neededBy })
  await writeLine(tx, row)
  await tellReceivers(tx, w.notifier, row, null, actor.userId)
  return id
}

/** The open work item of the project `ref` names, or 400. */
async function openItemOf(tx: OrgTx, projectId: string, ref: string): Promise<string> {
  const item = await itemOf(tx, projectId, ref)
  if (item.status === 'done' || item.status === 'canceled') throw invalid('body.item', 'must be a work item that is not done or canceled')
  return item.id
}

async function itemOf(tx: OrgTx, projectId: string, ref: string, forUpdate = false): Promise<WorkItemRow> {
  const found = WORK_ITEM_REF_PATTERN.test(ref) ? await findItem(tx, ref) : null
  const item = found?.projectId === projectId ? await readItem(tx, found.id, { forUpdate }) : null
  if (!item) throw invalid('body.item', 'must be a work item of this project')
  return item
}

export async function updateRequest(tx: OrgTx, w: WorkItemsContext, actor: SpecsChangeActor, projectId: string, requestId: string, body: UpdateProjectRequestBody): Promise<void> {
  const r = await changed(tx, projectId, requestId, body.version, 'asked')
  if (!isOpen(r.state)) throw closed(r)
  if (r.toProjectClosed) throw refused('project_gone', 'The other project is archived or can only be read: withdraw this request.')
  const title = body.title ?? r.title
  const need = body.need === undefined || body.need === r.need ? r.need : await storedNeed(tx, body.need)
  const neededBy = body.neededBy ?? r.neededBy
  if (neededBy !== r.neededBy && neededBy < dayOf(w.now())) throw invalid('body.neededBy', 'must not be before today')
  const fields = [...(title !== r.title ? ['title' as const] : []), ...(need !== r.need ? ['need' as const] : []), ...(neededBy !== r.neededBy ? ['needed_by' as const] : [])]
  if (fields.length === 0) return
  await tx.named('specs.project_requests.update')`
    update project_requests set title = ${title}, need = ${need}, needed_by = ${neededBy}::date, version = version + 1, updated_at = ${new Date(w.now())} where org_id = ${tx.orgId} and id = ${r.id}`
  const { row } = await readRequest(tx, projectId, requestId)
  await record(tx, w, row, actor, 'asked', 'specs.project_request.edited', { fields })
  await tellReceivers(tx, w.notifier, row, 'edited', actor.userId)
}

/** Takes the request back, for good; the item that was made or linked for it stays as it is. */
export async function withdrawRequest(tx: OrgTx, w: WorkItemsContext, actor: SpecsChangeActor, projectId: string, requestId: string, version: number): Promise<void> {
  const r = await changed(tx, projectId, requestId, version, 'asked')
  if (!isOpen(r.state)) throw closed(r)
  const at = new Date(w.now())
  await tx.named('specs.project_requests.withdraw')`
    update project_requests set state = 'withdrawn', closed_at = ${at}, version = version + 1, updated_at = ${at} where org_id = ${tx.orgId} and id = ${r.id}`
  const { row } = await readRequest(tx, projectId, requestId)
  await record(tx, w, row, actor, 'asked', 'specs.project_request.withdrawn', {})
  await writeLine(tx, row)
  await tellReceivers(tx, w.notifier, row, 'withdrawn', actor.userId)
}

// ── the receiving side ──────────────────────────────────────────────────────

/** 403 unless the person answers for the project; 409 when the request came from it. */
async function requireAnswer(tx: OrgTx, projectId: string, requestId: string, userId: string): Promise<RequestRow> {
  const { row, side } = await readRequest(tx, projectId, requestId)
  if (side !== 'received') throw otherSide('received')
  if (!(await mayAnswer(tx, projectId, userId))) throw new ApiError('forbidden')
  return row
}

/** A due date before the item's own start date is refused by the work item; here it is the date of the promise. */
async function setDueDate(tx: OrgTx, w: WorkItemsContext, actor: SpecsChangeActor, itemId: string, date: string): Promise<void> {
  try {
    await updateWorkItem(tx, w, actor, itemId, { dueDate: date }, { ignoreVersion: true })
  } catch (err) {
    if (err instanceof ApiError && err.code === 'validation_failed') throw invalid('body.date', 'must not be before the start date of the work item')
    throw err
  }
}

export async function acceptRequest(tx: OrgTx, w: WorkItemsContext, actor: SpecsChangeActor, projectId: string, requestId: string, body: AcceptProjectRequestBody): Promise<void> {
  await requireAnswer(tx, projectId, requestId, actor.userId)
  if (body.date < dayOf(w.now())) throw invalid('body.date', 'must not be before today')
  if (body.item !== undefined) await lockCircles(tx, null)
  const given = body.item === undefined ? null : await itemOf(tx, projectId, body.item, true)
  if (given?.status === 'canceled') throw invalid('body.item', 'must not be a canceled work item')
  const r = await changed(tx, projectId, requestId, body.version, 'received')
  if (!mayAccept(r)) throw r.state === 'accepted' ? refused('accepted', 'This request is accepted already: change its date instead.') : closed(r)
  if (r.projectClosed) throw refused('project_gone', 'The project that asked is archived or can only be read.')
  if (given && given.status !== 'done') await setDueDate(tx, w, actor, given.id, body.date)
  const item = given ?? (await createWorkItem(tx, w, actor, projectId, { title: r.title, description: { purpose: r.need }, dueDate: body.date }))
  const done = item.status === 'done'
  const at = new Date(w.now())
  await tx.named('specs.project_requests.accept')`
    update project_requests set state = ${done ? 'done' : 'accepted'}, accepted_for = ${body.date}::date, answer_item_id = ${item.id}, refusal_reason = null, answered_by = ${actor.userId}, answered_at = ${at},
      closed_at = ${done ? at : null}, version = version + 1, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${r.id}`
  const { row } = await readRequest(tx, projectId, requestId)
  await record(tx, w, row, actor, 'received', 'specs.project_request.accepted', { accepted_for: body.date, late: body.date > r.neededBy, item: given ? 'linked' : 'made' })
  if (r.state === 'refused') await writeLine(tx, row)
  await tellAskers(tx, w.notifier, row, done ? 'done' : 'accepted', actor.userId)
  if (given && r.itemId) await refuseCircle(tx, r.itemId, given.id)
}

export async function refuseRequest(tx: OrgTx, w: WorkItemsContext, actor: SpecsChangeActor, projectId: string, requestId: string, body: RefuseProjectRequestBody): Promise<void> {
  await requireAnswer(tx, projectId, requestId, actor.userId)
  const r = await changed(tx, projectId, requestId, body.version, 'received')
  if (!isOpen(r.state)) throw closed(r)
  const at = new Date(w.now())
  const reason = await enforceText(tx, body.reason, PROJECT_REQUEST_LIMITS.reasonChars)
  await tx.named('specs.project_requests.refuse')`
    update project_requests set state = 'refused', refusal_reason = ${reason}, accepted_for = null, answer_item_id = null, answered_by = ${actor.userId}, answered_at = ${at}, closed_at = ${at},
      version = version + 1, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${r.id}`
  const { row } = await readRequest(tx, projectId, requestId)
  await record(tx, w, row, actor, 'received', 'specs.project_request.refused', {})
  await writeLine(tx, row)
  await tellAskers(tx, w.notifier, row, 'refused', actor.userId)
}

/** Another promised date: the due date of the item that answers, which the request follows (`requestsFollowItem`). */
export async function moveRequest(tx: OrgTx, w: WorkItemsContext, actor: SpecsChangeActor, projectId: string, requestId: string, version: number, date: string): Promise<void> {
  const before = await requireAnswer(tx, projectId, requestId, actor.userId)
  if (date < dayOf(w.now())) throw invalid('body.date', 'must not be before today')
  if (before.answerId) await readItem(tx, before.answerId, { forUpdate: true })
  const r = await changed(tx, projectId, requestId, version, 'received')
  if (r.state !== 'accepted') throw refused(r.state, 'Only a request that is accepted has a date to change.')
  if (answerGone(r)) throw refused('item_canceled', 'The work item that answers is gone: accept the request again, or refuse it.')
  await setDueDate(tx, w, actor, r.answerId!, date)
}

// ── settings ────────────────────────────────────────────────────────────────

export async function updateRequestSettings(tx: OrgTx, w: WorkItemsContext, actor: SpecsChangeActor, projectId: string, next: UpdateProjectRequestSettingsBody): Promise<ProjectRequestSettings> {
  const current = await readRequestSettings(tx, projectId, true)
  if (!current) throw new ApiError('not_found')
  // as the page has them: someone who left the organisation is named no more
  if (next.expected) requireUnchanged({ ...next.expected, personId: next.expected.personId?.toLowerCase() ?? null }, { allowed: current.allowed, personId: (await settingsJson(tx, current)).person?.userId ?? null })
  const personId = next.personId?.toLowerCase() ?? null
  if (personId && personId !== current.personId && !(await projectActionsOf(tx, projectId, personId)).has('workItem.write')) throw invalid('body.personId', 'must be a member of the project who may edit work items')
  const fields = [...(next.allowed !== current.allowed ? ['allowed' as const] : []), ...(personId !== current.personId ? ['person' as const] : [])]
  // a default that somebody confirms is written too: it no longer follows who sees the project
  await tx.named('specs.project_requests.settings_update')`
    update spec_projects set settings = jsonb_set(settings, '{requests}', ${JSON.stringify({ allowed: next.allowed, personId })}::text::jsonb), updated_at = greatest(updated_at, ${new Date(w.now())})
    where org_id = ${tx.orgId} and id = ${projectId}`
  if (fields.length > 0) {
    await recordSpecsEvent(tx, w, {
      projectId,
      verb: 'specs.project_request.settings_changed',
      objectType: 'spec_project',
      objectId: projectId,
      ...eventActor(actor),
      data: { project_id: projectId, fields, allowed: next.allowed },
      meta: actor.meta,
    })
  }
  return settingsJson(tx, { allowed: next.allowed, personId })
}

