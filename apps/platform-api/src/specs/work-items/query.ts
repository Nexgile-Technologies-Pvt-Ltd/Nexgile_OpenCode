/**
 * The query of SPC-11's views: a `WorkItemQuery` (filters, one or two sort keys, the columns to return, a cursor) as
 * one keyset query over a project's items, or over every project the person can view ("My work"), and the counts of
 * the groups route. `WorkItemQuery` has already refused unknown keys, sorts and columns outside the fixed lists, too
 * many values and a cursor this service did not make for the sort, so nothing here is built from what a request says:
 * each sort key and filter picks one of the fragments written below, and every value is a bound parameter.
 *
 * A page is read in two queries: the ids of the page in order (with the sort values of each, for the next cursor),
 * then those items' columns (records.ts), so the per-item subqueries run for the page only. Sorting ends with the item's
 * key (the project's key, then the number), so the order is total and a cursor names one place in it; nulls (no
 * assignee, no date, no manual place) come last whichever way a key is sorted.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import {
  ACTIVE_ITEM_RUN_STATUSES,
  cursorShape,
  decodeWorkItemCursor,
  encodeWorkItemCursor,
  sortTerms,
  WORK_ITEM_ALWAYS_FIELDS,
  WORK_ITEM_CONTEXT_KINDS,
  WORK_ITEM_PRIORITIES,
  WORK_ITEM_STATUSES,
  WORK_ITEM_TYPES,
  type WorkItem,
  type WorkItemGroup,
  type WorkItemGroupField,
  type WorkItemGroups,
  type WorkItemListItem,
  type WorkItemQuery,
  type WorkItemSortKey,
  type WorkItemStatus,
  type WorkItemViewQuery,
} from '@nexgile/platform-client'
import type { Who } from '../../authz/own-roles.ts'
import { ofProject } from '../../knowledge/shared/rule.ts'
import { viewableProjectCondition } from '../authz.ts'
import { countOpenRequests, waitsForRequest } from '../project-requests/links.ts'
import { resolvePhaseFilter } from './phase-filters.ts'
import { itemJson, linkJson, readItemsByIds, type LinkRow } from './records.ts'
import { isUuid, uuidArray } from './rules.ts'
import { customStatuses } from './statuses.ts'
import { likeWords } from '../../text-search/like-words.ts'

/** Whose items a query reads: one project, or every project the viewer can view ("My work"). */
export interface QueryScope {
  /** The project; null for "My work". */
  projectId: string | null
  viewer: { userId: string; who: Who }
  /** Today in the viewer's time zone (the query's `tz`, UTC without one; `YYYY-MM-DD`), for what is due and the relative phase filters. */
  today: string
}

/** The filters of a query (a `WorkItemViewQuery` without its sort and columns). */
export type WorkItemFilters = Omit<WorkItemViewQuery, 'sort' | 'fields'>

/** The filter keys a query uses, for the slow-query log (never their values). */
export function filterKeys(q: Partial<WorkItemViewQuery>): string[] {
  return Object.keys(q).filter((k) => k !== 'limit' && k !== 'cursor' && (q as Record<string, unknown>)[k] !== undefined).sort()
}

/** A Postgres text[] literal of any strings (each quoted, `"` and `\` escaped). */
export function quotedTextArray(values: readonly string[]): string {
  return `{${values.map((v) => `"${v.replace(/["\\]/g, (c) => `\\${c}`)}"`).join(',')}}`
}

const enumArray = (values: readonly string[], allowed: readonly string[]): string => {
  for (const v of values) if (!allowed.includes(v)) throw new TypeError('work_items: not an allowed value')
  return `{${values.join(',')}}`
}

/** Monday and Sunday of the week of `today` (ISO weeks). */
export function weekOf(today: string): { from: string; to: string } {
  const d = new Date(`${today}T00:00:00.000Z`)
  const back = (d.getUTCDay() + 6) % 7
  const monday = new Date(d.getTime() - back * 86_400_000)
  const sunday = new Date(monday.getTime() + 6 * 86_400_000)
  return { from: monday.toISOString().slice(0, 10), to: sunday.toISOString().slice(0, 10) }
}

