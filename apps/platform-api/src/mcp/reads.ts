/**
 * The two lists the Specs MCP tools read that the SPC routes do not answer in one query (HND-01 step 4), both in a
 * `withOrg` transaction of one organisation as the person, and both limited to projects the person can view
 * (`viewableProjectCondition`, the same rule as SPC-01's project list):
 *
 * - `list_work_items` across the person's projects (or one), newest change first, with several statuses, an assignee
 *   rule and a spec, in keyset pages whose cursor works across organisations (`updated_at`, then id);
 * - `list_spec_documents`: a project's live specs with their live documents, and whether each is approved (SPC-07's
 *   lock).
 */
import type { OrgTx, SpecDocumentKindName, SpecRow } from '@nexgile/db'
import type { OrgRole, WorkItemPriority, WorkItemStatus, WorkItemType } from '@nexgile/platform-client'
import { decodeCursor, encodeCursor } from '../modules/orgs/store.ts'
import { viewableProjectCondition } from '../specs/authz.ts'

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
  specSlug: string | null
  specTitle: string | null
  updatedAt: Date
  /** `updated_at` in microseconds since the epoch (the cursor's position). */
  us: string
}

export interface McpItemFilter {
  /** The project, or every project the person can view. */
  projectId?: string
  statuses: readonly WorkItemStatus[]
  /** A person's id, `none` for unassigned items, or undefined for anyone. */
  assignee?: string
  /** A spec's slug or id. */
  spec?: string
  limit: number
  cursor?: string
}

const textArray = (values: readonly string[]) => `{${values.join(',')}}`

/** One organisation's page of `list_work_items` (`limit + 1` rows tell whether more follow). */
export async function listItemsForPerson(tx: OrgTx, userId: string, orgRole: OrgRole, f: McpItemFilter): Promise<McpItemRow[]> {
  const after = decodeCursor(f.cursor)
  const assignee = f.assignee && f.assignee !== 'none' ? f.assignee : null
  return tx.named('mcp.work_items.list')<McpItemRow>`
    select w.id, w.number, p.key as "projectKey", w.title, w.status, st.name as "statusName", w.priority, w.type,
           w.assignee_user_id as "assigneeId", ua.display_name as "assigneeName",
           s.slug as "specSlug", s.title as "specTitle", w.updated_at as "updatedAt",
           (extract(epoch from w.updated_at) * 1000000)::bigint::text as us
    from work_items w
    join spec_projects p on p.id = w.project_id and p.org_id = w.org_id
    left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${userId}
    left join users ua on ua.id = w.assignee_user_id
    left join specs s on s.id = w.spec_id and s.org_id = w.org_id
    left join spec_work_item_statuses st on st.id = w.status_id and st.org_id = w.org_id
    where w.org_id = ${tx.orgId} and p.archived_at is null and ${viewableProjectCondition(tx, orgRole)}
      and s.deleted_at is null
      and (${f.projectId ?? null}::uuid is null or w.project_id = ${f.projectId ?? null}::uuid)
      and w.status = any(${textArray(f.statuses)}::text[])
      and (${assignee}::uuid is null or w.assignee_user_id = ${assignee}::uuid)
      and (${f.assignee === 'none'} = false or w.assignee_user_id is null)
      and (${f.spec ?? null}::text is null or s.slug = ${f.spec ?? null} or s.id::text = ${f.spec ?? null})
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
  documents: Array<{ id: string; kind: SpecDocumentKindName; revision: number; approved: boolean; updatedAt: Date }>
}

/** A project's live specs (most recently changed first) with their live documents in workflow order. */
export async function specDocumentsOf(tx: OrgTx, projectId: string, specId: string | null, maxSpecs: number): Promise<McpSpecDocuments[]> {
  const rows = await tx.named('mcp.spec_documents')<{
    specId: string
    slug: string
    title: string
    type: SpecRow['type']
    id: string | null
    kind: SpecDocumentKindName | null
    revision: number | null
    lock: string | null
    updatedAt: Date | null
  }>`
    select s.id as "specId", s.slug, s.title, s.type, d.id, d.kind, d.revision::float8 as revision, d.lock, d.updated_at as "updatedAt"
    from (select id, slug, title, type, updated_at from specs
          where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null and (${specId}::uuid is null or id = ${specId}::uuid)
          order by updated_at desc, id desc limit ${maxSpecs}) s
    left join spec_documents d on d.spec_id = s.id and d.org_id = ${tx.orgId} and d.deleted_at is null
    order by s.updated_at desc, s.id desc, array_position(array['requirements', 'bugfix', 'design', 'tasks']::text[], d.kind), d.id`
  const out: McpSpecDocuments[] = []
  for (const r of rows) {
    let entry = out[out.length - 1]
    if (!entry || entry.spec.id !== r.specId) {
      entry = { spec: { id: r.specId, slug: r.slug, title: r.title, type: r.type }, documents: [] }
      out.push(entry)
    }
    if (r.id && r.kind && r.revision !== null && r.updatedAt) entry.documents.push({ id: r.id, kind: r.kind, revision: r.revision, approved: r.lock === 'approved', updatedAt: r.updatedAt })
  }
  return out
}
