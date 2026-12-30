/**
 * Reading work items (SPC-10): the `spec_work_item` resolver (a key such as `NEX-12`, or an id, to its project), one item
 * as the API answers it, its page (dependencies both ways, links, children, linked criteria) and the lists. Every query
 * names the transaction's organisation as well as relying on row-level security, so a key of another organisation
 * finds nothing.
 */
import type { OrgTx } from '@nexgile/db'
import {
  ticketKindOf,
  WORK_ITEM_KEY_PATTERN,
  WORK_ITEM_REF_PATTERN,
  workItemKey,
  type PullRequestHost,
  type WorkItem,
  type WorkItemCriterion,
  type WorkItemDependencyOrigin,
  type WorkItemLink,
  type WorkItemLinkKind,
  type WorkItemLinkOrigin,
  type WorkItemPriority,
  type WorkItemStatus,
  type WorkItemTicket,
  type WorkItemType,
} from '@nexgile/platform-client'
import { parseRequirements, parseBugfix } from '@nexgile/spec-model/grammar'
import { STABLE_CRITERION_ID_SOURCE, STABLE_REQUIREMENT_ID_SOURCE } from '@nexgile/spec-model/requirement-ids'
import { defaultResourceGrants, type ResourceGrantRegistry, type ResourceRef } from '../../authz/authorize.ts'
import { ApiError } from '../../http/errors.ts'
import { ticketAddress } from '../../trackers/client.ts'
import { ownersOf, sendsOf, setsOf } from '../../trackers/sync/rules.ts'
import { rewordedIds } from './begun-with.ts'
import { decodeCursor, encodeCursor } from '../../modules/orgs/store.ts'
import { specsResolver } from '../authz.ts'
import { HAS_LEFT } from '../guests/former.ts'
import { isUuid, textArray, uuidArray } from './rules.ts'
import type { StoredTaskRef } from './tasks-doc.ts'

// ---- the resolver ----

export interface ItemLocation {
  id: string
  projectId: string
  specId: string | null
}

/**
 * The item a key or an id names in the transaction's organisation, or null. An item of a deleted spec is not found
 * (it comes back when the spec is restored); one of an archived project is found here and refused by the resolver.
 */
export async function findItem(tx: OrgTx, ref: string): Promise<ItemLocation | null> {
  if (isUuid(ref)) {
    const rows = await tx.named('specs.work_items.find_id')<ItemLocation>`
      select w.id, w.project_id as "projectId", w.spec_id as "specId"
      from work_items w left join specs s on s.id = w.spec_id and s.org_id = w.org_id
      where w.id = ${ref} and w.org_id = ${tx.orgId} and s.deleted_at is null`
    return rows[0] ?? null
  }
  if (!WORK_ITEM_KEY_PATTERN.test(ref)) return null
  const dash = ref.lastIndexOf('-')
  const rows = await tx.named('specs.work_items.find_key')<ItemLocation>`
    select w.id, w.project_id as "projectId", w.spec_id as "specId"
    from work_items w join spec_projects p on p.id = w.project_id and p.org_id = w.org_id
    left join specs s on s.id = w.spec_id and s.org_id = w.org_id
    where p.org_id = ${tx.orgId} and p.key = ${ref.slice(0, dash)} and w.number = ${Number(ref.slice(dash + 1))} and s.deleted_at is null`
  return rows[0] ?? null
}

/** The item a route names (404 when it is gone since `authorize()` resolved it). */
export async function requireItem(tx: OrgTx, ref: string): Promise<ItemLocation> {
  const found = await findItem(tx, ref)
  if (!found) throw new ApiError('not_found')
  return found
}

/**
 * Register the `spec_work_item` resolver (a key or an id) and SPC-11's `spec_phase` (a phase of a project, by id);
 * once per registry.
 */
export function registerWorkItemResolver(registry: ResourceGrantRegistry = defaultResourceGrants): void {
  if (!registry.get('spec_phase')) {
    registry.register(
      specsResolver('spec_phase', async (tx, id) => {
        const rows = await tx.named('specs.authz.phase')<{ projectId: string }>`select project_id as "projectId" from spec_project_phases where id = ${id} and org_id = ${tx.orgId}`
        return rows[0] ? { projectId: rows[0].projectId } : null
      }),
    )
  }
  if (registry.get('spec_work_item')) return
  registry.register(
    specsResolver(
      'spec_work_item',
      async (tx, ref) => {
        const found = await findItem(tx, ref)
        return found ? { projectId: found.projectId } : null
      },
      WORK_ITEM_REF_PATTERN,
    ),
  )
}

export const itemResource = (i: { params: { orgId: string; key: string } }): ResourceRef => ({ type: 'spec_work_item', id: i.params.key, orgId: i.params.orgId })

// ---- one item ----

