/**
 * The two lists the Specs MCP tools read that the SPC routes do not answer in one query (HND-01 step 4), both in a
 * `withOrg` transaction of one organisation as the person, and both limited to projects the person can view
 * (`viewableProjectCondition`, the same rule as SPC-01's project list):
 *
 * - `list_work_items` across the person's projects (or one), newest change first, with several statuses, an assignee
 *   rule and a spec, in keyset pages whose cursor works across organisations (`updated_at`, then id);
 * - `list_spec_documents`: a project's live specs with their live documents, and whether each is approved (SPC-07's
 *   lock).
 *
 * WI-2 adds each listed item's phase and the keys of the items it waits for (the planning skills' graph).
 *
 * KB-4 adds `list_done_work_items`' page: a project's items that are Done and moved there in a range of dates, oldest
 * first, with their linked pull requests (`doneItemsOf`, `pullRequestsOf`).
 */
import type { OrgTx, SpecDocumentKindName, SpecRow } from '@nexgile/db'
import type { WorkItemPriority, WorkItemStatus, WorkItemType } from '@nexgile/platform-client'
import type { Who } from '../authz/own-roles.ts'
import { decodeCursor, encodeCursor } from '../modules/orgs/store.ts'
import { viewableProjectCondition } from '../specs/authz.ts'
import { inTreeOrder, type TreeFeatureRow } from '../specs/feature-tree.ts'
import { ofToday } from '../specs/past-work/today.ts'

export interface McpItemRow {
  id: string
  number: number
  projectKey: string
  title: string
  status: WorkItemStatus
  /** WI-4: the item's own status name (null: its category's). */
  statusName: string | null
  priority: WorkItemPriority
  type: WorkItemType
  assigneeId: string | null
  assigneeName: string | null
  specId: string | null
  specSlug: string | null
  specTitle: string | null
  updatedAt: Date
  /** `updated_at` in microseconds since the epoch (the cursor's position). */
  us: string
  /** WI-2: the item's phase (null: none). */
  phaseId: string | null
  phaseName: string | null
  /** WI-2: the keys of the items it still waits for, by number. */
  waitsFor: string[]
  /** The keys of those it waited for that are Done or Canceled. */
  doneBefore: string[]
  /** #1118: the roadmap's dates of the item, as `YYYY-MM-DD` (null: not set). */
  startDate: string | null
  dueDate: string | null
  /** PAS-2: finished before the project was planned here, and read from the history of the code. */
  fromPast: boolean
}

export interface McpItemFilter {
  /** The project, or every project the person can view. */
  projectId?: string
  statuses: readonly WorkItemStatus[]
  /** A person's id, `none` for unassigned items, or undefined for anyone. */
  assignee?: string
  /** A spec's slug or id. */
  spec?: string
  /** WI-1: a document's id: only the items whose Context links it. */
  document?: string
  limit: number
  cursor?: string
}

const textArray = (values: readonly string[]) => `{${values.join(',')}}`

