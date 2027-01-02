/**
 * WI-4: a project's own work item statuses (`spec_work_item_statuses`, migration 0099).
 *
 * Each status is in one of the seven categories (`WORK_ITEM_STATUSES`). An item's `status` stays its category and every
 * rule reads it; `status_id` names its status, kept with the category by the `work_items_status_id` trigger whatever
 * writes the row (a category alone puts the item in the category's first status). A project with no rows here
 * behaves as before: the seven built-in statuses, `status_id` null.
 *
 * The list is replaced whole (`replaceStatuses`), under a lock of the project's list: an entry with an id keeps that
 * status (and its items) under a new name or place, one without is new, a status left out is deleted and its items
 * move to the first status left in its category (the foreign key's `set null` and the trigger, then one update that
 * gives every item of the project the status its category asks for). The items keep their category, so they keep
 * their version and history: the change is the project's activity row, which the views hear and read again.
 * `resetStatuses` deletes them all (the built-in statuses again).
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import {
  BIDI_CONTROLS_MESSAGE,
  noBidiControls,
  WORK_ITEM_STATUS_LIMITS,
  WORK_ITEM_STATUS_NAMES,
  WORK_ITEM_STATUSES,
  type ReplaceWorkItemStatusesBody,
  type WorkItemStatus,
  type WorkItemStatusList,
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { findLiveProject } from '../authz.ts'
import { uuidArray } from './rules.ts'
import type { WorkItemActor, WorkItemsContext } from './service.ts'
import { ofToday } from '../past-work/today.ts'

export interface StatusRow {
  id: string
  projectId: string
  name: string
  category: WorkItemStatus
  position: number
  isDefault: boolean
}

const STATUS_COLUMNS = (tx: OrgTx) => tx.fragment`s.id, s.project_id as "projectId", s.name, s.category, s.position, s.is_default as "isDefault"`

const categoryIndex = (c: WorkItemStatus): number => WORK_ITEM_STATUSES.indexOf(c)

/** The board's order: by category, then position (then id, for two equal positions). */
export function byBoardOrder<T extends Pick<StatusRow, 'category' | 'position'> & { id: string | null }>(a: T, b: T): number {
  return categoryIndex(a.category) - categoryIndex(b.category) || a.position - b.position || (a.id ?? '').localeCompare(b.id ?? '')
}

/** The project's own statuses in the board's order; empty for a project that never customised them. */
export async function customStatuses(tx: OrgTx, projectId: string): Promise<StatusRow[]> {
  const rows = await tx.named('specs.work_item_statuses.list')<StatusRow>`
    select ${STATUS_COLUMNS(tx)} from spec_work_item_statuses s where s.org_id = ${tx.orgId} and s.project_id = ${projectId}
    limit ${WORK_ITEM_STATUS_LIMITS.statusesPerProject + 1}`
  return rows.sort(byBoardOrder)
}

/**
 * One status of the project, or null (another project's, or none). It stays until the item is written: whoever deletes it at this moment
 * waits, and whoever deletes it already is waited for.
 */
export async function statusOfProject(tx: OrgTx, projectId: string, statusId: string): Promise<StatusRow | null> {
  const rows = await tx.named('specs.work_item_statuses.read')<StatusRow>`
    select ${STATUS_COLUMNS(tx)} from spec_work_item_statuses s where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.id = ${statusId}
    for key share`
  return rows[0] ?? null
}

/** The status new items start in, or null in a project without its own statuses. */
export async function defaultStatus(tx: OrgTx, projectId: string): Promise<StatusRow | null> {
  const rows = await tx.named('specs.work_item_statuses.default')<StatusRow>`
    select ${STATUS_COLUMNS(tx)} from spec_work_item_statuses s where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.is_default
    for key share`
  return rows[0] ?? null
}

/** A word for the list as it is: `builtin`, or a hash of every status (any change gives another). */
export function revisionOf(rows: readonly StatusRow[]): string {
  if (rows.length === 0) return 'builtin'
  const text = JSON.stringify(rows.map((r) => [r.id, r.name, r.category, r.position, r.isDefault]))
  return createHash('sha256').update(text).digest('hex').slice(0, 32)
}