export interface WorkItemRow {
  id: string
  orgId: string
  number: number
  projectId: string
  projectKey: string
  specId: string | null
  title: string
  status: WorkItemStatus
  /** WI-4: the item's own status and its name (null in a project without its own statuses). */
  statusId?: string | null
  statusName?: string | null
  priority: WorkItemPriority
  type: WorkItemType
  assigneeId: string | null
  assigneeName: string | null
  assigneeFormer: boolean
  parentId: string | null
  parentNumber: number | null
  phaseId: string | null
  startDate: string | null
  dueDate: string | null
  labels: Array<{ id: string; name: string; colour: string }>
  purpose: string
  acceptance: string[]
  outOfScope: string
  requirementIds: string[]
  blockedReason: string | null
  blockedBy: string | null
  blockedSource: 'person' | 'agent' | 'automation' | 'mcp' | 'api' | 'system' | null
  canceledFrom: WorkItemStatus | null
  /** WI-4: the status a canceled item had (restore puts it back when it is still of that category). */
  canceledFromStatusId?: string | null
  /** The task line (`taskId`), with what the sync keeps about it (tasks-doc.ts); the API shows the line only. */
  taskRef: StoredTaskRef | null
  orderKey: string | null
  detachedAt: Date | null
  pendingLink: boolean
  /** JSY-2: the ticket it is kept in step with, while its project there is and the item links the ticket. */
  ticket: { trackerId: string; kind: string; key: string; address: string; state: string; owners: Record<string, unknown>; sending: boolean; problems: WorkItemTicket['problems']; sendProblems: WorkItemTicket['problems'] } | null
  /** CWK-7: the word that names its model; null while nobody chose one. */
  model?: 'strong' | 'quick' | null
  /** The criteria with other words than when the work on it began. */
  reworded?: string[] | null
  /** PAS-2: taken over from the history of the code. */
  fromPast?: boolean
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
  version: number
}

/** JSY-2: the pairs of items (`tl.item_id`) and tickets that count now: the sync of their project (`ts`) is on, and the item still links the ticket. */
export const pairsNow = (tx: OrgTx) => tx.fragment`
  tracker_links tl
  join tracker_sync ts on ts.org_id = tl.org_id and ts.tracker_id = tl.tracker_id and ts.state = 'on'
  join tracker_projects tp on tp.org_id = tl.org_id and tp.id = tl.tracker_id and tp.state not in ('disconnected', 'removing')
  join work_item_links wl on wl.id = tl.link_id and wl.org_id = tl.org_id and wl.unlinked_at is null`

const ITEM_COLUMNS = (tx: OrgTx) => tx.fragment`
  w.id, w.org_id as "orgId", w.number, w.project_id as "projectId", p.key as "projectKey", w.spec_id as "specId", w.title, w.status,
  w.status_id as "statusId", st.name as "statusName", w.canceled_from_status_id as "canceledFromStatusId",
  w.priority, w.type, w.assignee_user_id as "assigneeId", ua.display_name as "assigneeName",
  (w.assignee_user_id is not null and ${HAS_LEFT(tx, tx.fragment`w.assignee_user_id`)}) as "assigneeFormer",
  w.parent_id as "parentId", wp.number as "parentNumber", w.phase_id as "phaseId", w.start_date::text as "startDate", w.due_date::text as "dueDate",
  coalesce((select json_agg(json_build_object('id', l.id, 'name', l.name, 'colour', l.colour) order by lower(l.name), l.id)
            from work_item_label_links ll join work_item_labels l on l.id = ll.label_id and l.org_id = ll.org_id
            where ll.org_id = w.org_id and ll.item_id = w.id), '[]'::json) as labels,
  w.purpose, w.acceptance, w.out_of_scope as "outOfScope", w.requirement_ids::text[] as "requirementIds", w.blocked_reason as "blockedReason",
  w.blocked_by as "blockedBy", w.blocked_source as "blockedSource", w.canceled_from as "canceledFrom", w.task_ref as "taskRef",
  w.order_key as "orderKey", w.detached_at as "detachedAt", w.pending_link as "pendingLink",
  (select json_build_object('trackerId', tl.tracker_id, 'kind', tp.kind, 'key', tl.key, 'address', tp.address, 'state', tl.state, 'owners', ts.owners, 'sending', ts.sending = 'on', 'problems', tl.problems, 'sendProblems', tl.send_problems)
   from ${pairsNow(tx)} where tl.org_id = w.org_id and tl.item_id = w.id) as ticket,
  w.model_word as model, case when w.status <> 'canceled' then array(${rewordedIds(tx)}) end as reworded, w.from_past as "fromPast", w.created_by as "createdBy",
  w.created_at as "createdAt", w.updated_at as "updatedAt", w.version`

const ITEM_FROM = (tx: OrgTx) => tx.fragment`
  work_items w join spec_projects p on p.id = w.project_id and p.org_id = w.org_id
  left join users ua on ua.id = w.assignee_user_id
  left join work_items wp on wp.id = w.parent_id and wp.org_id = w.org_id
  left join spec_work_item_statuses st on st.id = w.status_id and st.org_id = w.org_id`

/** One item by id (any state), or null; `forUpdate` locks its row first. */
export async function readItem(tx: OrgTx, id: string, opts: { forUpdate?: boolean } = {}): Promise<WorkItemRow | null> {
  if (opts.forUpdate) {
    const locked = await tx.named('specs.work_items.lock')<{ id: string }>`select id from work_items where id = ${id} and org_id = ${tx.orgId} for update`
    if (!locked[0]) return null
  }
  const rows = await tx.named('specs.work_items.read')<WorkItemRow>`select ${ITEM_COLUMNS(tx)} from ${ITEM_FROM(tx)} where w.id = ${id} and w.org_id = ${tx.orgId}`
  return rows[0] ? normalise(rows[0]) : null
}