/** The FROM of every query here: the item, its project, its assignee and (for "My work") the viewer's role. */
function fromClause(tx: OrgTx, scope: QueryScope): SqlFragment {
  return tx.fragment`
    work_items w join spec_projects p on p.id = w.project_id and p.org_id = w.org_id
    left join users ua on ua.id = w.assignee_user_id
    left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${scope.viewer.userId}`
}

/**
 * Items of a deleted spec are left out (as SPC-10's reads leave them out). Asked as `not exists` rather than through a
 * join, so the planner can still read the project's items in an index's order and stop at the page's end.
 */
function scopeCondition(tx: OrgTx, scope: QueryScope): SqlFragment {
  const live = tx.fragment`(w.spec_id is null or not exists (select 1 from specs ds where ds.id = w.spec_id and ds.org_id = w.org_id and ds.deleted_at is not null))`
  if (scope.projectId !== null) return tx.fragment`w.org_id = ${tx.orgId} and w.project_id = ${scope.projectId} and ${live}`
  return tx.fragment`w.org_id = ${tx.orgId} and p.archived_at is null and ${live} and ${viewableProjectCondition(tx, scope.viewer.who)}`
}

/** `LIKE` text for `q`: the words as typed, wildcards taken literally. */

/** The WHERE of a query: the scope and every filter given (`and`-ed; the values of one filter are `or`-ed). */
export function whereClause(tx: OrgTx, scope: QueryScope, f: WorkItemFilters): SqlFragment {
  let cond = scopeCondition(tx, scope)
  const and = (piece: SqlFragment) => {
    cond = tx.fragment`${cond} and ${piece}`
  }
  // SRC-8: a link to a file that is not shared with the item's project is no link to a knowledge file there
  const ofItsProject = ofProject(tx, scope.projectId ?? tx.fragment`w.project_id`)
  if (f.status) and(tx.fragment`w.status = any(${enumArray(f.status, WORK_ITEM_STATUSES)}::text[])`)
  if (f.statusId) and(tx.fragment`w.status_id = any(${uuidArray(f.statusId)}::uuid[])`)
  if (f.priority) and(tx.fragment`w.priority = any(${enumArray(f.priority, WORK_ITEM_PRIORITIES)}::text[])`)
  if (f.type) and(tx.fragment`w.type = any(${enumArray(f.type, WORK_ITEM_TYPES)}::text[])`)
  if (f.assignee) {
    const ids = f.assignee.filter((a) => a !== 'none').map((a) => (a === 'me' ? scope.viewer.userId : a))
    const none = f.assignee.includes('none')
    and(tx.fragment`(w.assignee_user_id = any(${uuidArray(ids)}::uuid[]) or (${none} and w.assignee_user_id is null))`)
  }
  if (f.label) {
    and(tx.fragment`exists (
      select 1 from work_item_label_links ll join work_item_labels l on l.id = ll.label_id and l.org_id = ll.org_id
      where ll.org_id = w.org_id and ll.item_id = w.id and lower(l.name) = any(${quotedTextArray(f.label.map((n) => n.toLowerCase()))}::text[]))`)
  }
  if (f.labeled !== undefined) and(tx.fragment`${f.labeled} = exists (select 1 from work_item_label_links ll where ll.org_id = w.org_id and ll.item_id = w.id)`)
  if (f.id) and(tx.fragment`w.id = any(${uuidArray(f.id.map((v) => v.toLowerCase()))}::uuid[])`)
  if (f.phase) {
    const ids = f.phase.filter((v) => v !== 'none')
    and(tx.fragment`(w.phase_id = any(${uuidArray(ids)}::uuid[]) or (${f.phase.includes('none')} and w.phase_id is null))`)
  }
  if (f.specId) {
    const ids = f.specId.filter((v) => v !== 'none')
    and(tx.fragment`(w.spec_id = any(${uuidArray(ids)}::uuid[]) or (${f.specId.includes('none')} and w.spec_id is null))`)
  }
  if (f.parent) {
    const ids = f.parent.filter((v) => isUuid(v)).map((v) => v.toLowerCase())
    const keys = f.parent.filter((v) => v !== 'none' && !isUuid(v)).map((v) => v.toUpperCase())
    and(tx.fragment`(w.parent_id = any(${uuidArray(ids)}::uuid[]) or (${f.parent.includes('none')} and w.parent_id is null)
      or w.parent_id in (select x.id from work_items x join spec_projects xp on xp.id = x.project_id and xp.org_id = x.org_id
                         where x.org_id = w.org_id and (xp.key || '-' || x.number::text) = any(${quotedTextArray(keys)}::text[])))`)
  }
  if (f.hasPullRequest !== undefined) {
    and(tx.fragment`${f.hasPullRequest} = exists (
      select 1 from work_item_links lk where lk.org_id = w.org_id and lk.item_id = w.id and lk.kind = 'pull_request' and lk.unlinked_at is null)`)
  }
  if (f.linked) {
    // WI-3: the Context's kinds, each counted while its target is there (as the Context lists it)
    const kinds = enumArray(f.linked, WORK_ITEM_CONTEXT_KINDS)
    and(tx.fragment`(exists (
        select 1 from work_item_context_links cl
        left join spec_documents cd on cd.id = cl.document_id and cd.org_id = cl.org_id
        left join specs cs on cs.id = cd.spec_id and cs.org_id = cd.org_id
        where cl.org_id = w.org_id and cl.item_id = w.id and cl.kind = any(${kinds}::text[])
          and (cl.document_id is null or (cd.deleted_at is null and cs.deleted_at is null)))
      or (${f.linked.includes('knowledge_file')} and exists (
        select 1 from knowledge_links kl join knowledge_files f on f.id = kl.file_id and f.org_id = kl.org_id
        where kl.org_id = w.org_id and kl.target_type = 'work_item' and kl.target_id = w.id and f.status <> 'deleted' and ${ofItsProject})))`)
  }
  if (f.linkedTo) {
    // WI-3: a document, feedback item, theme or knowledge file by id, or a spec's id for any of its documents
    const ids = uuidArray(f.linkedTo.map((v) => v.toLowerCase()))
    and(tx.fragment`(exists (
        select 1 from work_item_context_links cl
        left join spec_documents cd on cd.id = cl.document_id and cd.org_id = cl.org_id
        left join specs cs on cs.id = cd.spec_id and cs.org_id = cd.org_id
        where cl.org_id = w.org_id and cl.item_id = w.id
          and (cl.target_id = any(${ids}::uuid[]) or cd.spec_id = any(${ids}::uuid[]))
          and (cl.document_id is null or (cd.deleted_at is null and cs.deleted_at is null)))
      or exists (
        select 1 from knowledge_links kl join knowledge_files f on f.id = kl.file_id and f.org_id = kl.org_id
        where kl.org_id = w.org_id and kl.target_type = 'work_item' and kl.target_id = w.id and kl.file_id = any(${ids}::uuid[]) and f.status <> 'deleted' and ${ofItsProject}))`)
  }
  if (f.blocked !== undefined) {
    // a finished item waits for nothing any more, whatever became of the items it named
    and(tx.fragment`${f.blocked} = (w.status = 'blocked' or (w.status not in ('done', 'canceled') and (exists (
      select 1 from work_item_dependencies d join work_items o on o.id = d.waits_for_id and o.org_id = d.org_id
      where d.org_id = w.org_id and d.item_id = w.id and o.status not in ('done', 'canceled'))
      or ${waitsForRequest(tx, tx.fragment`w.id`)})))`)
  }
  if (f.reworded !== undefined)
    and(tx.fragment`${f.reworded} = (w.status <> 'canceled' and exists (
      select 1 from work_item_requirement_words k where k.org_id = w.org_id and k.work_item_id = w.id and k.is_begun and k.changed_at is not null))`)
  if (f.fromPast === 'without' || f.fromPast === 'only') and(tx.fragment`w.from_past = ${f.fromPast === 'only'}`)
  if (f.due) {
    if (f.due === 'overdue') and(tx.fragment`(w.due_date < ${scope.today}::date and w.status not in ('done', 'canceled'))`)
    else if (f.due === 'this_week') {
      const week = weekOf(scope.today)
      and(tx.fragment`w.due_date between ${week.from}::date and ${week.to}::date`)
    } else if (f.due.startsWith('before:')) and(tx.fragment`w.due_date < ${f.due.slice(7)}::date`)
    else and(tx.fragment`w.due_date > ${f.due.slice(6)}::date`)
  }
  if (f.dated !== undefined) and(tx.fragment`${f.dated} = (w.start_date is not null or w.due_date is not null)`)
  if (f.dates) {
    const [from, to] = f.dates.split('..') as [string, string]
    and(tx.fragment`(coalesce(w.start_date, w.due_date) <= ${to}::date and coalesce(w.due_date, w.start_date) >= ${from}::date)`)
  }
  if (f.q) {
    const key = /^([A-Z][A-Z0-9]{1,5})-([1-9][0-9]{0,8})$/i.exec(f.q)
    const number = key ? Number(key[2]) : /^[1-9][0-9]{0,8}$/.test(f.q) ? Number(f.q) : null
    const prefix = key ? (key[1] as string).toUpperCase() : null
    and(tx.fragment`(w.title ilike all(${likeWords(f.q)}::text[]) or (w.number = ${number}::int and (${prefix}::text is null or p.key = ${prefix}::text)))`)
  }
  if (f.updatedSince) and(tx.fragment`w.updated_at >= ${f.updatedSince}::timestamptz`)
  return cond
}

