/**
 * Requests between projects (SGN-5) and the work items on both sides, for the code of work items: what a change of an
 * item does to the requests it answers or was sent for (`requestsFollowItem`), which open requests an item waits for
 * (`openRequestsOf`), and the circles that go through more than one project (`lockCircles`, `refuseCircle`).
 *
 * `work-items/service.ts` imports this file, so nothing here imports it.
 */
import type { OrgTx } from '@nexgile/db'
import { PROJECT_REQUEST_LIMITS, type ProjectRequestSide, type WorkItemDetail, type WorkItemRequest, type WorkItemStatus } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import { recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import { findCycle, graphOf } from '../work-items/dependencies.ts'
import type { WorkItemRow } from '../work-items/records.ts'
import { uuidArray } from '../work-items/rules.ts'
import { tellAskers, tellReceivers, type AskerNotice } from './people.ts'
import { dayOf, keyOfRequest, requestsOf, summaryJson, type RequestRow } from './store.ts'

export interface LinksContext extends SpecsEventContext {
  now: () => number
  notifier?: SpecsNotifier
}

type Item = Pick<WorkItemRow, 'id' | 'status' | 'dueDate'>

/**
 * The requests follow the item `after`, whose status (`from`: the one it had) or due date changed, in the change's own
 * transaction: done makes them done, open again makes them open, another due date is the date promised, and the asking
 * side hears of each. A canceled item leaves its requests accepted, with a warning. `by` is not told of what they did.
 */
export async function requestsFollowItem(tx: OrgTx, c: LinksContext, after: Item, from: WorkItemStatus, by: string | null): Promise<void> {
  // only what it answers is locked: two items that answer each other's requests would wait for each other otherwise
  const locked = await tx.named('specs.project_requests.of_item')<{ id: string }>`
    select id from project_requests where org_id = ${tx.orgId} and state in ('accepted', 'done') and answer_item_id = ${after.id} order by id for update`
  if (locked.length > 0) {
    for (const r of await requestsOf(tx, tx.fragment`r.id = any(${uuidArray(locked.map((l) => l.id))}::uuid[])`)) await followAnswer(tx, c, r, after, from, by)
  }
  if (after.status === 'canceled' && from !== 'canceled') for (const r of await openRequestsOf(tx, after.id)) await tellReceivers(tx, c.notifier, r, 'asking_canceled', by)
}

async function followAnswer(tx: OrgTx, c: LinksContext, r: RequestRow, item: Item, from: WorkItemStatus, by: string | null): Promise<void> {
  const state = item.status === 'done' ? 'done' : 'accepted'
  // an item that loses its date keeps the last one promised
  const date = item.dueDate ?? r.acceptedFor
  const moved = date !== r.acceptedFor
  const canceled = item.status === 'canceled' && from !== 'canceled'
  if (state === r.state && !moved && !canceled) return
  if (state !== r.state || moved) {
    const at = new Date(c.now())
    await tx.named('specs.project_requests.follow')`
      update project_requests set state = ${state}, accepted_for = ${date}::date, closed_at = case when ${state === 'done'} then coalesce(closed_at, ${at}) end, version = version + 1, updated_at = ${at}
      where org_id = ${tx.orgId} and id = ${r.id}`
  }
  const now = { ...r, state, acceptedFor: date, version: r.version + (state !== r.state || moved ? 1 : 0) } satisfies RequestRow
  const data = { project_id: r.projectId, request: keyOfRequest(r), side: 'asked' as const }
  const event = { projectId: r.projectId, objectType: 'project_request', objectId: r.id, source: 'system' as const, actorUserId: null }
  if (state === 'done' && r.state !== 'done') await recordSpecsEvent(tx, c, { ...event, verb: 'specs.project_request.done', data })
  else if (state !== r.state) await recordSpecsEvent(tx, c, { ...event, verb: 'specs.project_request.reopened', data })
  if (moved) await recordSpecsEvent(tx, c, { ...event, verb: 'specs.project_request.moved', data: { ...data, accepted_for: date!, late: date! > r.neededBy } })
  const kind: AskerNotice | null =
    state === 'done' ? (r.state === 'done' ? null : 'done') : canceled ? 'item_canceled' : state !== r.state ? 'reopened' : moved ? (date! > r.neededBy ? 'late' : 'moved') : null
  if (kind) await tellAskers(tx, c.notifier, now, kind, by)
}

/** Before the item `id` is deleted for good: whoever stood on the other side of its requests hears, as when it is canceled. */
export async function requestsLoseItem(tx: OrgTx, c: LinksContext, id: string, by: string | null): Promise<void> {
  const rows = await requestsOf(tx, tx.fragment`(r.answer_item_id = ${id} and r.state = 'accepted') or (r.item_id = ${id} and r.state in ('sent', 'accepted'))`)
  for (const r of rows) {
    if (r.answerId === id && !r.answerHidden && r.answerStatus !== 'canceled') await tellAskers(tx, c.notifier, r, 'item_canceled', by)
    if (r.itemId === id && r.itemStatus !== 'canceled') await tellReceivers(tx, c.notifier, r, 'asking_canceled', by)
  }
}

// ── waiting ─────────────────────────────────────────────────────────────────

/** The requests the item waits for: sent, or accepted and not done. */
export function openRequestsOf(tx: OrgTx, itemId: string): Promise<RequestRow[]> {
  return requestsOf(tx, tx.fragment`r.item_id = ${itemId} and r.state in ('sent', 'accepted')`, tx.fragment`order by r.number`)
}

const LISTED = PROJECT_REQUEST_LIMITS.answersListed

/** The requests on an item's page: those it was sent with and those it answers, newest first; null without any. */
export async function requestsOfItem(tx: OrgTx, itemId: string, now: number): Promise<WorkItemDetail['requests'] | null> {
  const newest = tx.fragment`order by r.sent_at desc, r.id desc limit ${LISTED}`
  const asked = await requestsOf(tx, tx.fragment`r.item_id = ${itemId}`, newest)
  const answers = await requestsOf(tx, tx.fragment`r.answer_item_id = ${itemId}`, newest)
  if (asked.length + answers.length === 0) return null
  const today = dayOf(now)
  const view = (side: ProjectRequestSide) => (r: RequestRow): WorkItemRequest => {
    const s = summaryJson(r, { side, today, keys: new Map() })
    return { id: s.id, key: s.key, title: s.title, state: s.state, neededBy: s.neededBy, acceptedFor: s.acceptedFor, projectName: s.project.name, otherItemKey: s.otherItemKey, warnings: s.warnings }
  }
  return { asked: asked.map(view('asked')), answers: answers.map(view('received')) }
}

/** SQL: whether the item `itemId` (an expression) waits for a request. */
export const waitsForRequest = (tx: OrgTx, itemId: ReturnType<OrgTx['fragment']>) =>
  tx.fragment`exists (select 1 from project_requests pr where pr.org_id = ${tx.orgId} and pr.item_id = ${itemId} and pr.state in ('sent', 'accepted'))`

/** How many open requests each of `ids` waits for (only those that wait for one). */
export async function countOpenRequests(tx: OrgTx, ids: readonly string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.project_requests.count_of_items')<{ id: string; n: number }>`
    select item_id as id, count(*)::int as n from project_requests where org_id = ${tx.orgId} and item_id = any(${uuidArray(ids)}::uuid[]) and state in ('sent', 'accepted') group by item_id`
  return new Map(rows.map((r) => [r.id, r.n]))
}

// ── circles ─────────────────────────────────────────────────────────────────

/** SQL: whether a circle can leave the project: through a request it sent that an item of another one answers. */
const LEAVES = (tx: OrgTx, projectId: string) => tx.named('specs.project_requests.leaves_project')<{ yes: boolean }>`
  select exists (select 1 from project_requests where org_id = ${tx.orgId} and project_id = ${projectId} and state in ('accepted', 'done') and item_id is not null and answer_item_id is not null) as yes`

/**
 * Before "waits for" is added in a project, or a request is accepted with an item that existed (`projectId` null): one
 * change at a time of what can close a circle over several projects, so that each check sees the change before it. Adding
 * in a project no circle can leave shares the lock. It is taken before any work item is locked, also by a transaction
 * that changes items first and adds dependencies later; taken again, it is held already.
 */
export async function lockCircles(tx: OrgTx, projectId: string | null): Promise<void> {
  const alone = projectId === null || (await LEAVES(tx, projectId))[0]?.yes
  const key = `project_requests:${tx.orgId}`
  if (alone) await tx.named('specs.project_requests.circles_lock')`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`
  else await tx.named('specs.project_requests.circles_lock_shared')`select pg_advisory_xact_lock_shared(hashtextextended(${key}, 0))`
}

/**
 * Adding "`itemId` waits for `waitsForId`" inside the project, under `lockCircles`: 409 `dependency_cycle` when it would
 * close a circle that goes through another project. The circle inside the project is `addDependency`'s own check.
 */
export async function refuseCircleOfDependency(tx: OrgTx, itemId: string, waitsForId: string, projectId: string): Promise<void> {
  if ((await LEAVES(tx, projectId))[0]?.yes) await refuseCircle(tx, itemId, waitsForId)
}

/** Every "waits for" of the organisation: inside a project, and from an item to the one that answers its request. */
const EDGES = (tx: OrgTx) => tx.fragment`(
  select d.item_id, d.waits_for_id from work_item_dependencies d where d.org_id = ${tx.orgId}
  union all
  select r.item_id, r.answer_item_id from project_requests r where r.org_id = ${tx.orgId} and r.state in ('accepted', 'done') and r.item_id is not null and r.answer_item_id is not null)`

/** 409 when `waitsForId` waits for `itemId`, directly or not, naming the projects on the way and nothing else of them. */
export async function refuseCircle(tx: OrgTx, itemId: string, waitsForId: string): Promise<void> {
  const reached = await tx.named('specs.project_requests.circle')<{ id: string }>`
    with recursive walk(id) as (
      select ${waitsForId}::uuid
      union
      select e.waits_for_id from walk w join ${EDGES(tx)} e on e.item_id = w.id where w.id <> ${itemId}::uuid
    )
    select id from walk`
  if (!reached.some((r) => r.id === itemId)) return
  const ids = uuidArray(reached.map((r) => r.id))
  const edges = await tx.named('specs.project_requests.circle_edges')<{ itemId: string; waitsForId: string }>`
    select e.item_id as "itemId", e.waits_for_id as "waitsForId" from ${EDGES(tx)} e where e.item_id = any(${ids}::uuid[]) and e.waits_for_id = any(${ids}::uuid[])`
  const circle = [itemId, ...(findCycle(graphOf(edges), itemId, waitsForId) ?? [waitsForId])]
  const names = await tx.named('specs.project_requests.circle_projects')<{ id: string; name: string }>`
    select w.id, p.name from work_items w join spec_projects p on p.org_id = w.org_id and p.id = w.project_id where w.org_id = ${tx.orgId} and w.id = any(${uuidArray(circle)}::uuid[])`
  const nameOf = new Map(names.map((n) => [n.id, n.name]))
  const projects = [...new Set(circle.map((id) => nameOf.get(id)).filter((n): n is string => n !== undefined))]
  throw new ApiError('dependency_cycle', `This would make items of ${projects.join(' and ')} wait for each other.`, { details: { projects } })
}