/** Items by id (any state; one query), in no particular order: a page of SPC-11's query reads its rows here. */
export async function readItemsByIds(tx: OrgTx, ids: readonly string[]): Promise<WorkItemRow[]> {
  if (ids.length === 0) return []
  const rows = await tx.named('specs.work_items.read_many')<WorkItemRow>`
    select ${ITEM_COLUMNS(tx)} from ${ITEM_FROM(tx)} where w.org_id = ${tx.orgId} and w.id = any(${uuidArray(ids)}::uuid[])`
  return rows.map(normalise)
}

function normalise(r: WorkItemRow): WorkItemRow {
  return { ...r, labels: r.labels ?? [], acceptance: Array.isArray(r.acceptance) ? r.acceptance : [], requirementIds: r.requirementIds ?? [] }
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null)

export const keyOf = (r: Pick<WorkItemRow, 'projectKey' | 'number'>): string => workItemKey(r.projectKey, r.number)

/** Whether an item is linked to a task line now (not detached, not canceled: a canceled item's line is removed). */
export function hasTaskLine(row: Pick<WorkItemRow, 'taskRef' | 'detachedAt' | 'status'>): boolean {
  if (!row.taskRef || row.status === 'canceled') return false
  // a line that is being written has the title, the parent and the criteria of this moment already
  return row.taskRef.line === 'writing' || (row.taskRef.taskId !== '' && !row.detachedAt)
}

/**
 * The ticket of an item as the API answers it, with the fields that it sets: not the title while a line of `tasks.md` does,
 * and none once the tracker does not show the ticket any more, for they are the item's own again then. `sends`: the fields that
 * the ticket gets from here (JSY-2.2), while `sending`; in a test nothing is sent.
 */
export function ticketJson(row: Pick<WorkItemRow, 'ticket' | 'taskRef' | 'detachedAt' | 'status'>): WorkItemTicket | null {
  const t = row.ticket
  if (!t) return null
  const there = t.state === 'linked'
  const owners = ownersOf(t.owners)
  const [sets, sends] = there ? [setsOf(owners), sendsOf(owners)] : [[], []]
  // what was said of a field that another side sets by now counts for nothing
  const problems = [...t.problems.filter((p) => sets.includes(p.field)), ...t.sendProblems.filter((p) => sends.includes(p.field))]
  return { kind: ticketKindOf(t.kind), key: t.key, url: ticketAddress(t.address, t.key), there, sets: sets.filter((field) => field !== 'title' || !hasTaskLine(row)), sends, sending: there && t.sending, problems }
}

/** An item as the API answers it. */
export function itemJson(r: WorkItemRow): WorkItem {
  const ticket = ticketJson(r)
  return {
    id: r.id,
    key: keyOf(r),
    number: r.number,
    projectId: r.projectId,
    specId: r.specId,
    title: r.title,
    status: r.status,
    statusId: r.statusId ?? null,
    statusName: r.statusId ? (r.statusName ?? null) : null,
    priority: r.priority,
    type: r.type,
    assigneeId: r.assigneeId,
    assigneeName: r.assigneeName ? r.assigneeName.slice(0, 200) : null,
    assigneeFormer: r.assigneeFormer,
    // a parent outside the part of the project that the reader sees is none (SGN-7)
    parentId: r.parentNumber !== null ? r.parentId : null,
    parentKey: r.parentNumber !== null && r.parentId ? workItemKey(r.projectKey, r.parentNumber) : null,
    phaseId: r.phaseId,
    startDate: r.startDate,
    dueDate: r.dueDate,
    labels: r.labels,
    description: { purpose: r.purpose, acceptance: r.acceptance, outOfScope: r.outOfScope },
    requirementIds: r.requirementIds,
    blockedReason: r.blockedReason,
    blockedBy: r.status === 'blocked' && r.blockedSource ? { userId: r.blockedBy, source: r.blockedSource } : null,
    taskRef: r.taskRef?.taskId ? { specId: r.taskRef.specId, documentId: r.taskRef.documentId, taskId: r.taskRef.taskId } : null,
    orderKey: r.orderKey,
    detachedAt: iso(r.detachedAt),
    pendingLink: r.pendingLink,
    ...(ticket ? { ticket } : {}),
    ...(r.model ? { model: r.model } : {}),
    ...(r.reworded?.length ? { rewordedCriteria: r.reworded } : {}),
    ...(r.fromPast ? { fromPast: true as const } : {}),
    createdBy: r.createdBy,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    version: r.version,
  }
}

// ---- the page of an item ----

export interface DependencyView {
  id: string
  key: string
  title: string
  status: WorkItemStatus
  /** WI-4: the other item's own status name (null: its category's built-in name). */
  statusName?: string | null
  origin: WorkItemDependencyOrigin
}