/** The list as the API answers it, with each status's items. */
export async function listStatuses(tx: OrgTx, projectId: string, rows?: readonly StatusRow[]): Promise<WorkItemStatusList> {
  const custom = rows ?? (await customStatuses(tx, projectId))
  if (custom.length === 0) {
    const counts = await tx.named('specs.work_item_statuses.count_builtin')<{ status: WorkItemStatus; n: number }>`
      select status, count(*)::int as n from work_items where org_id = ${tx.orgId} and project_id = ${projectId} and ${ofToday(tx, 'work_items')} group by status`
    const by = new Map(counts.map((r) => [r.status, r.n]))
    return {
      projectId,
      custom: false,
      revision: revisionOf([]),
      items: WORK_ITEM_STATUSES.map((category, i) => ({ id: null, name: WORK_ITEM_STATUS_NAMES[category], category, position: i, isDefault: category === 'backlog', itemCount: by.get(category) ?? 0 })),
    }
  }
  const counts = await tx.named('specs.work_item_statuses.count')<{ statusId: string | null; n: number }>`
    select status_id as "statusId", count(*)::int as n from work_items where org_id = ${tx.orgId} and project_id = ${projectId} and ${ofToday(tx, 'work_items')} group by status_id`
  const by = new Map(counts.map((r) => [r.statusId, r.n]))
  return {
    projectId,
    custom: true,
    revision: revisionOf(custom),
    items: custom.map((s) => ({ id: s.id, name: s.name, category: s.category, position: s.position, isDefault: s.isDefault, itemCount: by.get(s.id) ?? 0 })),
  }
}

async function lockStatuses(tx: OrgTx, projectId: string): Promise<void> {
  await tx.named('specs.work_item_statuses.lock')`select pg_advisory_xact_lock(hashtextextended(${`spec_work_item_statuses:${projectId}`}, 0))`
}

/**
 * The items that have none of the project's statuses, or one of `statusIds`, locked by id, as every change of several items locks
 * them, and before the statuses: whoever gives an item a status has the item and then asks for the status.
 */
async function lockItemsOf(tx: OrgTx, projectId: string, statusIds: readonly string[]): Promise<void> {
  await tx.named('specs.work_item_statuses.lock_items')`
    select 1 from work_items where org_id = ${tx.orgId} and project_id = ${projectId} and (status_id is null or status_id = any(${uuidArray(statusIds)}::uuid[]))
    order by id for no key update`
}

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

/**
 * Give every item of the project the status its category asks for: its own when that is of its category, else the
 * category's first. Run after the list changed (the first customisation gives the items their statuses here).
 */
async function settleItems(tx: OrgTx, projectId: string): Promise<void> {
  await tx.named('specs.work_item_statuses.settle')`
    update work_items w set status_id = (
      select s.id from spec_work_item_statuses s where s.org_id = w.org_id and s.project_id = w.project_id and s.category = w.status order by s.position, s.id limit 1)
    where w.org_id = ${tx.orgId} and w.project_id = ${projectId}
      and (w.status_id is null or not exists (
        select 1 from spec_work_item_statuses s where s.org_id = w.org_id and s.id = w.status_id and s.project_id = w.project_id and s.category = w.status))`
}

/**
 * Replace the project's statuses with `body.statuses`, in that order (`ReplaceWorkItemStatusesBody` checked the
 * counts, the names and the default). 404 for a project that is gone or archived, 409 `version_conflict` (with the
 * list as it is) when `revision` is not the current one, 409 `conflict` (reason `status_gone`) for an id the project
 * no longer has, 400 for a status given another category. Answers the list as it is after the change.
 */