// ---- sorting and the cursor ----

interface SortPart {
  /** The value compared and ordered. */
  expr: () => SqlFragment
  /** The value as text, for the cursor (null stays null). */
  text: () => SqlFragment
  /** A cursor value bound back with its type. */
  bind: (v: string) => SqlFragment
  nullable: boolean
  desc: boolean
  /** The same for every row of the query (the project's key in one project): kept in the cursor, left out of the order. */
  constant?: boolean
}

function partsOf(tx: OrgTx, key: WorkItemSortKey, desc: boolean, oneProject: boolean): SortPart[] {
  const int = (v: string) => tx.fragment`${v}::int`
  const text = (v: string) => tx.fragment`${v}::text`
  const date = (v: string) => tx.fragment`${v}::date`
  switch (key) {
    case 'key':
      return [
        { expr: () => tx.fragment`(p.key collate "C")`, text: () => tx.fragment`p.key`, bind: text, nullable: false, desc, constant: oneProject },
        { expr: () => tx.fragment`w.number`, text: () => tx.fragment`w.number::text`, bind: int, nullable: false, desc },
      ]
    case 'title':
      return [{ expr: () => tx.fragment`(lower(w.title) collate "C")`, text: () => tx.fragment`lower(w.title)`, bind: text, nullable: false, desc }]
    case 'status': {
      // WI-4: by category, then the status's place in its project's list (a project without its own statuses: 0)
      const rank = () =>
        tx.fragment`(array_position(${`{${WORK_ITEM_STATUSES.join(',')}}`}::text[], w.status) * 100 + coalesce((select st.position from spec_work_item_statuses st where st.id = w.status_id and st.org_id = w.org_id), 0))`
      return [{ expr: rank, text: () => tx.fragment`${rank()}::text`, bind: int, nullable: false, desc }]
    }
    case 'priority':
      return [{ expr: () => tx.fragment`array_position(${`{${WORK_ITEM_PRIORITIES.join(',')}}`}::text[], w.priority)`, text: () => tx.fragment`array_position(${`{${WORK_ITEM_PRIORITIES.join(',')}}`}::text[], w.priority)::text`, bind: int, nullable: false, desc }]
    case 'assignee':
      return [{ expr: () => tx.fragment`(lower(ua.display_name) collate "C")`, text: () => tx.fragment`lower(ua.display_name)`, bind: text, nullable: true, desc }]
    case 'due_date':
      return [{ expr: () => tx.fragment`w.due_date`, text: () => tx.fragment`w.due_date::text`, bind: date, nullable: true, desc }]
    case 'start_date':
      return [{ expr: () => tx.fragment`w.start_date`, text: () => tx.fragment`w.start_date::text`, bind: date, nullable: true, desc }]
    case 'updated_at':
      return [
        {
          expr: () => tx.fragment`w.updated_at`,
          text: () => tx.fragment`(extract(epoch from w.updated_at) * 1000000)::bigint::text`,
          bind: (v) => tx.fragment`(to_timestamp(0) + ${v}::bigint * interval '1 microsecond')`,
          nullable: false,
          desc,
        },
      ]
    case 'order':
      return [{ expr: () => tx.fragment`(w.order_key collate "C")`, text: () => tx.fragment`w.order_key`, bind: text, nullable: true, desc }]
  }
}