/** The items `itemId` waits for, and those waiting for it, in key order. */
export async function dependenciesOf(tx: OrgTx, itemId: string): Promise<{ waitsFor: DependencyView[]; blocks: DependencyView[] }> {
  const rows = await tx.named('specs.work_items.dependencies')<{ dir: 'waits' | 'blocks'; id: string; projectKey: string; number: number; title: string; status: WorkItemStatus; statusName: string | null; origin: WorkItemDependencyOrigin }>`
    select 'waits' as dir, o.id, p.key as "projectKey", o.number, o.title, o.status, st.name as "statusName", d.origin
    from work_item_dependencies d join work_items o on o.id = d.waits_for_id and o.org_id = d.org_id join spec_projects p on p.id = o.project_id and p.org_id = o.org_id
    left join spec_work_item_statuses st on st.id = o.status_id and st.org_id = o.org_id
    where d.org_id = ${tx.orgId} and d.item_id = ${itemId}
    union all
    select 'blocks' as dir, o.id, p.key as "projectKey", o.number, o.title, o.status, st.name as "statusName", d.origin
    from work_item_dependencies d join work_items o on o.id = d.item_id and o.org_id = d.org_id join spec_projects p on p.id = o.project_id and p.org_id = o.org_id
    left join spec_work_item_statuses st on st.id = o.status_id and st.org_id = o.org_id
    where d.org_id = ${tx.orgId} and d.waits_for_id = ${itemId}
    order by number`
  const view = (r: (typeof rows)[number]): DependencyView => ({ id: r.id, key: workItemKey(r.projectKey, r.number), title: r.title, status: r.status, statusName: r.statusName, origin: r.origin })
  return { waitsFor: rows.filter((r) => r.dir === 'waits').map(view), blocks: rows.filter((r) => r.dir === 'blocks').map(view) }
}

export interface LinkRow {
  id: string
  itemId: string
  kind: WorkItemLinkKind
  ref: Record<string, unknown>
  origin: WorkItemLinkOrigin
  createdBy: string | null
  createdAt: Date
}

export async function linksOf(tx: OrgTx, itemId: string): Promise<LinkRow[]> {
  return tx.named('specs.work_items.links')<LinkRow>`
    select id, item_id as "itemId", kind, ref, origin, created_by as "createdBy", created_at as "createdAt"
    from work_item_links where org_id = ${tx.orgId} and item_id = ${itemId} and unlinked_at is null
    order by created_at, id`
}

export function linkJson(l: LinkRow): WorkItemLink {
  const base = { id: l.id, origin: l.origin, createdBy: l.createdBy, createdAt: l.createdAt.toISOString() }
  if (l.kind === 'pull_request') {
    const r = l.ref as { provider?: Exclude<PullRequestHost, 'github'>; repo: string; number: number; url: string; title?: string | null; state?: string | null; checks?: string | null; review?: string | null; headRef?: string | null; author?: string | null; updatedAt?: string | null; mergedAt?: string | null; staleSince?: string | null; takesBack?: boolean }
    // SPC-12's fields once the pull request has been read (absent on a link never read)
    const read = r.headRef !== undefined || r.staleSince !== undefined
    return {
      ...base,
      kind: 'pull_request',
      ref: {
        ...(r.provider ? { provider: r.provider } : {}),
        repo: r.repo,
        number: r.number,
        url: r.url,
        title: r.title ?? null,
        state: (r.state ?? null) as never,
        checks: (r.checks ?? null) as never,
        review: (r.review ?? null) as never,
        ...(read ? { headRef: r.headRef ?? null, author: r.author ?? null, updatedAt: r.updatedAt ?? null, mergedAt: r.mergedAt ?? null, staleSince: r.staleSince ?? null } : {}),
        ...(r.takesBack ? { takesBack: true as const } : {}),
      },
    }
  }
  if (l.kind === 'external') {
    const r = l.ref as { url: string; title?: string | null }
    return { ...base, kind: 'external', ref: { url: r.url, title: r.title ?? null } }
  }
  const r = l.ref as { workspaceId: string; threadId: string; url?: string | null }
  return { ...base, kind: 'thread', ref: { workspaceId: r.workspaceId, threadId: r.threadId, url: r.url ?? null } }
}

export async function childrenOf(tx: OrgTx, itemId: string): Promise<Array<{ id: string; key: string; title: string; status: WorkItemStatus; statusName: string | null }>> {
  const rows = await tx.named('specs.work_items.children')<{ id: string; projectKey: string; number: number; title: string; status: WorkItemStatus; statusName: string | null }>`
    select c.id, p.key as "projectKey", c.number, c.title, c.status, st.name as "statusName"
    from work_items c join spec_projects p on p.id = c.project_id and p.org_id = c.org_id
    left join spec_work_item_statuses st on st.id = c.status_id and st.org_id = c.org_id
    where c.org_id = ${tx.orgId} and c.parent_id = ${itemId}
    order by c.number limit 1000`
  return rows.map((r) => ({ id: r.id, key: workItemKey(r.projectKey, r.number), title: r.title, status: r.status, statusName: r.statusName }))
}

/** A sub-item as its parent's brief names it, with what the brief of the sub-item itself would ask for. */
export interface SubItemView {
  id: string
  key: string
  specId: string | null
  title: string
  status: WorkItemStatus
  statusName: string | null
  purpose: string
  acceptance: string[]
  criteria: WorkItemCriterion[]
}

/** At most so many sub-items are read for one brief. */
const BRIEF_SUB_ITEMS = 100

