/**
 * Changing many items, or one item's place (SPC-11): the bulk edit of the table's selection and the board's move.
 * Both run in the route's transaction, so they apply all or nothing, and both go through SPC-10's `updateWorkItem`
 * (`cancelWorkItem` for Canceled), so the rules of a single change hold: the `version` read, Blocked's reason, the
 * claim of In progress, the write-back of a linked task line, one history row per changed field.
 *
 * Order: an item's place is its `order_key` (fractional keys, `keyBetween` of @nexgile/spec-model), one order per
 * project that every board column and the table's "order" sort read. A move takes the project's order lock, places the
 * item between its new neighbours, and spreads every key of the project again (`spreadKeys`, no version change: the
 * order of the others stays as it was) when a neighbour has no key yet or the new key would grow past 48 characters.
 * A move changes the item's version, so two people moving one card at once get one move stored and one 409.
 */
import { wholeProject, type OrgTx } from '@nexgile/db'
import { WORK_ITEM_LIMITS, type BulkUpdateWorkItemsBody, type MoveWorkItemBody, type WorkItemBefore, type WorkItemStatus } from '@nexgile/platform-client'
import { keyBetween, spreadKeys } from '@nexgile/spec-model/order-key'
import { ApiError } from '../../http/errors.ts'
import { tellTogether } from '../../notifications/together.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { findItem, itemJson, keyOf, readItem, type WorkItemRow } from './records.ts'
import { uuidArray } from './rules.ts'
import { cancelWorkItem, resolveStatus, updateWorkItem, type WorkItemActor, type WorkItemsContext } from './service.ts'
import { statusOfProject } from './statuses.ts'

/** A new key longer than this spreads the project's keys first (the column holds 64). */
export const ORDER_KEY_SPREAD_AT = 48

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

/** The same refusal, naming the item of a bulk edit it is about (`details.item`). */
function aboutItem(err: unknown, key: string): unknown {
  if (!(err instanceof ApiError)) return err
  const details = Array.isArray(err.details) ? { errors: err.details } : err.details && typeof err.details === 'object' ? err.details : {}
  return new ApiError(err.code, err.message, { details: { ...details, item: key }, headers: err.headers, cause: err })
}

/** What `row` had of the fields that `set` writes, so that a person can take the bulk edit back (#1865). */
function whatItHad(row: WorkItemRow, set: BulkUpdateWorkItemsBody['set']): WorkItemBefore {
  return {
    key: keyOf(row),
    ...(set.status !== undefined || set.statusId !== undefined ? { status: row.status, statusId: row.statusId ?? null, blockedReason: row.blockedReason } : {}),
    ...(set.assignee !== undefined ? { assigneeId: row.assigneeId } : {}),
    ...(set.priority !== undefined ? { priority: row.priority } : {}),
    ...(set.phase !== undefined ? { phaseId: row.phaseId } : {}),
    ...(set.labelsAdd || set.labelsRemove ? { labels: row.labels.map((l) => l.name) } : {}),
    ...(set.dueDate !== undefined ? { dueDate: row.dueDate } : {}),
  }
}

/** What a bulk edit or a move reports besides its rows (metrics). */
export interface ViewChangeHooks {
  /** A bulk edit went through: the number of items it changed. */
  onBulkApplied?: (changed: number) => void
  onMoveConflict?: () => void
}

// ---- bulk edit ----

/**
 * Apply `body.set` to every item of `body.items` (items of `projectId`), all or none. 409 `version_conflict` with
 * `details.stale` (each key and its version now) when any was read at an older version; any other refusal names its
 * item. Records one `specs.work_items.bulk_updated` entry (the counts and the fields) besides each item's own rows.
 */