/**
 * The sort of a query as parts: its keys, then the item's key when the sort does not end with it (`cursorShape`). In
 * one project (`oneProject`) the project's key is the same for every row, so the order is the number's alone and the
 * indexes on (project, field, number) give it without sorting.
 */
export function sortParts(tx: OrgTx, sort: readonly string[] | undefined, oneProject = false): SortPart[] {
  const terms = sortTerms(sort && sort.length > 0 ? sort : ['key'])
  const parts = terms.flatMap((t) => partsOf(tx, t.key, t.desc, oneProject))
  if (!terms.some((t) => t.key === 'key')) parts.push(...partsOf(tx, 'key', false, oneProject))
  return parts
}

function join(tx: OrgTx, pieces: readonly SqlFragment[]): SqlFragment {
  let out = pieces[0] as SqlFragment
  for (const p of pieces.slice(1)) out = tx.fragment`${out}, ${p}`
  return out
}

function orderBy(tx: OrgTx, parts: readonly SortPart[]): SqlFragment {
  return join(
    tx,
    parts.filter((p) => !p.constant).map((p) => (p.desc ? tx.fragment`${p.expr()} desc nulls last` : tx.fragment`${p.expr()} asc nulls last`)),
  )
}

/** Rows after the cursor's place: the parts compared in turn, nulls after every value. */
function afterCursor(tx: OrgTx, parts: readonly SortPart[], values: ReadonlyArray<string | null>, i = 0): SqlFragment {
  if (i >= parts.length) return tx.fragment`false`
  const part = parts[i] as SortPart
  const v = values[i] ?? null
  const rest = afterCursor(tx, parts, values, i + 1)
  if (part.constant) return rest
  if (v === null) return tx.fragment`(${part.expr()} is null and ${rest})`
  const beyond = part.desc ? tx.fragment`${part.expr()} < ${part.bind(v)}` : tx.fragment`${part.expr()} > ${part.bind(v)}`
  const same = tx.fragment`${part.expr()} = ${part.bind(v)}`
  return part.nullable ? tx.fragment`(${part.expr()} is null or ${beyond} or (${same} and ${rest}))` : tx.fragment`(${beyond} or (${same} and ${rest}))`
}