/**
 * The items under `item`, at any depth, in the order of their numbers with each one's own below it; canceled ones are
 * left out. A criterion that two of them share names no item of this family as doing the rest: a run of the parent does
 * them all.
 */
export async function subItemsOf(tx: OrgTx, spec: SpecInfo | null, item: Pick<WorkItemRow, 'id'>): Promise<SubItemView[]> {
  const ids = (
    await tx.named('specs.work_items.descendants')<{ id: string }>`
      with recursive down(id, path) as (
        select id, array[number] from work_items where org_id = ${tx.orgId} and parent_id = ${item.id} and status <> 'canceled'
        union all
        select w.id, down.path || w.number from work_items w join down on w.parent_id = down.id
        where w.org_id = ${tx.orgId} and w.status <> 'canceled' and cardinality(down.path) < 20
      )
      select id from down order by path limit ${BRIEF_SUB_ITEMS}`
  ).map((r) => r.id)
  return itemViews(tx, spec, ids, [item.id, ...ids])
}

/** The items as a brief says what each asks for, in the order of `ids`; no criterion names one of `family` as doing the rest. */
export async function itemViews(tx: OrgTx, spec: SpecInfo | null, ids: readonly string[], family: readonly string[]): Promise<SubItemView[]> {
  if (ids.length === 0) return []
  const rows = new Map((await readItemsByIds(tx, ids)).map((r) => [r.id, r]))
  const specs = new Map<string, SpecInfo | null>(spec ? [[spec.id, spec]] : [])
  const out: SubItemView[] = []
  for (const id of ids) {
    const row = rows.get(id)
    if (!row) continue
    if (row.specId && !specs.has(row.specId)) specs.set(row.specId, await specInfo(tx, row.specId))
    const criteria = await criteriaOfItem(tx, row.specId ? (specs.get(row.specId) ?? null) : null, row, family)
    out.push({ id: row.id, key: keyOf(row), specId: row.specId, title: row.title, status: row.status, statusName: row.statusName ?? null, purpose: row.purpose, acceptance: row.acceptance, criteria })
  }
  return out
}

/** What a line is of: a criterion of a spec (its id as the item has it), or a line of an item's own. */
export type AcceptanceSource = { specId: string; criterion: string } | { itemId: string; words: string }

/** A line of what has to be done, and what it is of; null: it only names a task, or is a criterion that other items do their part of. */
export interface AcceptanceLine {
  text: string
  of: AcceptanceSource | null
}

/**
 * What has to hold for the item to be done, one line each, for the thread that works on it: its linked criteria, its
 * own lines, then what its open sub-items ask for (a criterion once; a sub-item that asks for nothing by its title).
 */
export function acceptanceLinesOf(item: { id: string; specId: string | null; criteria: readonly WorkItemCriterion[]; acceptance: readonly string[] }, subItems: readonly SubItemView[]): AcceptanceLine[] {
  const named = new Set<string>()
  const lines = (specId: string | null, criteria: readonly WorkItemCriterion[]) =>
    criteria.flatMap((c): AcceptanceLine[] => {
      if (!c.text || named.has(c.text)) return []
      named.add(c.text)
      return [{ text: `${criterionName(c)} ${c.text}`, of: specId === null || sharedNote(c) !== null ? null : { specId, criterion: c.id } }]
    })
  const own = (itemId: string, words: string, text = words): AcceptanceLine => ({ text, of: { itemId, words } })
  const out = [...lines(item.specId, item.criteria), ...item.acceptance.map((words) => own(item.id, words))]
  for (const sub of subItems) {
    if (sub.status === 'done') continue
    const asks = sub.criteria.some((c) => c.text) || sub.acceptance.length > 0
    out.push(...lines(sub.specId, sub.criteria), ...sub.acceptance.map((words) => own(sub.id, words, `${sub.key}: ${words}`)), ...(asks ? [] : [{ text: `${sub.key} is done: ${sub.title}`, of: null }]))
  }
  return out
}

/** Their words alone. */
export const acceptanceLines = (item: { criteria: readonly WorkItemCriterion[]; acceptance: readonly string[] }, subItems: readonly SubItemView[]): string[] =>
  acceptanceLinesOf({ id: '', specId: null, ...item }, subItems).map((line) => line.text)

/** What the brief and the page say about the item's spec: its name, folder and documents. */
export interface SpecInfo {
  id: string
  slug: string
  title: string
  type: string
  /** The connected repository's specs folder (`.nexgile/specs` unless the connection says otherwise). */
  specsRoot: string
  documents: Array<{ kind: string; markdown: string }>
  /** The file names of its API contracts (DSI-1). */
  contracts?: string[]
}

