/**
 * Saved views and phases of a project's work items (SPC-11 steps 1 and 2).
 *
 * Saved views (`spec_saved_views`): a personal view is seen by its owner only, a shared one by everyone who can view
 * the project; another person's personal view is not found (404), whoever asks. Sharing needs `specs.workItem.write`
 * (the route checks it); a shared view is changed by its owner and by the project's admins (`specs.project.manage`).
 * The stored query is the parsed `WorkItemViewQuery`, parsed again on every read: a query that no longer parses is
 * answered with `outdated: true` (`specs_views_outdated_total`) and never used. A person who leaves the organisation
 * loses their personal views in the same transaction (`registerSavedViewHooks`); their shared views stay, owned by
 * "Former member", and admins may change them.
 *
 * Phases (`spec_project_phases`): a name unique in the project (ignoring case), a position (the others shift), and
 * dates. Deleting a phase moves its items to "No phase", each with a history row and a new version. Phase changes are
 * recorded with `recordSpecsEvent` (object type `phase`), so the views hear `phase.changed`.
 */
import type { OrgTx } from '@nexgile/db'
import {
  statusNameKey,
  VIEW_LIMITS,
  WorkItemViewQuery,
  type CreateSavedViewBody,
  type CreateWorkItemPhaseBody,
  type SavedView,
  type SavedViewKind,
  type UpdateSavedViewBody,
  type UpdateWorkItemPhaseBody,
  type ViewLayout,
  type WorkItemPhase,
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { refuseOverwriting } from '../../http/meanwhile.ts'
import { registerOnMemberRemoved } from '../../modules/orgs/hooks.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { HAS_LEFT } from '../guests/former.ts'
import type { WorkItemActor, WorkItemsContext } from './service.ts'
import { uuidArray } from './rules.ts'
import { ofToday } from '../past-work/today.ts'

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

function limitReached(c: WorkItemsContext, limit: 'saved_views_per_person' | 'shared_views_per_project' | 'phases_per_project', max: number): ApiError {
  c.logger?.info('Work item limit reached', { event: 'specs.limit_reached', limit })
  return new ApiError('limit_reached', `The limit ${limit} (${max}) is reached.`, { details: { limit, max } })
}

// ---- saved views ----

export interface SavedViewRow {
  id: string
  projectId: string | null
  ownerId: string | null
  ownerName: string | null
  ownerFormer: boolean
  name: string
  kind: SavedViewKind
  query: Record<string, unknown>
  layout: Record<string, unknown>
  shared: boolean
  position: number
  createdAt: Date
  updatedAt: Date
}

const VIEW_COLUMNS = (tx: OrgTx) => tx.fragment`
  v.id, v.project_id as "projectId", v.owner_user_id as "ownerId", u.display_name as "ownerName",
  (v.owner_user_id is not null and ${HAS_LEFT(tx, tx.fragment`v.owner_user_id`)}) as "ownerFormer",
  v.name, v.kind, v.query, v.layout, v.shared, v.position, v.created_at as "createdAt", v.updated_at as "updatedAt"`

/** Whether a stored query parses with today's `WorkItemViewQuery`. */
export function viewQueryOutdated(query: unknown): boolean {
  return !WorkItemViewQuery.safeParse(query).success
}

/** A view as the API answers it, for `viewerId` (who may edit it: its owner; a shared one also an admin). */
export function viewJson(v: SavedViewRow, viewer: { userId: string; isAdmin: boolean }): SavedView {
  return {
    id: v.id,
    projectId: v.projectId,
    ownerId: v.ownerId,
    ownerName: v.ownerName ? v.ownerName.slice(0, 200) : null,
    ownerFormer: v.ownerFormer,
    name: v.name,
    kind: v.kind,
    query: v.query,
    outdated: viewQueryOutdated(v.query),
    layout: v.layout,
    shared: v.shared,
    position: v.position,
    canEdit: v.ownerId === viewer.userId || (v.shared && viewer.isAdmin),
    createdAt: v.createdAt.toISOString(),
    updatedAt: v.updatedAt.toISOString(),
  }
}

/** The views a person sees: a project's shared views and their own (`projectId`), or their "My work" views (null). */
export async function listViews(tx: OrgTx, projectId: string | null, userId: string): Promise<SavedViewRow[]> {
  if (projectId === null) {
    return tx.named('specs.views.list_my_work')<SavedViewRow>`
      select ${VIEW_COLUMNS(tx)} from spec_saved_views v left join users u on u.id = v.owner_user_id
      where v.org_id = ${tx.orgId} and v.project_id is null and v.owner_user_id = ${userId}
      order by v.position, v.created_at, v.id limit ${VIEW_LIMITS.personalPerProject}`
  }
  return tx.named('specs.views.list')<SavedViewRow>`
    select ${VIEW_COLUMNS(tx)} from spec_saved_views v left join users u on u.id = v.owner_user_id
    where v.org_id = ${tx.orgId} and v.project_id = ${projectId} and (v.shared or v.owner_user_id = ${userId})
    order by v.position, v.created_at, v.id limit ${VIEW_LIMITS.personalPerProject + VIEW_LIMITS.sharedPerProject}`
}

/** A view the person may see (a shared one of a project, or their own), or null: another person's personal view is not found. */
export async function findVisibleView(tx: OrgTx, viewId: string, userId: string, opts: { forUpdate?: boolean } = {}): Promise<SavedViewRow | null> {
  if (opts.forUpdate) await tx.named('specs.views.lock')`select id from spec_saved_views where id = ${viewId} and org_id = ${tx.orgId} for update`
  const rows = await tx.named('specs.views.read')<SavedViewRow>`
    select ${VIEW_COLUMNS(tx)} from spec_saved_views v left join users u on u.id = v.owner_user_id
    where v.id = ${viewId} and v.org_id = ${tx.orgId} and (v.shared or v.owner_user_id = ${userId})`
  return rows[0] ?? null
}

async function recordView(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, view: { id: string; projectId: string | null }, verb: 'specs.view.created' | 'specs.view.shared' | 'specs.view.deleted', data: Record<string, unknown>, objectName?: string): Promise<void> {
  if (view.projectId) {
    await recordSpecsEvent(tx, c, { projectId: view.projectId, verb, objectType: 'saved_view', objectId: view.id, ...eventActor(actor), data: data as never, ...(objectName ? { objectName } : {}), meta: actor.meta })
    return
  }
  // a view of "My work" belongs to no project: the audit row alone (it has no project feed)
  await c.audit.record(
    {
      action: verb,
      orgId: tx.orgId,
      actor: { type: 'user', id: actor.userId },
      target: { type: 'saved_view', id: view.id },
      outcome: 'success',
      details: data as never,
      requestId: actor.meta?.requestId ?? null,
      ip: actor.meta?.ip ?? null,
      userAgent: actor.meta?.userAgent ?? null,
    },
    tx,
  )
}

/** A new view of the project (or of "My work" when `projectId` is null). The route has checked who may share. */
export async function createView(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, projectId: string | null, body: CreateSavedViewBody & { query: WorkItemViewQuery }): Promise<SavedViewRow> {
  const shared = projectId !== null && body.shared === true
  await tx.named('specs.views.create_lock')`select pg_advisory_xact_lock(hashtextextended(${`saved_views:${projectId ?? 'my-work'}:${shared ? 'shared' : actor.userId}`}, 0))`
  const [{ n }] = (shared
    ? await tx.named('specs.views.count_shared')<{ n: number }>`select count(*)::int as n from spec_saved_views where org_id = ${tx.orgId} and project_id = ${projectId} and shared`
    : await tx.named('specs.views.count_own')<{ n: number }>`
        select count(*)::int as n from spec_saved_views
        where org_id = ${tx.orgId} and owner_user_id = ${actor.userId} and not shared and project_id is not distinct from ${projectId}::uuid`) as [{ n: number }]
  if (shared && n >= VIEW_LIMITS.sharedPerProject) throw limitReached(c, 'shared_views_per_project', VIEW_LIMITS.sharedPerProject)
  if (!shared && n >= VIEW_LIMITS.personalPerProject) throw limitReached(c, 'saved_views_per_person', VIEW_LIMITS.personalPerProject)
  const id = Bun.randomUUIDv7()
  const at = new Date(c.now())
  await tx.named('specs.views.insert')`
    insert into spec_saved_views (id, org_id, project_id, owner_user_id, name, kind, query, layout, shared, position, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${projectId}::uuid, ${actor.userId}, ${body.name}, ${body.kind}, ${JSON.stringify(body.query)}::text::jsonb,
            ${JSON.stringify(body.layout ?? {})}::text::jsonb, ${shared}, ${n}, ${at}, ${at})`
  await recordView(tx, c, actor, { id, projectId }, 'specs.view.created', { viewId: id, kind: body.kind, shared })
  return (await findVisibleView(tx, id, actor.userId)) as SavedViewRow
}

/** Change a view the person may edit (the route found it and checked `canEdit` and the right to share). */
export async function updateView(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, view: SavedViewRow, body: Omit<UpdateSavedViewBody, 'query' | 'layout'> & { query?: WorkItemViewQuery; layout?: ViewLayout }): Promise<SavedViewRow> {
  refuseOverwriting<NonNullable<UpdateSavedViewBody['was']>>({ name: view.name, query: view.query, layout: view.layout }, { name: body.name, query: body.query, layout: body.layout }, body.was)
  const sharing = body.shared !== undefined && body.shared !== view.shared
  if (sharing && view.projectId === null) throw invalid('body.shared', 'a view of "My work" cannot be shared')
  if (sharing && body.shared) {
    const [{ n }] = (await tx.named('specs.views.count_shared')<{ n: number }>`select count(*)::int as n from spec_saved_views where org_id = ${tx.orgId} and project_id = ${view.projectId} and shared`) as [{ n: number }]
    if (n >= VIEW_LIMITS.sharedPerProject) throw limitReached(c, 'shared_views_per_project', VIEW_LIMITS.sharedPerProject)
  }
  const at = new Date(c.now())
  await tx.named('specs.views.update')`
    update spec_saved_views set
      name = ${body.name ?? view.name},
      query = ${JSON.stringify(body.query ?? view.query)}::text::jsonb,
      layout = ${JSON.stringify(body.layout ?? view.layout)}::text::jsonb,
      shared = ${body.shared ?? view.shared},
      position = ${body.position ?? view.position},
      updated_at = ${at}
    where id = ${view.id} and org_id = ${tx.orgId}`
  if (sharing) await recordView(tx, c, actor, view, 'specs.view.shared', { viewId: view.id, kind: view.kind, shared: body.shared === true })
  const rows = await tx.named('specs.views.read_any')<SavedViewRow>`
    select ${VIEW_COLUMNS(tx)} from spec_saved_views v left join users u on u.id = v.owner_user_id where v.id = ${view.id} and v.org_id = ${tx.orgId}`
  return rows[0] as SavedViewRow
}

export async function deleteView(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, view: SavedViewRow): Promise<void> {
  await tx.named('specs.views.delete')`delete from spec_saved_views where id = ${view.id} and org_id = ${tx.orgId}`
  // somebody's own view stays theirs: nobody is told what it was called
  await recordView(tx, c, actor, view, 'specs.view.deleted', { viewId: view.id, kind: view.kind, shared: view.shared }, view.shared ? view.name : undefined)
}

let removeViewsHook: (() => void) | null = null

/** PLT-04's `onMemberRemoved`: the person's personal views of the organisation go in the removal's transaction (idempotent). */
export function registerSavedViewHooks(): void {
  removeViewsHook ??= registerOnMemberRemoved('specs.saved_views', async (tx, event) => {
    await tx.named('specs.views.member_removed')`delete from spec_saved_views where org_id = ${tx.orgId} and owner_user_id = ${event.userId} and not shared`
  })
}

// ---- phases ----

interface PhaseRow {
  id: string
  projectId: string
  name: string
  position: number
  startDate: string | null
  targetDate: string | null
  note: string | null
  fromPast: boolean
  itemCount: number
  doneCount: number
  openCount: number
  finishedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

export function phaseJson(p: PhaseRow): WorkItemPhase {
  return {
    id: p.id,
    projectId: p.projectId,
    name: p.name,
    position: p.position,
    startDate: p.startDate,
    targetDate: p.targetDate,
    ...(p.note === null ? {} : { note: p.note }),
    ...(p.fromPast ? { fromPast: true as const } : {}),
    itemCount: p.itemCount,
    doneCount: p.doneCount,
    openCount: p.openCount,
    finishedAt: p.finishedAt?.toISOString() ?? null,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  }
}

const PHASE_COLUMNS = (tx: OrgTx) => tx.fragment`
  ph.id, ph.project_id as "projectId", ph.name, ph.position, ph.start_date::text as "startDate", ph.target_date::text as "targetDate", ph.note, ph.from_past as "fromPast",
  n.items as "itemCount", n.done as "doneCount", n.open as "openCount",
  case when ph.from_past and n.open = 0 and n.done > 0 then ph.target_date::timestamp at time zone 'UTC' when n.open = 0 and n.done > 0 then (
    select max(coalesce((select max(e.at) from work_item_events e where e.org_id = w.org_id and e.item_id = w.id and e.field = 'status'), w.created_at))
    from work_items w where w.org_id = ph.org_id and w.phase_id = ph.id and w.status = 'done') end as "finishedAt",
  ph.created_at as "createdAt", ph.updated_at as "updatedAt"`

/** What is in each phase: all its items, those that are done, and those that are still to do. Work of the past counts only in a phase of the past (PAS-3). */
const PHASE_COUNTS = (tx: OrgTx) => tx.fragment`
  left join lateral (
    select count(*)::int as items, (count(*) filter (where w.status = 'done'))::int as done, (count(*) filter (where w.status not in ('done', 'canceled')))::int as open
    from work_items w where w.org_id = ph.org_id and w.phase_id = ph.id and (ph.from_past or ${ofToday(tx)})) n on true`

export async function listPhases(tx: OrgTx, projectId: string): Promise<PhaseRow[]> {
  return tx.named('specs.phases.list')<PhaseRow>`
    select ${PHASE_COLUMNS(tx)} from spec_project_phases ph ${PHASE_COUNTS(tx)} where ph.org_id = ${tx.orgId} and ph.project_id = ${projectId}
    order by ph.position, ph.created_at, ph.id limit ${VIEW_LIMITS.phasesListed}`
}

/** PAS-2: how many items of the project were taken over from the history of the code. The lists fold them away and say how many. */
export async function itemsFromPast(tx: OrgTx, projectId: string): Promise<number> {
  const [row] = await tx.named('specs.work_items.from_past')<{ n: number }>`select count(*)::int as n from work_items where org_id = ${tx.orgId} and project_id = ${projectId} and from_past`
  return row!.n
}

/** The phase's project, for the `spec_phase` resolver (null when the organisation has no such phase). */
export async function phaseProject(tx: OrgTx, phaseId: string): Promise<string | null> {
  const rows = await tx.named('specs.phases.project')<{ projectId: string }>`select project_id as "projectId" from spec_project_phases where id = ${phaseId} and org_id = ${tx.orgId}`
  return rows[0]?.projectId ?? null
}

async function readPhase(tx: OrgTx, phaseId: string): Promise<PhaseRow | null> {
  const rows = await tx.named('specs.phases.read')<PhaseRow>`select ${PHASE_COLUMNS(tx)} from spec_project_phases ph ${PHASE_COUNTS(tx)} where ph.id = ${phaseId} and ph.org_id = ${tx.orgId}`
  return rows[0] ?? null
}

async function lockPhases(tx: OrgTx, projectId: string): Promise<void> {
  await tx.named('specs.phases.lock')`select pg_advisory_xact_lock(hashtextextended(${`spec_project_phases:${projectId}`}, 0))`
}

/** As the names of statuses: two that nobody can tell apart are one. */
async function nameTaken(tx: OrgTx, projectId: string, name: string, except: string | null): Promise<boolean> {
  const rows = await tx.named('specs.phases.names')<{ name: string }>`
    select name from spec_project_phases where org_id = ${tx.orgId} and project_id = ${projectId} and id is distinct from ${except}::uuid`
  return rows.some((r) => statusNameKey(r.name) === statusNameKey(name))
}

const phaseNameTaken = () => new ApiError('conflict', 'The project has a phase with this name.', { details: { reason: 'phase_name_taken' } })

type PhaseField = 'name' | 'position' | 'startDate' | 'targetDate' | 'note'

async function recordPhase(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, projectId: string, phaseId: string, verb: 'specs.phase.created' | 'specs.phase.updated' | 'specs.phase.deleted', data: Record<string, unknown>, objectName?: string): Promise<void> {
  await recordSpecsEvent(tx, c, { projectId, verb, objectType: 'phase', objectId: phaseId, ...eventActor(actor), data: data as never, ...(objectName ? { objectName } : {}), meta: actor.meta })
}

/** A new phase of the project: last, or at `position` (the phases from there on move down one). */
export async function createPhase(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, projectId: string, body: CreateWorkItemPhaseBody): Promise<PhaseRow> {
  await lockPhases(tx, projectId)
  const [{ n, planned }] = (await tx.named('specs.phases.count')<{ n: number; planned: number }>`select count(*)::int as n, (count(*) filter (where not from_past))::int as planned from spec_project_phases where org_id = ${tx.orgId} and project_id = ${projectId}`) as [{ n: number; planned: number }]
  if (planned >= VIEW_LIMITS.phasesPerProject) throw limitReached(c, 'phases_per_project', VIEW_LIMITS.phasesPerProject)
  if (await nameTaken(tx, projectId, body.name, null)) throw phaseNameTaken()
  const position = Math.min(body.position ?? n, n)
  if (position < n) await tx.named('specs.phases.shift_down')`update spec_project_phases set position = position + 1 where org_id = ${tx.orgId} and project_id = ${projectId} and position >= ${position}`
  const id = Bun.randomUUIDv7()
  const at = new Date(c.now())
  await tx.named('specs.phases.insert')`
    insert into spec_project_phases (id, org_id, project_id, name, position, start_date, target_date, note, created_by, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${projectId}, ${body.name}, ${position}, ${body.startDate ?? null}::date, ${body.targetDate ?? null}::date, ${body.note ?? null}, ${actor.userId}, ${at}, ${at})`
  const fields: PhaseField[] = ['name', 'position', ...(body.startDate ? (['startDate'] as const) : []), ...(body.targetDate ? (['targetDate'] as const) : []), ...(body.note ? (['note'] as const) : [])]
  await recordPhase(tx, c, actor, projectId, id, 'specs.phase.created', { phaseId: id, fields })
  return (await readPhase(tx, id)) as PhaseRow
}

/** Rename, move or re-date a phase (null clears a date; the target date may not be before the start). */
export async function updatePhase(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, phaseId: string, body: UpdateWorkItemPhaseBody): Promise<PhaseRow> {
  const projectId = await phaseProject(tx, phaseId)
  if (!projectId) throw new ApiError('not_found')
  await lockPhases(tx, projectId)
  const phase = await readPhase(tx, phaseId)
  if (!phase) throw new ApiError('not_found')
  const { name, startDate, targetDate, note } = phase
  if (Object.entries(body.was ?? {}).some(([field, was]) => was !== phase[field as keyof NonNullable<typeof body.was>])) {
    throw new ApiError('version_conflict', 'Somebody else changed this phase since it was read; nothing was changed.', { details: { name, startDate, targetDate, note } })
  }
  const start = body.startDate !== undefined ? body.startDate : phase.startDate
  const target = body.targetDate !== undefined ? body.targetDate : phase.targetDate
  if (start && target && target < start) throw invalid('body.targetDate', 'must not be before the start date')
  const fields: PhaseField[] = []
  if (body.name !== undefined && body.name !== phase.name) {
    if (await nameTaken(tx, projectId, body.name, phaseId)) throw phaseNameTaken()
    fields.push('name')
  }
  if (body.startDate !== undefined && body.startDate !== phase.startDate) fields.push('startDate')
  if (body.targetDate !== undefined && body.targetDate !== phase.targetDate) fields.push('targetDate')
  if (body.note !== undefined && body.note !== phase.note) fields.push('note')
  let position = phase.position
  if (body.position !== undefined && body.position !== phase.position) {
    const [{ n }] = (await tx.named('specs.phases.count')<{ n: number }>`select count(*)::int as n from spec_project_phases where org_id = ${tx.orgId} and project_id = ${projectId}`) as [{ n: number }]
    position = Math.min(body.position, n - 1)
    if (position > phase.position) {
      await tx.named('specs.phases.shift_up')`update spec_project_phases set position = position - 1 where org_id = ${tx.orgId} and project_id = ${projectId} and position > ${phase.position} and position <= ${position}`
    } else if (position < phase.position) {
      await tx.named('specs.phases.shift_down')`update spec_project_phases set position = position + 1 where org_id = ${tx.orgId} and project_id = ${projectId} and position >= ${position} and position < ${phase.position}`
    }
    if (position !== phase.position) fields.push('position')
  }
  if (fields.length === 0) return phase
  await tx.named('specs.phases.update')`
    update spec_project_phases set name = ${body.name ?? phase.name}, position = ${position}, start_date = ${start}::date, target_date = ${target}::date, note = ${body.note === undefined ? phase.note : body.note}, updated_at = ${new Date(c.now())}
    where id = ${phaseId} and org_id = ${tx.orgId}`
  await recordPhase(tx, c, actor, projectId, phaseId, 'specs.phase.updated', { phaseId, fields })
  return (await readPhase(tx, phaseId)) as PhaseRow
}

/** Delete a phase: its items move to "No phase" (a history row each, a new version), the phases after it move up one. */
export async function deletePhase(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, phaseId: string): Promise<number> {
  const projectId = await phaseProject(tx, phaseId)
  if (!projectId) throw new ApiError('not_found')
  await lockPhases(tx, projectId)
  const phase = await readPhase(tx, phaseId)
  if (!phase) throw new ApiError('not_found')
  const at = new Date(c.now())
  const moved = await tx.named('specs.phases.clear_items')<{ id: string }>`
    update work_items set phase_id = null, version = version + 1, updated_at = ${at}
    where org_id = ${tx.orgId} and project_id = ${projectId} and phase_id = ${phaseId} returning id`
  if (moved.length > 0) {
    const ids = moved.map((m) => m.id)
    const eventIds = ids.map(() => Bun.randomUUIDv7())
    await tx.named('specs.phases.clear_events')`
      insert into work_item_events (id, org_id, project_id, item_id, actor_user_id, source, field, old, new, at)
      select v.eid, ${tx.orgId}, ${projectId}, v.iid, ${actor.userId}::uuid, ${actor.source}, 'phase', ${JSON.stringify({ id: phaseId, name: phase.name })}::text::jsonb, null, ${at}
      from unnest(${uuidArray(eventIds)}::uuid[], ${uuidArray(ids)}::uuid[]) as v(eid, iid)`
  }
  await tx.named('specs.phases.delete')`delete from spec_project_phases where id = ${phaseId} and org_id = ${tx.orgId}`
  await tx.named('specs.phases.close_gap')`update spec_project_phases set position = position - 1 where org_id = ${tx.orgId} and project_id = ${projectId} and position > ${phase.position}`
  await recordPhase(tx, c, actor, projectId, phaseId, 'specs.phase.deleted', { phaseId, items: moved.length }, phase.name)
  return moved.length
}