/** One organisation's page of `list_work_items` (`limit + 1` rows tell whether more follow). */
export async function listItemsForPerson(tx: OrgTx, userId: string, who: Who, f: McpItemFilter): Promise<McpItemRow[]> {
  const after = decodeCursor(f.cursor)
  const assignee = f.assignee && f.assignee !== 'none' ? f.assignee : null
  const before = (state: 'waits' | 'finished') => tx.fragment`array(
             select p.key || '-' || wd.number from work_item_dependencies d join work_items wd on wd.id = d.waits_for_id and wd.org_id = d.org_id
             where d.org_id = w.org_id and d.item_id = w.id and (wd.status in ('done', 'canceled')) = ${state === 'finished'} order by wd.number)`
  return tx.named('mcp.work_items.list')<McpItemRow>`
    select w.id, w.number, p.key as "projectKey", w.title, w.status, st.name as "statusName", w.priority, w.type,
           w.assignee_user_id as "assigneeId", ua.display_name as "assigneeName",
           w.spec_id as "specId", s.slug as "specSlug", s.title as "specTitle", w.updated_at as "updatedAt",
           (extract(epoch from w.updated_at) * 1000000)::bigint::text as us,
           ph.id as "phaseId", ph.name as "phaseName", w.start_date::text as "startDate", w.due_date::text as "dueDate", w.from_past as "fromPast",
           ${before('waits')} as "waitsFor", ${before('finished')} as "doneBefore"
    from work_items w
    join spec_projects p on p.id = w.project_id and p.org_id = w.org_id
    left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${userId}
    left join users ua on ua.id = w.assignee_user_id
    left join specs s on s.id = w.spec_id and s.org_id = w.org_id
    left join spec_work_item_statuses st on st.id = w.status_id and st.org_id = w.org_id
    left join spec_project_phases ph on ph.id = w.phase_id and ph.org_id = w.org_id
    where w.org_id = ${tx.orgId} and p.archived_at is null and ${viewableProjectCondition(tx, who)}
      and s.deleted_at is null
      and (${f.projectId ?? null}::uuid is null or w.project_id = ${f.projectId ?? null}::uuid)
      and w.status = any(${textArray(f.statuses)}::text[])
      and (${assignee}::uuid is null or w.assignee_user_id = ${assignee}::uuid)
      and (${f.assignee === 'none'} = false or w.assignee_user_id is null)
      and (${f.spec ?? null}::text is null or s.slug = ${f.spec ?? null} or s.id::text = ${f.spec ?? null})
      and (${f.document ?? null}::uuid is null or exists (
        select 1 from work_item_context_links cl
        where cl.org_id = w.org_id and cl.item_id = w.id and cl.kind = 'document' and cl.document_id = ${f.document ?? null}::uuid))
      and (${after?.us ?? null}::bigint is null
           or (w.updated_at, w.id) < (to_timestamp(0) + ${after?.us ?? null}::bigint * interval '1 microsecond', ${after?.id ?? null}::uuid))
    order by w.updated_at desc, w.id desc
    limit ${f.limit + 1}`
}

/** Newest first across organisations: `us` descending, then id descending (the order of each page's query). */
export function newestFirst(a: Pick<McpItemRow, 'us' | 'id'>, b: Pick<McpItemRow, 'us' | 'id'>): number {
  const d = BigInt(b.us) - BigInt(a.us)
  if (d !== 0n) return d > 0n ? 1 : -1
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0
}

/** The first `limit` of the organisations' pages merged, and the cursor of the next page (null when none follows). */
export function mergePages<T extends Pick<McpItemRow, 'us' | 'id'>>(pages: ReadonlyArray<readonly T[]>, limit: number): { items: T[]; nextCursor: string | null } {
  const all = pages.flat().sort(newestFirst)
  const items = all.slice(0, limit)
  const last = items[items.length - 1]
  return { items, nextCursor: all.length > limit && last ? encodeCursor(last.us, last.id) : null }
}

export interface McpSpecDocuments {
  spec: { id: string; slug: string; title: string; type: SpecRow['type'] }
  /** `name`: an API contract's file name (DSI-1); null for the spec's other documents. */
  documents: Array<{ id: string; kind: SpecDocumentKindName; name: string | null; revision: number; approved: boolean; updatedAt: Date }>
}

/** Which specs and documents `list_spec_documents` names. */
export interface McpDocumentFilter {
  specId?: string | null
  kind?: string | undefined
  /** Lower case; each is in the title or the name. */
  words?: readonly string[]
  /** BIG-1: only the features below this one, by its id. */
  underId?: string | null
}

const literal = (texts: readonly string[]) => `{${texts.map((t) => `"${t.replace(/["\\]/g, '\\$&')}"`).join(',')}}`

/** The live specs a filter names, without their documents: with `kind`, those that have one. */
const specsNamed = (tx: OrgTx, projectId: string, f: McpDocumentFilter) => tx.fragment`
  s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.deleted_at is null and (${f.specId ?? null}::uuid is null or s.id = ${f.specId ?? null}::uuid)
  and not exists (select 1 from unnest(${literal(f.words ?? [])}::text[]) w where position(w in lower(s.title || ' ' || s.slug)) = 0)
  and (${f.kind ?? null}::text is null or exists (
    select 1 from spec_documents k where k.org_id = s.org_id and k.spec_id = s.id and k.deleted_at is null and k.kind = ${f.kind ?? null}::text))`