export async function bulkUpdateWorkItems(
  tx: OrgTx,
  c: WorkItemsContext,
  actor: WorkItemActor,
  projectId: string,
  body: BulkUpdateWorkItemsBody,
  hooks: ViewChangeHooks = {},
): Promise<{ changed: number; rows: WorkItemRow[]; before: WorkItemBefore[] }> {
  const located: Array<{ id: string; key: string; version: number; index: number }> = []
  for (const [index, ref] of body.items.entries()) {
    const found = await findItem(tx, ref.key)
    if (!found || found.projectId !== projectId) throw invalid(`body.items.${index}.key`, 'must be a work item of this project')
    located.push({ id: found.id, key: ref.key, version: ref.version, index })
  }
  if (new Set(located.map((l) => l.id)).size !== located.length) throw invalid('body.items', 'must not name an item twice (by key and by id)')

  // every row locked in one order (by id), so two bulk edits over the same items wait instead of deadlocking
  const ids = located.map((l) => l.id)
  const current = await tx.named('specs.work_items.bulk_lock')<{ id: string; version: number; projectKey: string; number: number }>`
    select w.id, w.version, p.key as "projectKey", w.number from work_items w join spec_projects p on p.id = w.project_id and p.org_id = w.org_id
    where w.org_id = ${tx.orgId} and w.id = any(${uuidArray(ids)}::uuid[]) order by w.id for no key update of w`
  const now = new Map(current.map((r) => [r.id, r]))
  const stale = located.filter((l) => now.get(l.id)?.version !== l.version)
  if (stale.length > 0) {
    throw new ApiError('version_conflict', 'Some of these items changed since you read them; nothing was changed.', {
      details: { stale: stale.slice(0, 200).map((l) => ({ key: keyOf(now.get(l.id) ?? { projectKey: '', number: 0 }) || l.key, version: now.get(l.id)?.version ?? null })) },
    })
  }

  const set = body.set
  // WI-4: a status of the project's own, checked once (Canceled needs one item at a time: its task line's sub-tasks)
  if (set.statusId !== undefined) await resolveStatus(tx, projectId, set, 'body.set', { canceled: false })
  const fields = new Set<string>()
  let changed = 0
  const rows: WorkItemRow[] = []
  const together = c.notifier ? tellTogether(c.notifier, ['itemKey']) : null
  const one = together ? { ...c, notifier: together.notifier } : c
  const before: WorkItemBefore[] = []
  for (const l of located) {
    try {
      const row = (await readItem(tx, l.id)) as WorkItemRow
      const patch: Parameters<typeof updateWorkItem>[4] = { version: l.version }
      if (set.status !== undefined) patch.status = set.status
      if (set.statusId !== undefined) patch.statusId = set.statusId
      if (set.blockedReason !== undefined) patch.blockedReason = set.blockedReason
      if (set.assignee !== undefined) patch.assigneeId = set.assignee
      if (set.priority !== undefined) patch.priority = set.priority
      if (set.phase !== undefined) patch.phaseId = set.phase
      if (set.dueDate !== undefined) patch.dueDate = set.dueDate
      if (set.labelsAdd || set.labelsRemove) {
        const remove = new Set((set.labelsRemove ?? []).map((n) => n.toLowerCase()))
        const names = row.labels.map((lb) => lb.name).filter((n) => !remove.has(n.toLowerCase()))
        for (const n of set.labelsAdd ?? []) if (!names.some((x) => x.toLowerCase() === n.toLowerCase()) && !remove.has(n.toLowerCase())) names.push(n)
        if (names.length > WORK_ITEM_LIMITS.labelsPerItem) throw invalid('body.set.labelsAdd', `would give the item more than ${WORK_ITEM_LIMITS.labelsPerItem} labels`)
        patch.labels = names
      }
      const after = await updateWorkItem(tx, one, actor, l.id, patch)
      if (after.version !== row.version) {
        changed++
        before.push(whatItHad(row, set))
        // WI-4: a status of the project's own is a status change in the audit row
        for (const k of Object.keys(set)) fields.add(k === 'statusId' ? 'status' : k)
      }
      rows.push(after)
    } catch (err) {
      throw aboutItem(err, l.key)
    }
  }
  await together?.send(tx)
  await recordSpecsEvent(tx, c, {
    projectId,
    verb: 'specs.work_items.bulk_updated',
    objectType: 'spec_project',
    objectId: projectId,
    eventType: 'work_items.bulk_updated',
    ...eventActor(actor),
    data: { count: located.length, changed, fields: [...fields].sort() as never },
    meta: actor.meta,
  })
  hooks.onBulkApplied?.(changed)
  return { changed, rows, before }
}

// ---- move ----

interface Placed {
  id: string
  number: number
  orderKey: string | null
}

async function lockOrder(tx: OrgTx, projectId: string): Promise<void> {
  await tx.named('specs.work_items.order_lock')`select pg_advisory_xact_lock(hashtextextended(${`work_item_order:${projectId}`}, 0))`
}