export async function replaceStatuses(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, projectId: string, body: ReplaceWorkItemStatusesBody): Promise<WorkItemStatusList> {
  if (!(await findLiveProject(tx, projectId))) throw new ApiError('not_found')
  await lockStatuses(tx, projectId)
  const current = await customStatuses(tx, projectId)
  if (body.revision !== undefined && body.revision !== revisionOf(current)) {
    throw new ApiError('version_conflict', 'The statuses changed since you read them.', { details: { current: await listStatuses(tx, projectId, current) } })
  }
  const byId = new Map(current.map((s) => [s.id.toLowerCase(), s]))
  const wanted = body.statuses.map((st, position) => ({ ...st, id: st.id?.toLowerCase(), position, isDefault: st.isDefault === true }))
  wanted.forEach((st, i) => {
    const old = st.id === undefined ? undefined : byId.get(st.id)
    // SEC-013; the list is sent whole, so a status that has such a name from before keeps it until it is renamed
    if (!noBidiControls(st.name) && old?.name !== st.name) throw invalid(`body.statuses.${i}.name`, BIDI_CONTROLS_MESSAGE)
    if (st.id === undefined) return
    if (!old) throw new ApiError('conflict', 'A status of this list was deleted meanwhile; read the statuses again.', { details: { reason: 'status_gone', statusId: st.id } })
    if (old.category !== st.category) throw invalid(`body.statuses.${i}.category`, 'must stay the category the status has; add a new status instead')
  })
  const keptIds = new Set(wanted.flatMap((st) => (st.id ? [st.id] : [])))
  const removed = current.filter((s) => !keptIds.has(s.id.toLowerCase()))
  const kept = wanted.filter((st) => st.id !== undefined)
  const added = wanted.filter((st) => st.id === undefined)
  const renamed = kept.filter((st) => byId.get(st.id as string)?.name !== st.name).length
  const reordered = kept.filter((st) => byId.get(st.id as string)?.position !== st.position).length
  const defaultChanged = current.length === 0 || kept.some((st) => byId.get(st.id as string)?.isDefault !== st.isDefault) || added.some((st) => st.isDefault)

  const at = new Date(c.now())
  await lockItemsOf(tx, projectId, removed.map((s) => s.id))
  const moved = removed.length === 0 ? 0 : ((await tx.named('specs.work_item_statuses.moved')<{ n: number }>`
    select count(*)::int as n from work_items where org_id = ${tx.orgId} and project_id = ${projectId} and status_id = any(${uuidArray(removed.map((s) => s.id))}::uuid[]) and ${ofToday(tx, 'work_items')}`)[0]?.n ?? 0)
  // names and the default are unique: clear them first (the deleted ones too), then write the new ones
  if (current.length > 0) {
    await tx.named('specs.work_item_statuses.clear')`
      update spec_work_item_statuses set name = id::text, is_default = false where org_id = ${tx.orgId} and project_id = ${projectId}`
  }
  for (const st of added) {
    const id = Bun.randomUUIDv7()
    await tx.named('specs.work_item_statuses.insert')`
      insert into spec_work_item_statuses (id, org_id, project_id, category, name, position, is_default, created_at, updated_at)
      values (${id}, ${tx.orgId}, ${projectId}, ${st.category}, ${st.name}, ${st.position}, ${st.isDefault}, ${at}, ${at})`
    // the project's first list: the status that stands for the built-in one keeps the category's items
    if (st.builtin && current.length === 0) {
      await tx.named('specs.work_item_statuses.adopt')`
        update work_items set status_id = ${id}
        where org_id = ${tx.orgId} and project_id = ${projectId} and status = ${st.category} and status_id is null`
    }
  }
  for (const st of kept) {
    const old = byId.get(st.id as string) as StatusRow
    const changed = old.name !== st.name || old.position !== st.position || old.isDefault !== st.isDefault
    await tx.named('specs.work_item_statuses.update')`
      update spec_work_item_statuses set name = ${st.name}, position = ${st.position}, is_default = ${st.isDefault}, updated_at = case when ${changed} then ${at} else updated_at end
      where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${old.id}`
  }
  if (removed.length > 0) {
    await tx.named('specs.work_item_statuses.delete')`
      delete from spec_work_item_statuses where org_id = ${tx.orgId} and project_id = ${projectId} and id = any(${uuidArray(removed.map((s) => s.id))}::uuid[])`
  }
  await settleItems(tx, projectId)
  const after = await customStatuses(tx, projectId)
  const def = after.find((s) => s.isDefault)
  if (current.length > 0 && added.length === 0 && removed.length === 0 && renamed === 0 && reordered === 0 && !defaultChanged) return listStatuses(tx, projectId, after)
  await recordSpecsEvent(tx, c, {
    projectId,
    verb: 'specs.work_item_statuses.updated',
    objectType: 'work_item_statuses',
    objectId: projectId,
    ...eventActor(actor),
    data: { project_id: projectId, statuses: after.length, added: added.length, renamed, reordered, removed: removed.length, itemsMoved: moved, defaultCategory: def?.category ?? 'backlog', first: current.length === 0 } as never,
    meta: actor.meta,
  })
  c.logger?.info('Work item statuses changed', { event: 'specs.work_item_statuses.updated', statuses: after.length, added: added.length, removed: removed.length })
  return listStatuses(tx, projectId, after)
}

/** Back to the built-in statuses: every status of the project deleted, its items keep their categories. */
export async function resetStatuses(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, projectId: string): Promise<WorkItemStatusList> {
  if (!(await findLiveProject(tx, projectId))) throw new ApiError('not_found')
  await lockStatuses(tx, projectId)
  const current = await customStatuses(tx, projectId)
  if (current.length === 0) return listStatuses(tx, projectId, current)
  await lockItemsOf(tx, projectId, current.map((s) => s.id))
  const [{ n }] = (await tx.named('specs.work_item_statuses.reset_items')<{ n: number }>`
    select count(*)::int as n from work_items where org_id = ${tx.orgId} and project_id = ${projectId} and status_id is not null and ${ofToday(tx, 'work_items')}`) as [{ n: number }]
  await tx.named('specs.work_item_statuses.reset')`delete from spec_work_item_statuses where org_id = ${tx.orgId} and project_id = ${projectId}`
  await recordSpecsEvent(tx, c, {
    projectId,
    verb: 'specs.work_item_statuses.reset',
    objectType: 'work_item_statuses',
    objectId: projectId,
    ...eventActor(actor),
    data: { project_id: projectId, removed: current.length, items: n } as never,
    meta: actor.meta,
  })
  return listStatuses(tx, projectId, [])
}

/** The name an item's status shows: its own, or the category's built-in one (MCP answers, which have no reader's language). */
export function statusNameOf(item: { status: WorkItemStatus; statusName?: string | null }): string {
  return item.statusName ?? WORK_ITEM_STATUS_NAMES[item.status]
}