/** How many live specs a filter names. */
export async function countSpecsNamed(tx: OrgTx, projectId: string, f: McpDocumentFilter): Promise<number> {
  const rows = await tx.named('mcp.spec_documents.count')<{ n: number }>`select count(*)::int as n from specs s where ${specsNamed(tx, projectId, f)}`
  return rows[0]!.n
}

/** A page of a project's live specs (most recently changed first) with their live documents in workflow order. */
export async function specDocumentsOf(tx: OrgTx, projectId: string, f: McpDocumentFilter, page: { offset: number; limit: number }): Promise<McpSpecDocuments[]> {
  const rows = await tx.named('mcp.spec_documents')<{
    specId: string
    slug: string
    title: string
    type: SpecRow['type']
    id: string | null
    kind: SpecDocumentKindName | null
    name: string | null
    revision: number | null
    lock: string | null
    updatedAt: Date | null
  }>`
    select s.id as "specId", s.slug, s.title, s.type, d.id, d.kind, case when d.kind = 'contract' then d.name end as name, d.revision::float8 as revision, d.lock, d.updated_at as "updatedAt"
    from (select s.id, s.slug, s.title, s.type, s.updated_at from specs s
          where ${specsNamed(tx, projectId, f)}
          order by s.updated_at desc, s.id desc offset ${page.offset} limit ${page.limit}) s
    left join spec_documents d on d.spec_id = s.id and d.org_id = ${tx.orgId} and d.deleted_at is null and (${f.kind ?? null}::text is null or d.kind = ${f.kind ?? null}::text)
    order by s.updated_at desc, s.id desc, array_position(array['requirements', 'bugfix', 'design', 'tasks', 'contract']::text[], d.kind), lower(d.name), d.id`
  const out: McpSpecDocuments[] = []
  for (const r of rows) {
    let entry = out[out.length - 1]
    if (!entry || entry.spec.id !== r.specId) {
      entry = { spec: { id: r.specId, slug: r.slug, title: r.title, type: r.type }, documents: [] }
      out.push(entry)
    }
    if (r.id && r.kind && r.revision !== null && r.updatedAt) entry.documents.push({ id: r.id, kind: r.kind, name: r.name, revision: r.revision, approved: r.lock === 'approved', updatedAt: r.updatedAt })
  }
  return out
}

/** The project's own documents, as `list_spec_documents` names them after the specs. */
export const PROJECT_DOCUMENT_KINDS = ['product', 'steering', 'system_design', 'feature'] as const

export interface McpProjectDocument {
  id: string
  kind: (typeof PROJECT_DOCUMENT_KINDS)[number]
  name: string
  title: string
  /** The feature it sits under, as the tree shows it. */
  parentId: string | null
  revision: number
  approved: boolean
  updatedAt: Date
}

/** All of them that a filter names (a project has 1,000 documents at most), by kind and title; the features in the order of their tree, without retired ones. */
export async function projectDocumentsOf(tx: OrgTx, projectId: string, f: McpDocumentFilter): Promise<McpProjectDocument[]> {
  const rows = await tx.named('mcp.project_documents')<TreeFeatureRow & { kind: McpProjectDocument['kind']; revision: number; lock: string }>`
    select id, kind, name, title, parent_id as "parentId", position, revision::float8 as revision, lock, updated_at as "updatedAt" from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and deleted_at is null and retired_at is null
      and kind = any(${literal(PROJECT_DOCUMENT_KINDS)}::text[]) and (${f.kind ?? null}::text is null or kind = ${f.kind ?? null}::text)
    order by array_position(${literal(PROJECT_DOCUMENT_KINDS)}::text[], kind), lower(title), id`
  const words = f.words ?? []
  const arranged = inTreeOrder(rows)
  // the tree is depth first: a feature stands after the one it is under
  const below = new Set<string>()
  if (f.underId) for (const r of arranged) if (r.treeParentId !== null && (r.treeParentId === f.underId || below.has(r.treeParentId))) below.add(r.id)
  return arranged
    .filter((r) => !f.underId || below.has(r.id))
    .filter((r) => words.every((w) => `${r.title} ${r.name}`.toLowerCase().includes(w)))
    .map((r) => ({ id: r.id, kind: r.kind, name: r.name, title: r.title, parentId: r.treeParentId, revision: r.revision, approved: r.lock === 'approved', updatedAt: r.updatedAt }))
}