/** The statement of one page: each item's id and sort values, in order, one more than the page holds. */
export function pageStatement(tx: OrgTx, scope: QueryScope, q: WorkItemQuery): SqlFragment {
  const parts = sortParts(tx, q.sort, scope.projectId !== null)
  const cursor = q.cursor ? decodeWorkItemCursor(q.cursor) : null
  const after = cursor ? afterCursor(tx, parts, cursor.values) : tx.fragment`true`
  const texts = join(tx, parts.map((p) => p.text()))
  return tx.fragment`
    select w.id, json_build_array(${texts})::text as cur
    from ${fromClause(tx, scope)}
    where ${whereClause(tx, scope, q)} and ${after}
    order by ${orderBy(tx, parts)}
    limit ${q.limit + 1}`
}

/** The ids of one page, in order, and the cursor of the next (null on the last page). */
export async function queryPageIds(tx: OrgTx, scope: QueryScope, q: WorkItemQuery): Promise<{ ids: string[]; nextCursor: string | null }> {
  const rows = await tx.named('specs.work_items.query')<{ id: string; cur: string }>`${pageStatement(tx, scope, q)}`
  const more = rows.length > q.limit
  const page = rows.slice(0, q.limit)
  const last = page[page.length - 1]
  if (!more || !last) return { ids: page.map((r) => r.id), nextCursor: null }
  const values = JSON.parse(last.cur) as Array<string | number | null>
  const shape = cursorShape(q.sort)
  if (values.length !== shape.length) throw new Error('work_items: the cursor shape and the sort disagree')
  return { ids: page.map((r) => r.id), nextCursor: encodeWorkItemCursor({ sort: (q.sort ?? []).join(','), values: values.map((v) => (v === null ? null : String(v))) }) }
}