/**
 * Give every item of the project a key again, evenly spread, in today's order (no version or history change). It takes all rows of
 * the project, by id as every change of several items, so the caller has none of them yet.
 */
export async function spreadOrder(tx: OrgTx, projectId: string): Promise<number> {
  await tx.named('specs.work_items.order_rows')`select 1 from work_items where org_id = ${tx.orgId} and project_id = ${projectId} order by id for no key update`
  const rows = await tx.named('specs.work_items.order_all')<{ id: string }>`
    select id from work_items where org_id = ${tx.orgId} and project_id = ${projectId} order by order_key collate "C" nulls last, number`
  if (rows.length === 0) return 0
  const keys = spreadKeys(rows.length)
  await tx.named('specs.work_items.order_spread')`
    update work_items w set order_key = v.k
    from unnest(${uuidArray(rows.map((r) => r.id))}::uuid[], ${`{${keys.join(',')}}`}::text[]) as v(id, k)
    where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.id = v.id`
  return rows.length
}

async function placed(tx: OrgTx, id: string): Promise<Placed> {
  const rows = await tx.named('specs.work_items.order_of')<Placed>`select id, number, order_key as "orderKey" from work_items where id = ${id} and org_id = ${tx.orgId}`
  return rows[0] as Placed
}

/** The item after (`next`) or before an item in the project's order, leaving `skip` out; null at the end. */
async function neighbour(tx: OrgTx, projectId: string, of: Placed, skip: string, dir: 'next' | 'previous'): Promise<Placed | null> {
  const rows =
    dir === 'next'
      ? await tx.named('specs.work_items.order_next')<Placed>`
          select id, number, order_key as "orderKey" from work_items
          where org_id = ${tx.orgId} and project_id = ${projectId} and id <> ${skip} and id <> ${of.id}
            and (order_key is null or (order_key collate "C", number) > (${of.orderKey}::text collate "C", ${of.number}::int))
          order by order_key collate "C" nulls last, number limit 1`
      : await tx.named('specs.work_items.order_previous')<Placed>`
          select id, number, order_key as "orderKey" from work_items
          where org_id = ${tx.orgId} and project_id = ${projectId} and id <> ${skip} and id <> ${of.id}
            and order_key is not null and (order_key collate "C", number) < (${of.orderKey}::text collate "C", ${of.number}::int)
          order by order_key collate "C" desc, number desc limit 1`
  return rows[0] ?? null
}

/** The key between the new neighbours, or null when the project's keys must be spread first. */
async function keyFor(tx: OrgTx, projectId: string, itemId: string, after: string | null, before: string | null): Promise<string | null> {
  const a = after ? await placed(tx, after) : null
  const b = before ? await placed(tx, before) : null
  if ((a && a.orderKey === null) || (b && b.orderKey === null)) return null
  let lo: Placed | null = a
  let hi: Placed | null = b
  if (a && b && !((a.orderKey as string) < (b.orderKey as string))) hi = null // the view was out of date: right after `after`
  if (a && !hi) hi = await neighbour(tx, projectId, a, itemId, 'next')
  if (b && !a) lo = await neighbour(tx, projectId, b, itemId, 'previous')
  if ((lo && lo.orderKey === null) || (hi && hi.orderKey === null)) return null
  const loKey = lo?.orderKey ?? null
  const hiKey = hi?.orderKey ?? null
  if (loKey !== null && hiKey !== null && loKey >= hiKey) return null
  const key = keyBetween(loKey, hiKey)
  return key.length > ORDER_KEY_SPREAD_AT ? null : key
}

async function itemOfProject(tx: OrgTx, projectId: string, ref: string, itemId: string, path: string): Promise<string> {
  const found = await findItem(tx, ref)
  if (!found || found.projectId !== projectId) throw invalid(path, 'must be a work item of the same project')
  if (found.id === itemId) throw invalid(path, 'must not be the item itself')
  return found.id
}

/**
 * Move an item: its grouped field (status, priority, type, assignee or phase) when given, and its place when `after`
 * or `before` is. 409 `version_conflict` when it changed since `version` was read; 409 `conflict` (reason
 * `phase_gone`) for a phase deleted meanwhile, the item left where it was.
 */