export async function specInfo(tx: OrgTx, specId: string): Promise<SpecInfo | null> {
  const rows = await tx.named('specs.work_items.spec')<{ id: string; slug: string; title: string; type: string; specsRoot: string | null }>`
    select s.id, s.slug, s.title, s.type, c.specs_root as "specsRoot"
    from specs s left join spec_project_repositories c on c.id = s.repository_id and c.org_id = s.org_id
    where s.id = ${specId} and s.org_id = ${tx.orgId} and s.deleted_at is null`
  const spec = rows[0]
  if (!spec) return null
  const documents = await tx.named('specs.work_items.spec_documents')<{ kind: string; markdown: string }>`
    select kind, markdown from spec_documents where org_id = ${tx.orgId} and spec_id = ${specId} and kind <> 'contract' and deleted_at is null order by kind`
  // DSI-1: its API contracts by name (the brief names their files; a cloud run gets the texts as files)
  const contracts = await tx.named('specs.work_items.spec_contracts')<{ name: string }>`
    select name from spec_documents where org_id = ${tx.orgId} and spec_id = ${specId} and kind = 'contract' and deleted_at is null order by lower(name)`
  return { id: spec.id, slug: spec.slug, title: spec.title, type: spec.type, specsRoot: spec.specsRoot ?? '.nexgile/specs', documents, contracts: contracts.map((c) => c.name) }
}

/** The text of each criterion id in the spec's requirements (or bugfix) document now; null for one it does not have. */
export function criteriaText(spec: SpecInfo | null, ids: readonly string[]): Array<{ id: string; text: string | null }> {
  if (ids.length === 0) return []
  const texts = new Map<string, string>()
  for (const d of spec?.documents ?? []) {
    const file = d.kind === 'requirements' ? parseRequirements(d.markdown) : d.kind === 'bugfix' ? parseBugfix(d.markdown) : null
    for (const c of file?.criteria ?? []) if (!texts.has(c.id)) texts.set(c.id, c.text.slice(0, 4000))
  }
  const prefix = spec ? `${spec.slug}:` : null
  return ids.map((id) => {
    const own = prefix && id.startsWith(prefix) ? id.slice(prefix.length) : id
    return { id, text: texts.get(own) ?? null }
  })
}

/** `REQ-PRL-004`, `AC-PRL-004.1`: an id that says itself what it belongs to, unlike the `1.2` of a spec. */
const STABLE_ID = new RegExp(`^(?:${STABLE_REQUIREMENT_ID_SOURCE}|${STABLE_CRITERION_ID_SOURCE})$`, 'i')
/** An id without the name of the spec before it, as the documents write it. */
const bareId = (id: string): string => id.slice(id.lastIndexOf(':') + 1).toUpperCase()
/** What each requirement and criterion of a document says: of a requirement its title. */
const saidIn = (d: { kind: string; markdown: string }): Array<{ id: string; text: string }> => {
  if (d.kind === 'bugfix') return parseBugfix(d.markdown).criteria
  if (d.kind !== 'requirements') return []
  const { requirements, criteria } = parseRequirements(d.markdown)
  return [...criteria, ...requirements.map((r) => ({ id: r.id, text: r.title }))]
}

/** A requirement's title and its criteria below it, as many as fit whole. */
function wholeRequirement(title: string, criteria: readonly string[]): string {
  let out = title
  for (const [i, line] of criteria.entries()) {
    const more = `\nand ${criteria.length - i} more`
    if (out.length + 1 + line.length + (i < criteria.length - 1 ? more.length : 0) > 4000) return out + more
    out += `\n${line}`
  }
  return out
}

/**
 * QAL-2: what an id says that is no criterion of the item's spec: a whole requirement of it, or a rule or requirement of another document of the
 * project (an item without a spec names `REQ-PRL-004`, a rule of a feature). A feature in the item's Context goes before the others. One with two
 * texts gets none: a wrong text would be worse. A requirement of a feature that has criteria is said with them, each on a line of its own
 * (DPH-1): its title alone asks for nothing.
 */
async function textsElsewhere(tx: OrgTx, item: Pick<WorkItemRow, 'id' | 'projectId'>, spec: SpecInfo | null, ids: readonly string[]): Promise<Map<string, string>> {
  const { projectId } = item
  const found = new Map<string, Set<string>>()
  const add = (id: string, text: string) => void (text.trim() && found.set(bareId(id), (found.get(bareId(id)) ?? new Set()).add(text.slice(0, 4000))))
  const left = () => [...new Set(ids.map(bareId))].filter((id) => !found.has(id))
  for (const d of spec?.documents ?? []) for (const said of saidIn(d)) if (left().includes(bareId(said.id))) add(said.id, said.text)
  const inRules = left().filter((id) => STABLE_ID.test(id))
  if (inRules.length > 0) {
    const rules = await tx.named('specs.work_items.rules_named')<{ ref: string; text: string; criteria: string[] | null; isInContext: boolean }>`
      select r.ref, r.text, l.id is not null as "isInContext",
        case when r.has_criteria then (select array_agg(concat_ws(' ', c.ref, c.text) order by c.position, c.id) from feature_rules c where c.org_id = r.org_id and c.requirement_id = r.id and c.gone_at is null) end as criteria
      from feature_rules r join spec_documents d on d.org_id = r.org_id and d.id = r.document_id and d.deleted_at is null
        left join work_item_context_links l on l.org_id = r.org_id and l.item_id = ${item.id} and l.document_id = r.document_id
      where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and upper(r.ref) = any(${textArray(inRules)}::text[]) and r.gone_at is null
      limit 1000`
    const inContext = new Set(rules.flatMap((r) => (r.isInContext ? [bareId(r.ref)] : [])))
    for (const r of rules) if (r.isInContext || !inContext.has(bareId(r.ref))) add(r.ref, r.criteria ? wholeRequirement(r.text, r.criteria) : r.text)
  }
  const inSpecs = left().filter((id) => STABLE_ID.test(id))
  if (inSpecs.length > 0) {
    const documents = await tx.named('specs.work_items.criteria_named')<{ kind: string; markdown: string }>`
      select d.kind, d.markdown from spec_documents d join specs s on s.org_id = d.org_id and s.id = d.spec_id and s.deleted_at is null
      where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind in ('requirements', 'bugfix') and d.deleted_at is null
        and exists (select 1 from unnest(${textArray(inSpecs)}::text[]) as q (id) where strpos(upper(d.markdown), q.id) > 0)
      order by d.id limit 50`
    for (const said of documents.flatMap(saidIn)) if (inSpecs.includes(bareId(said.id))) add(said.id, said.text)
  }
  return new Map([...found].flatMap(([id, texts]) => (texts.size === 1 ? [[id, [...texts][0]!] as const] : [])))
}