/** The columns asked for, and those every item carries. */
export function projectItem(item: WorkItem & Partial<Pick<WorkItemListItem, 'pullRequests' | 'waitsFor' | 'agentRun'>>, fields: readonly string[] | undefined): WorkItemListItem {
  if (!fields) {
    const { pullRequests: _p, waitsFor: _w, agentRun: _r, ...rest } = item
    return rest
  }
  const out: Record<string, unknown> = {}
  for (const k of WORK_ITEM_ALWAYS_FIELDS) out[k] = item[k]
  for (const k of fields) if ((item as Record<string, unknown>)[k] !== undefined) out[k] = (item as Record<string, unknown>)[k]
  // WI-4: the status's column carries the item's own status with its category (a project without its own statuses
  // answers as before: an item there has none)
  if (fields.includes('status') && item.statusId) {
    out.statusId = item.statusId
    out.statusName = item.statusName ?? null
  }
  // JSY-2: which of the columns a Jira ticket sets, so that a table or a board offers no change of them
  if (item.ticket) out.ticket = item.ticket
  // PAS-2: whatever is asked for, one from the past never looks like work that was planned and done here
  if (item.fromPast) out.fromPast = true
  return out as WorkItemListItem
}

/** One page of a query, each item with the columns asked for (`fields`) or all of them. */
export async function queryItems(tx: OrgTx, scope: QueryScope, query: WorkItemQuery): Promise<{ items: WorkItemListItem[]; nextCursor: string | null }> {
  const q = await resolvePhaseFilter(tx, scope, query)
  const { ids, nextCursor } = await queryPageIds(tx, scope, q)
  if (ids.length === 0) return { items: [], nextCursor }
  const rows = await readItemsByIds(tx, ids)
  const byId = new Map(rows.map((r) => [r.id, r]))
  const prs = q.fields?.includes('pullRequests') ? await pullRequestsOf(tx, ids) : null
  const waits = q.fields?.includes('waitsFor') ? await waitsForOf(tx, ids) : null
  // SGN-5: the open requests to other projects it waits for come with the items it waits for
  const requests = waits ? await countOpenRequests(tx, ids) : null
  const runs = q.fields?.includes('agentRun') ? await agentRunsOf(tx, ids) : null
  const items: WorkItemListItem[] = []
  for (const id of ids) {
    const row = byId.get(id)
    // an item deleted between the two reads is left out of the page
    if (!row) continue
    const run = runs?.get(id)
    const item = { ...itemJson(row), ...(prs ? { pullRequests: prs.get(id) ?? [] } : {}), ...(waits ? { waitsFor: waits.get(id) ?? [] } : {}), ...(run ? { agentRun: run } : {}) }
    const open = requests?.get(id)
    items.push(open ? { ...projectItem(item, q.fields), openRequests: open } : projectItem(item, q.fields))
  }
  return { items, nextCursor }
}

async function pullRequestsOf(tx: OrgTx, ids: readonly string[]): Promise<Map<string, NonNullable<WorkItemListItem['pullRequests']>>> {
  const rows = await tx.named('specs.work_items.query_prs')<LinkRow>`
    select id, item_id as "itemId", kind, ref, origin, created_by as "createdBy", created_at as "createdAt"
    from work_item_links where org_id = ${tx.orgId} and item_id = any(${uuidArray(ids)}::uuid[]) and kind = 'pull_request' and unlinked_at is null
    order by created_at, id`
  const out = new Map<string, NonNullable<WorkItemListItem['pullRequests']>>()
  for (const r of rows) {
    const link = linkJson(r)
    if (link.kind !== 'pull_request') continue
    const list = out.get(r.itemId) ?? []
    if (list.length < 50) list.push(link.ref)
    out.set(r.itemId, list)
  }
  return out
}