export async function moveWorkItem(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, itemId: string, body: MoveWorkItemBody, hooks: ViewChangeHooks = {}): Promise<WorkItemRow> {
  let key: string | null = null
  const reorder = Boolean(body.after || body.before)
  if (reorder) {
    // the order before the item: two people who each hold an item and wait for the order would wait for each other
    const seen = await readItem(tx, itemId)
    if (!seen) throw new ApiError('not_found')
    const after = body.after ? await itemOfProject(tx, seen.projectId, body.after, seen.id, 'body.after') : null
    const before = body.before ? await itemOfProject(tx, seen.projectId, body.before, seen.id, 'body.before') : null
    await lockOrder(tx, seen.projectId)
    // SGN-7: the order is one for everybody, so the items count that a person with a part of the project is not shown
    key = await wholeProject(tx, async () => {
      const between = await keyFor(tx, seen.projectId, seen.id, after, before)
      if (between !== null) return between
      await spreadOrder(tx, seen.projectId)
      return keyFor(tx, seen.projectId, seen.id, after, before)
    })
    if (key === null) throw new Error('work_items: no order key after spreading the keys')
  }

  const row = await readItem(tx, itemId, { forUpdate: true })
  if (!row) throw new ApiError('not_found')
  if (row.version !== body.version) {
    hooks.onMoveConflict?.()
    throw new ApiError('version_conflict', undefined, { details: { current: itemJson(row) } })
  }
  if (body.phaseId) {
    const phase = await tx.named('specs.work_items.move_phase')<{ id: string }>`select id from spec_project_phases where id = ${body.phaseId} and org_id = ${tx.orgId} and project_id = ${row.projectId}`
    if (!phase[0]) throw new ApiError('conflict', 'This phase was deleted; the item stays where it was.', { details: { reason: 'phase_gone' } })
  }

  // WI-4: a column of the project's own statuses; one deleted meanwhile leaves the item where it was
  const column = body.statusId !== undefined ? await statusOfProject(tx, row.projectId, body.statusId) : null
  if (body.statusId !== undefined && !column) throw new ApiError('conflict', 'This status was deleted; the item stays where it was.', { details: { reason: 'status_gone' } })
  const status: WorkItemStatus | undefined = column ? column.category : body.status
  const group = {
    ...(status !== undefined && status !== 'canceled' ? { status } : {}),
    ...(column && column.category !== 'canceled' ? { statusId: column.id } : {}),
    ...(body.blockedReason !== undefined ? { blockedReason: body.blockedReason } : {}),
    ...(body.priority !== undefined ? { priority: body.priority } : {}),
    ...(body.type !== undefined ? { type: body.type } : {}),
    ...(body.assigneeId !== undefined ? { assigneeId: body.assigneeId } : {}),
    ...(body.phaseId !== undefined ? { phaseId: body.phaseId } : {}),
  }
  let current = row
  if (status === 'canceled' && row.status !== 'canceled') current = await cancelWorkItem(tx, c, actor, row.id, body.version, { children: body.children === true, ...(column ? { statusId: column.id } : {}) })
  else if (status === 'canceled' && column && row.statusId !== column.id) current = await updateWorkItem(tx, c, actor, row.id, { version: body.version, statusId: column.id })
  else if (Object.keys(group).length > 0) current = await updateWorkItem(tx, c, actor, row.id, { version: body.version, ...group })

  if (key !== null && key !== current.orderKey) {
    const fieldsChanged = current.version !== row.version
    const at = new Date(c.now())
    // a move is one change: its field change already counted the version; a place alone counts one
    if (fieldsChanged) await tx.named('specs.work_items.order_set')`update work_items set order_key = ${key} where id = ${row.id} and org_id = ${tx.orgId}`
    else {
      await tx.named('specs.work_items.order_move')`update work_items set order_key = ${key}, version = version + 1, updated_at = ${at} where id = ${row.id} and org_id = ${tx.orgId}`
      await recordSpecsEvent(tx, c, {
        projectId: row.projectId,
        verb: 'specs.work_item.updated',
        objectType: 'work_item',
        objectId: row.id,
        ...(row.specId ? { specId: row.specId } : {}),
        ...eventActor(actor),
        data: { item: keyOf(row), fields: ['order'] },
        meta: actor.meta,
      })
    }
    current = (await readItem(tx, row.id)) as WorkItemRow
  }
  return current
}