/**
 * The item's criteria with their texts, and for each the other items of its spec that it is linked on: a criterion
 * such as "keeps its last state for 10 years" is often the work of several tasks, and none of them meets it alone. Its
 * own parent and sub-items are the same work, and a canceled item does nothing for it; nor is an item of `family` named.
 */
export async function criteriaOfItem(tx: OrgTx, spec: SpecInfo | null, item: Pick<WorkItemRow, 'id' | 'projectId' | 'specId' | 'parentId' | 'requirementIds'>, family: readonly string[] = []): Promise<WorkItemCriterion[]> {
  const ofSpec = criteriaText(spec, item.requirementIds)
  const unknown = ofSpec.flatMap((c) => (c.text === null ? [c.id] : []))
  const elsewhere = unknown.length === 0 ? null : await textsElsewhere(tx, item, spec, unknown)
  const criteria = elsewhere ? ofSpec.map((c) => (c.text === null ? { id: c.id, text: elsewhere.get(bareId(c.id)) ?? null } : c)) : ofSpec
  if (!spec || !item.specId || criteria.length === 0) return criteria
  const rows = await tx.named('specs.work_items.shared_criteria')<{ projectKey: string; number: number; status: WorkItemStatus; requirementIds: string[] }>`
    select p.key as "projectKey", o.number, o.status, o.requirement_ids as "requirementIds"
    from work_items o join spec_projects p on p.id = o.project_id and p.org_id = o.org_id
    where o.org_id = ${tx.orgId} and o.spec_id = ${item.specId} and o.id <> ${item.id} and o.status <> 'canceled'
      and o.id is distinct from ${item.parentId}::uuid and o.parent_id is distinct from ${item.id}::uuid
      and o.id <> all(${uuidArray(family)}::uuid[])
      and o.requirement_ids && ${textArray(item.requirementIds)}::text[]
    order by o.number limit 1000`
  return criteria.map((c) => {
    const alsoOn = rows.filter((r) => r.requirementIds.includes(c.id)).slice(0, 20).map((r) => ({ key: workItemKey(r.projectKey, r.number), done: r.status === 'done' }))
    return alsoOn.length > 0 ? { ...c, alsoOn } : c
  })
}

/** How that note begins: what a run found out about such a line is found again by it (`handoff/tried-lines.ts`). */
export const PART_OF_IT = "only this item's part: "

/**
 * What a brief says beside a criterion that other items do their part of, for an agent that takes "done when" at its
 * word: null when no other item is left to do any of it, for then it has to hold with this one.
 */
function sharedNote(c: Pick<WorkItemCriterion, 'alsoOn'>): string | null {
  const open = (c.alsoOn ?? []).filter((o) => !o.done).map((o) => o.key)
  if (open.length === 0) return null
  const named = open.length > 4 ? [...open.slice(0, 3), `${open.length - 3} more`] : open
  const rest = named.length > 1 ? `${named.slice(0, -1).join(', ')} and ${named.at(-1)}` : named[0]
  return `${PART_OF_IT}${rest} ${open.length === 1 ? 'does' : 'do'} the rest`
}

/** A criterion's id for an agent, with that note where there is one: "6.1", or "6.1 (only this item's part: NEX-7 does the rest)". */
export function criterionName(c: Pick<WorkItemCriterion, 'id' | 'alsoOn'>): string {
  const note = sharedNote(c)
  return note ? `${c.id} (${note})` : c.id
}

// ---- lists ----

export interface EventRow {
  id: string
  field: string
  old: unknown
  new: unknown
  source: string
  actorUserId: string | null
  actorName: string | null
  sourceRef: string | null
  at: Date
}