/** The runs that are not over, by the items they work on: a run does the item it was asked for, and the others of its requirement. */
async function agentRunsOf(tx: OrgTx, ids: readonly string[]): Promise<Map<string, NonNullable<WorkItemListItem['agentRun']>>> {
  type Run = NonNullable<WorkItemListItem['agentRun']>
  const active = `{${ACTIVE_ITEM_RUN_STATUSES.join(',')}}`
  const rows = await tx.named('specs.work_items.query_runs')<{ itemId: string; status: Run['status'] }>`
    select r.work_item_id as "itemId", r.status, r.created_at as at
    from work_item_runs r where r.org_id = ${tx.orgId} and r.work_item_id = any(${uuidArray(ids)}::uuid[]) and r.status = any(${active}::text[])
    union all
    select i.item_id, r.status, r.created_at
    from work_item_run_items i join work_item_runs r on r.org_id = i.org_id and r.id = i.run_id
    where i.org_id = ${tx.orgId} and i.item_id = any(${uuidArray(ids)}::uuid[]) and r.status = any(${active}::text[])
    order by at`
  return new Map(rows.map((r) => [r.itemId, { status: r.status }]))
}

async function waitsForOf(tx: OrgTx, ids: readonly string[]): Promise<Map<string, NonNullable<WorkItemListItem['waitsFor']>>> {
  const rows = await tx.named('specs.work_items.query_waits')<{ itemId: string; projectKey: string; number: number; status: WorkItemStatus; statusName: string | null; dueDate: string | null }>`
    select d.item_id as "itemId", p.key as "projectKey", o.number, o.status, st.name as "statusName", o.due_date::text as "dueDate"
    from work_item_dependencies d join work_items o on o.id = d.waits_for_id and o.org_id = d.org_id
    join spec_projects p on p.id = o.project_id and p.org_id = o.org_id
    left join spec_work_item_statuses st on st.id = o.status_id and st.org_id = o.org_id
    where d.org_id = ${tx.orgId} and d.item_id = any(${uuidArray(ids)}::uuid[])
    order by o.number`
  const out = new Map<string, NonNullable<WorkItemListItem['waitsFor']>>()
  for (const r of rows) {
    const list = out.get(r.itemId) ?? []
    if (list.length < 50) list.push({ key: `${r.projectKey}-${r.number}`, status: r.status, ...(r.statusName ? { statusName: r.statusName } : {}), dueDate: r.dueDate })
    out.set(r.itemId, list)
  }
  return out
}

// ---- groups ----

/** WI-6: how many items the filters keep (an export over its limit is refused before anything is read). */
export async function countItems(tx: OrgTx, scope: QueryScope, filters: WorkItemFilters): Promise<number> {
  const f = await resolvePhaseFilter(tx, scope, filters)
  const [{ total }] = (await tx.named('specs.work_items.count')<{ total: number }>`select count(*)::int as total from ${fromClause(tx, scope)} where ${whereClause(tx, scope, f)}`) as [{ total: number }]
  return total
}

const MAX_GROUPS = 1000