export interface McpDoneItemRow {
  id: string
  number: number
  projectKey: string
  title: string
  type: WorkItemType
  /** WI-4: the item's own status name (null: Done's). */
  statusName: string | null
  assigneeId: string | null
  assigneeName: string | null
  specSlug: string | null
  specTitle: string | null
  /** When it last moved to Done (see `doneItemsOf`). */
  doneAt: Date
  /** `doneAt` in microseconds since the epoch (the cursor's position). */
  us: string
}

export interface McpDoneItemFilter {
  projectId: string
  /** The range, `[from, to)`. */
  from: Date
  to: Date
  /** A spec's slug or id. */
  spec?: string
  limit: number
  cursor?: string
}

/**
 * KB-4: a page of the project's items that are Done now and moved to Done in `[from, to)`, by that moment and then id
 * (`limit + 1` rows tell whether more follow). The moment is the item's last `status` history event to `done` (or its
 * `created` event, for an item made Done); an item with neither (written before its history was kept) counts its last
 * change. An item reopened since is not Done, so it is not listed; an item of a deleted spec is not either, as
 * `list_work_items` has it. Every change of an item moves `updated_at`, which is never before the moment: the filter
 * on it keeps the history's look-ups to the items changed since `from`.
 * PAS-2: work from before the project was planned here is left out: the day it was taken over is not the day it was done.
 */
export async function doneItemsOf(tx: OrgTx, f: McpDoneItemFilter): Promise<McpDoneItemRow[]> {
  const after = decodeCursor(f.cursor)
  return tx.named('mcp.work_items.done')<McpDoneItemRow>`
    select d.*, (extract(epoch from d."doneAt") * 1000000)::bigint::text as us
    from (
      select w.id, w.number, p.key as "projectKey", w.title, w.type, st.name as "statusName",
             w.assignee_user_id as "assigneeId", ua.display_name as "assigneeName", s.slug as "specSlug", s.title as "specTitle",
             coalesce((select max(e.at) from work_item_events e
                       where e.org_id = w.org_id and e.item_id = w.id
                         and ((e.field = 'status' and e.new = '"done"'::jsonb) or (e.field = 'created' and e.new->>'status' = 'done'))),
                      w.updated_at) as "doneAt"
      from work_items w
      join spec_projects p on p.id = w.project_id and p.org_id = w.org_id
      left join users ua on ua.id = w.assignee_user_id
      left join specs s on s.id = w.spec_id and s.org_id = w.org_id
      left join spec_work_item_statuses st on st.id = w.status_id and st.org_id = w.org_id
      where w.org_id = ${tx.orgId} and w.project_id = ${f.projectId} and w.status = 'done' and ${ofToday(tx)} and w.updated_at >= ${f.from}
        and s.deleted_at is null
        and (${f.spec ?? null}::text is null or s.slug = ${f.spec ?? null} or s.id::text = ${f.spec ?? null})
    ) d
    where d."doneAt" >= ${f.from} and d."doneAt" < ${f.to}
      and (${after?.us ?? null}::bigint is null
           or (d."doneAt", d.id) > (to_timestamp(0) + ${after?.us ?? null}::bigint * interval '1 microsecond', ${after?.id ?? null}::uuid))
    order by d."doneAt", d.id
    limit ${f.limit + 1}`
}

/** A pull request linked to an item (SPC-10's link, as SPC-12 last read it). */
export interface McpPullRequestRow {
  itemId: string
  ref: { repo?: unknown; number?: unknown; url?: unknown; title?: unknown; state?: unknown; mergedAt?: unknown }
}

/** KB-4: the pull requests linked to `itemIds` now (without unlinked ones and those that took the change back), each item's oldest link first. */
export async function pullRequestsOf(tx: OrgTx, itemIds: readonly string[]): Promise<McpPullRequestRow[]> {
  if (itemIds.length === 0) return []
  return tx.named('mcp.work_items.done_pull_requests')<McpPullRequestRow>`
    select item_id as "itemId", ref from work_item_links
    where org_id = ${tx.orgId} and item_id = any(${textArray(itemIds)}::uuid[]) and kind = 'pull_request' and unlinked_at is null and ref ->> 'takesBack' is null
    order by item_id, created_at, id`
}