/** An item's history, oldest first. */
export async function listEvents(tx: OrgTx, itemId: string, page: { limit: number; cursor?: string }): Promise<{ items: EventRow[]; nextCursor: string | null }> {
  const after = decodeCursor(page.cursor)
  const rows = await tx.named('specs.work_items.events')<EventRow & { us: string }>`
    select e.id, e.field, e.old, e.new, e.source, e.actor_user_id as "actorUserId", u.display_name as "actorName", e.source_ref as "sourceRef", e.at,
           (extract(epoch from e.at) * 1000000)::bigint::text as us
    from work_item_events e left join users u on u.id = e.actor_user_id
    where e.org_id = ${tx.orgId} and e.item_id = ${itemId}
      and (${after?.us ?? null}::bigint is null
           or (e.at, e.id) > (to_timestamp(0) + ${after?.us ?? null}::bigint * interval '1 microsecond', ${after?.id ?? null}::uuid))
    order by e.at, e.id
    limit ${page.limit + 1}`
  const more = rows.length > page.limit
  const items = rows.slice(0, page.limit)
  const last = items[items.length - 1]
  // rows written before the history kept names hold an id alone
  const names = await namesOfPlaces(tx, items.flatMap((e) => [placeOf(e.field, e.old), placeOf(e.field, e.new)]))
  return {
    items: items.map(({ us: _us, ...e }) => ({ ...e, old: placeOf(e.field, e.old) ? names(e.field, e.old) : e.old, new: placeOf(e.field, e.new) ? names(e.field, e.new) : e.new })),
    nextCursor: more && last ? encodeCursor(last.us, last.id) : null,
  }
}

/** The id of a phase or parent that a history value holds alone, without its name. */
function placeOf(field: string, value: unknown): { field: 'phase' | 'parent'; id: string } | null {
  return (field === 'phase' || field === 'parent') && typeof value === 'string' ? { field, id: value } : null
}

/**
 * What the history says of a phase or a parent: `{ id, name }` or `{ id, key }`, so that it can be read after the phase
 * was renamed or deleted. An id that names nothing any more stays `{ id }`.
 */
export async function namesOfPlaces(tx: OrgTx, places: ReadonlyArray<{ field: 'phase' | 'parent'; id: string } | null>): Promise<(field: string, value: unknown) => unknown> {
  const ids = (field: 'phase' | 'parent') => [...new Set(places.flatMap((p) => (p?.field === field ? [p.id] : [])))]
  const phaseIds = ids('phase')
  const phases = phaseIds.length === 0 ? [] : await tx.named('specs.work_items.event_phases')<{ id: string; name: string }>`
    select id, name from spec_project_phases where org_id = ${tx.orgId} and id = any(${uuidArray(phaseIds)}::uuid[])`
  const phaseNames = new Map(phases.map((p) => [p.id, p.name]))
  const keys = await keysOf(tx, ids('parent'))
  return (field, value) => {
    const place = placeOf(field, value)
    if (!place) return value
    const said = place.field === 'phase' ? { name: phaseNames.get(place.id) } : { key: keys.get(place.id) }
    return { id: place.id, ...(Object.values(said)[0] === undefined ? {} : said) }
  }
}

export interface CommentRow {
  id: string
  authorUserId: string | null
  authorName: string | null
  source: 'person' | 'agent' | 'automation' | 'mcp' | 'api'
  /** The MCP client's name for source `mcp` (HND-01), else null. */
  sourceRef: string | null
  body: string
  createdAt: Date
}

/** An item's discussion, oldest first. */
export async function listComments(tx: OrgTx, itemId: string, page: { limit: number; cursor?: string }): Promise<{ items: CommentRow[]; nextCursor: string | null }> {
  const after = decodeCursor(page.cursor)
  const rows = await tx.named('specs.work_items.comments')<CommentRow & { us: string }>`
    select c.id, c.author_user_id as "authorUserId", u.display_name as "authorName", c.source, c.source_ref as "sourceRef", c.body, c.created_at as "createdAt",
           (extract(epoch from c.created_at) * 1000000)::bigint::text as us
    from work_item_comments c left join users u on u.id = c.author_user_id
    where c.org_id = ${tx.orgId} and c.item_id = ${itemId}
      and (${after?.us ?? null}::bigint is null
           or (c.created_at, c.id) > (to_timestamp(0) + ${after?.us ?? null}::bigint * interval '1 microsecond', ${after?.id ?? null}::uuid))
    order by c.created_at, c.id
    limit ${page.limit + 1}`
  const more = rows.length > page.limit
  const items = rows.slice(0, page.limit)
  const last = items[items.length - 1]
  return { items: items.map(({ us: _us, ...c }) => c), nextCursor: more && last ? encodeCursor(last.us, last.id) : null }
}

export function commentJson(c: CommentRow) {
  return { id: c.id, authorUserId: c.authorUserId, authorName: c.authorName ? c.authorName.slice(0, 200) : null, source: c.source, sourceRef: c.sourceRef ?? null, body: c.body, createdAt: c.createdAt.toISOString() }
}

export function eventJson(e: EventRow) {
  return { id: e.id, field: e.field, old: e.old ?? null, new: e.new ?? null, source: e.source as never, actorUserId: e.actorUserId, actorName: e.actorName ? e.actorName.slice(0, 200) : null, sourceRef: e.sourceRef ?? null, at: e.at.toISOString() }
}

/** Items by id with their keys (for messages naming a loop of dependencies). */
export async function keysOf(tx: OrgTx, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.work_items.keys')<{ id: string; projectKey: string; number: number }>`
    select w.id, p.key as "projectKey", w.number from work_items w join spec_projects p on p.id = w.project_id and p.org_id = w.org_id
    where w.org_id = ${tx.orgId} and w.id = any(${uuidArray(ids)}::uuid[])`
  return new Map(rows.map((r) => [r.id, workItemKey(r.projectKey, r.number)]))
}