/** The count of items per value of `groupBy` among those the filters keep, and their total. */
export async function queryGroups(tx: OrgTx, scope: QueryScope, filters: WorkItemFilters, groupBy: WorkItemGroupField): Promise<WorkItemGroups> {
  const f = await resolvePhaseFilter(tx, scope, filters)
  const where = whereClause(tx, scope, f)
  const from = fromClause(tx, scope)
  const [{ total }] = (await tx.named('specs.work_items.groups_total')<{ total: number }>`select count(*)::int as total from ${from} where ${where}`) as [{ total: number }]
  const fixed = (values: readonly string[], rows: Array<{ value: string | null; count: number }>): WorkItemGroup[] => {
    const counts = new Map(rows.map((r) => [r.value, r.count]))
    return values.map((v) => ({ value: v, name: null, count: counts.get(v) ?? 0 }))
  }
  switch (groupBy) {
    case 'status': {
      // WI-4: a project with its own statuses has a group for each, in its order (an item without one counts in its
      // category's first; the trigger and the list's changes leave none)
      const own = scope.projectId ? await customStatuses(tx, scope.projectId) : []
      if (own.length > 0) {
        const rows = await tx.named('specs.work_items.groups_own')<{ statusId: string | null; status: WorkItemStatus; count: number }>`
          select w.status_id as "statusId", w.status, count(*)::int as count from ${from} where ${where} group by w.status_id, w.status`
        const counts = new Map<string, number>()
        for (const r of rows) {
          const id = r.statusId && own.some((s) => s.id === r.statusId) ? r.statusId : own.find((s) => s.category === r.status)?.id
          if (id) counts.set(id, (counts.get(id) ?? 0) + r.count)
        }
        return { groupBy, total, groups: own.map((s) => ({ value: s.id, name: s.name, count: counts.get(s.id) ?? 0 })), truncated: false }
      }
      const rows = await tx.named('specs.work_items.groups')<{ value: string; count: number }>`select w.status as value, count(*)::int as count from ${from} where ${where} group by w.status`
      return { groupBy, total, groups: fixed(WORK_ITEM_STATUSES, rows), truncated: false }
    }
    case 'priority': {
      const rows = await tx.named('specs.work_items.groups')<{ value: string; count: number }>`select w.priority as value, count(*)::int as count from ${from} where ${where} group by w.priority`
      return { groupBy, total, groups: fixed(WORK_ITEM_PRIORITIES, rows), truncated: false }
    }
    case 'type': {
      const rows = await tx.named('specs.work_items.groups')<{ value: string; count: number }>`select w.type as value, count(*)::int as count from ${from} where ${where} group by w.type`
      return { groupBy, total, groups: fixed(WORK_ITEM_TYPES, rows), truncated: false }
    }
    case 'assignee': {
      const rows = await tx.named('specs.work_items.groups')<{ value: string | null; name: string | null; count: number }>`
        select w.assignee_user_id::text as value, min(ua.display_name) as name, count(*)::int as count
        from ${from} where ${where} group by w.assignee_user_id order by count(*) desc, w.assignee_user_id limit ${MAX_GROUPS + 1}`
      return named(groupBy, total, rows)
    }
    case 'phase': {
      const rows = await tx.named('specs.work_items.groups')<{ value: string | null; name: string | null; count: number; position: number | null }>`
        select w.phase_id::text as value, min(ph.name) as name, count(*)::int as count, min(ph.position) as position
        from ${from} left join spec_project_phases ph on ph.id = w.phase_id and ph.org_id = w.org_id
        where ${where} group by w.phase_id order by count(*) desc, w.phase_id limit ${MAX_GROUPS + 1}`
      return named(groupBy, total, rows, (a, b) => (a.position ?? 0) - (b.position ?? 0))
    }
    case 'spec': {
      const rows = await tx.named('specs.work_items.groups')<{ value: string | null; name: string | null; count: number }>`
        select w.spec_id::text as value, min(sp.title) as name, count(*)::int as count
        from ${from} left join specs sp on sp.id = w.spec_id and sp.org_id = w.org_id
        where ${where} group by w.spec_id order by count(*) desc, w.spec_id limit ${MAX_GROUPS + 1}`
      return named(groupBy, total, rows)
    }
    case 'label': {
      const rows = await tx.named('specs.work_items.groups')<{ value: string | null; name: string | null; count: number }>`
        select l.name as value, l.name as name, count(distinct w.id)::int as count
        from ${from} left join work_item_label_links ll on ll.org_id = w.org_id and ll.item_id = w.id
        left join work_item_labels l on l.id = ll.label_id and l.org_id = ll.org_id
        where ${where} group by l.name order by count(distinct w.id) desc, l.name limit ${MAX_GROUPS + 1}`
      return named(groupBy, total, rows)
    }
  }
}

/** Groups of people, phases or labels: the largest 1,000, by name (or position), the "none" group last. */
function named<T extends { value: string | null; name: string | null; count: number }>(groupBy: WorkItemGroupField, total: number, rows: T[], order?: (a: T, b: T) => number): WorkItemGroups {
  const truncated = rows.length > MAX_GROUPS
  const kept = rows.slice(0, MAX_GROUPS)
  const byName = (a: T, b: T) => (a.name ?? '').toLowerCase().localeCompare((b.name ?? '').toLowerCase()) || (a.value ?? '').localeCompare(b.value ?? '')
  kept.sort((a, b) => (a.value === null ? 1 : b.value === null ? -1 : (order?.(a, b) || byName(a, b))))
  return { groupBy, total, groups: kept.map((r) => ({ value: r.value, name: r.name ? r.name.slice(0, 200) : null, count: r.count })), truncated }
}
