/**
 * The read queries of the specs routes (SPC-01 step 4): lists (keyset pages, newest or oldest first as each route
 * says) and the views the answers are built from. The activity feed's query is in activity.ts. Every query names the transaction's organisation in its `where`
 * as well as relying on row-level security, so an id of another organisation finds nothing.
 */
import type { OrgTx, SpecDocumentRow, SpecProjectRow, SpecRow } from '@nexgile/db'
import { AGENT_WORKSPACE_REPOSITORIES, type AgentReads, type CodePage, type SpecsRepositoryProvider } from '@nexgile/platform-client'
import { decodeCursor, encodeCursor, type Cursor } from '../modules/orgs/store.ts'
import { guestProjects } from '../authz/guest.ts'
import { type Standing, standingAcross, type Who } from '../authz/own-roles.ts'
import { areaRoles, combineRoles, managesProjects, ownsProjectRow, type SpecsRole, viewableProjectCondition, worksInSpecs } from './authz.ts'
import { databaseCopySql } from './code-imports/kinds.ts'
import { projectIdOfKey } from './former-names.ts'
import { isArchivedSql, unreadColumns, type UnreadColumns } from './repo-sync/unread.ts'
import { switchedOffJson, type SwitchedOff } from './parity/closing/switched-off.ts'
import { signedProject, signedSpec } from './signatures/keep.ts'
import { DOCUMENT_COLUMNS, PROJECT_COLUMNS, SPEC_COLUMNS } from './store.ts'

export interface PageRequest {
  limit: number
  cursor?: string
}

export interface PageOf<T> {
  items: T[]
  nextCursor: string | null
}

/** Keyset paging: `limit + 1` rows tell whether another page follows. */
export function pageOf<R extends { us: string }, T>(rows: R[], limit: number, idOf: (r: R) => string, map: (r: R) => T): PageOf<T> {
  const more = rows.length > limit
  const items = rows.slice(0, limit)
  const last = items[items.length - 1]
  return { items: items.map(map), nextCursor: more && last ? encodeCursor(last.us, idOf(last)) : null }
}

// ---- projects ----

export interface ProjectListItem {
  project: SpecProjectRow
  myRole: SpecsRole
  /** Live (not deleted) specs of the project. */
  specsCount: number
  featuresCount: number
  /** The newest activity row of the project (SPC-16's home sorts by it); the project's `updatedAt` when it has none. */
  lastActivityAt: Date
  /** RPL-9: its system was switched off, so everybody only reads it. */
  switchedOff?: SwitchedOff
  /** SGN-7: the person has a role on a part of it only. */
  isPart?: true
}

/** How many features the project `p` has, without those that are retired; uses spec_documents_project_kind_name_key. */
const featuresOf = (tx: OrgTx) => tx.fragment`(select count(*)::int from spec_documents d where d.org_id = p.org_id and d.project_id = p.id and d.spec_id is null and d.kind = 'feature' and d.deleted_at is null and d.retired_at is null)`

/** The live projects the caller can view (effective role not null), newest first; with `programmes` those too (SGN-4). */
export async function listViewableProjects(tx: OrgTx, userId: string, who: Who, page: PageRequest, opts: { programmes?: boolean } = {}): Promise<PageOf<ProjectListItem>> {
  const after: Cursor | null = decodeCursor(page.cursor)
  // The two sub-selects use specs (org_id, project_id) and spec_activity_org_id_project_id_idx (newest id first)
  const rows = await tx.named('specs.project.list')<SpecProjectRow & { us: string; projectRole: SpecsRole | null; specsCount: number; featuresCount: number; lastActivityAt: Date }>`
    select p.id, p.org_id as "orgId", p.key, p.name, p.description, p.visibility, p.kind, p.speaker_names as "speakerNames", p.next_item_number as "nextItemNumber",
           p.created_by as "createdBy", p.archived_at as "archivedAt", p.created_at as "createdAt", p.updated_at as "updatedAt",
           (extract(epoch from p.created_at) * 1000000)::bigint::text as us, pm.role as "projectRole",
           (select count(*)::int from specs s where s.org_id = p.org_id and s.project_id = p.id and s.deleted_at is null) as "specsCount", ${featuresOf(tx)} as "featuresCount",
           coalesce((select a.at from spec_activity a where a.org_id = p.org_id and a.project_id = p.id order by a.id desc limit 1), p.updated_at) as "lastActivityAt"
    from spec_projects p
    left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${userId}
    where p.org_id = ${tx.orgId} and p.archived_at is null and ${viewableProjectCondition(tx, who)} and (${opts.programmes === true} or p.kind = 'project')
      and (${after?.us ?? null}::bigint is null
           or (p.created_at, p.id) < (to_timestamp(0) + ${after?.us ?? null}::bigint * interval '1 microsecond', ${after?.id ?? null}::uuid))
    order by p.created_at desc, p.id desc
    limit ${page.limit + 1}`
  const off = await switchedOffJson(tx, userId, rows.map((r) => r.id))
  // SGN-7: of a project somebody sees a part of they read the name, not what it says about all of it
  const parts = tx.areasOf === userId ? await areaRoles(tx, userId) : null
  // SGN-10: a guest has the role they were given, whoever else sees the project
  const guest = tx.areasOf === userId ? await guestProjects(tx, userId) : []
  return pageOf(rows, page.limit, (r) => r.id, (r) => {
    const { us: _us, projectRole, specsCount, featuresCount, lastActivityAt, ...project } = r
    const switchedOff = off.get(project.id)
    const shown = { specsCount, featuresCount, lastActivityAt, ...(switchedOff ? { switchedOff } : {}) }
    const given = guest.find((g) => g.projectId === project.id)
    if (given) return { project, myRole: given.role, ...shown }
    const role = combineRoles(who, projectRole, project.visibility)
    if (role === null) return { project: { ...project, description: null }, myRole: parts?.get(project.id) ?? 'viewer', isPart: true, ...shown }
    return { project, myRole: switchedOff ? 'viewer' : role, ...shown }
  })
}

export interface ArchivedProjectItem {
  project: SpecProjectRow & { archivedAt: Date }
  /** Live (not deleted) specs of the project. */
  specsCount: number
  featuresCount: number
  /** SGN-11: something was signed in it, so it stays stored. */
  isSigned: boolean
}

/**
 * SPJ-2: the archived projects the caller may restore, not purged yet (archived less than `retentionMs` before
 * `nowMs`), newest archived first: every one for an organisation owner or admin, else those the caller owns (an
 * organisation viewer, capped at Viewer, owns none in effect).
 */
export async function listArchivedProjects(tx: OrgTx, userId: string, who: Who, page: PageRequest, nowMs: number, retentionMs: number): Promise<PageOf<ArchivedProjectItem>> {
  if (!worksInSpecs(who)) return { items: [], nextCursor: null }
  const after: Cursor | null = decodeCursor(page.cursor)
  const all = managesProjects(who)
  const cutoff = new Date(nowMs - retentionMs)
  const rows = await tx.named('specs.project.list_archived')<SpecProjectRow & { us: string; specsCount: number; featuresCount: number; isSigned: boolean }>`
    select p.id, p.org_id as "orgId", p.key, p.name, p.description, p.visibility, p.kind, p.speaker_names as "speakerNames", p.next_item_number as "nextItemNumber",
           p.created_by as "createdBy", p.archived_at as "archivedAt", p.created_at as "createdAt", p.updated_at as "updatedAt",
           (extract(epoch from p.archived_at) * 1000000)::bigint::text as us,
           (select count(*)::int from specs s where s.org_id = p.org_id and s.project_id = p.id and s.deleted_at is null) as "specsCount", ${featuresOf(tx)} as "featuresCount",
           ${signedProject(tx)} as "isSigned"
    from spec_projects p
    left join spec_project_members pm on pm.project_id = p.id and pm.user_id = ${userId}
    where p.org_id = ${tx.orgId} and p.archived_at is not null and p.archived_at > ${cutoff}
      and (${all} or ${ownsProjectRow(tx)})
      and (${after?.us ?? null}::bigint is null
           or (p.archived_at, p.id) < (to_timestamp(0) + ${after?.us ?? null}::bigint * interval '1 microsecond', ${after?.id ?? null}::uuid))
    order by p.archived_at desc, p.id desc
    limit ${page.limit + 1}`
  return pageOf(rows, page.limit, (r) => r.id, (r) => {
    const { us: _us, specsCount, featuresCount, isSigned, ...project } = r
    return { project: project as SpecProjectRow & { archivedAt: Date }, specsCount, featuresCount, isSigned }
  })
}

/** A live project by its key, or by the one it had before when no other project has it now. */
export async function getProjectByKey(tx: OrgTx, key: string): Promise<SpecProjectRow | null> {
  const rows = await tx.named('specs.project.by_key')<SpecProjectRow>`
    select ${PROJECT_COLUMNS(tx)} from spec_projects where org_id = ${tx.orgId} and archived_at is null and id = ${await projectIdOfKey(tx, key)}`
  return rows[0] ?? null
}

// ---- members ----

export interface MemberView {
  userId: string
  displayName: string | null
  role: SpecsRole
  /** Who they are in the organisation; null: a member of it no more. */
  who: Standing | null
  /** They deleted their account: a member for some days more, who cannot come. */
  gone: boolean
  addedBy: string | null
  addedAt: Date
  updatedAt: Date
}

const MEMBER_VIEW = (tx: OrgTx) => tx.fragment`
  pm.user_id as "userId", u.display_name as "displayName", pm.role, ${standingAcross(tx)} as who, u.deleted_at is not null as gone, pm.added_by as "addedBy", pm.created_at as "addedAt", pm.updated_at as "updatedAt"`

/** The project's members, in the order they were added. */
export async function listMembers(tx: OrgTx, projectId: string, page: PageRequest): Promise<PageOf<MemberView>> {
  const after = decodeCursor(page.cursor)
  const rows = await tx.named('specs.member.list')<MemberView & { us: string }>`
    select ${MEMBER_VIEW(tx)}, (extract(epoch from pm.created_at) * 1000000)::bigint::text as us
    from spec_project_members pm join users u on u.id = pm.user_id left join memberships m on m.org_id = pm.org_id and m.user_id = pm.user_id
    where pm.org_id = ${tx.orgId} and pm.project_id = ${projectId}
      and (${after?.us ?? null}::bigint is null
           or (pm.created_at, pm.user_id) > (to_timestamp(0) + ${after?.us ?? null}::bigint * interval '1 microsecond', ${after?.id ?? null}::uuid))
    order by pm.created_at, pm.user_id
    limit ${page.limit + 1}`
  return pageOf(rows, page.limit, (r) => r.userId, ({ us: _us, ...m }) => m)
}

export async function getMember(tx: OrgTx, projectId: string, userId: string): Promise<MemberView | null> {
  const rows = await tx.named('specs.member.view')<MemberView>`
    select ${MEMBER_VIEW(tx)} from spec_project_members pm join users u on u.id = pm.user_id left join memberships m on m.org_id = pm.org_id and m.user_id = pm.user_id
    where pm.org_id = ${tx.orgId} and pm.project_id = ${projectId} and pm.user_id = ${userId}`
  return rows[0] ?? null
}

// ---- connected repositories ----

export interface RepositoryView extends UnreadColumns {
  id: string
  gitRepositoryId: string
  fullName: string
  defaultBranch: string | null
  removed: boolean
  archived: boolean
  specsRoot: string
  steeringRoot: string
  provider: SpecsRepositoryProvider
  /** RPO-5.1: whether the agent keeps it checked out or opens it when it needs it, and whether a person chose so. */
  agentReads: AgentReads
  agentReadsChosen: boolean
  workspaceId: string | null
  connectedBy: string | null
  connectedAt: Date
  codePage: CodePage | null
}

/** The rule of `readingSplit` (agent-jobs/project-repositories.ts) in SQL, for one page of the list: a test keeps the two equal. */
const agentReadsNow = (tx: OrgTx) => tx.fragment`
  case when c.agent_reads is distinct from 'when_needed' and (r.removed_at is not null or ${AGENT_WORKSPACE_REPOSITORIES} > (
    select count(*) from spec_project_repositories k join repositories kr on kr.id = k.git_repository_id and kr.org_id = k.org_id
    where k.org_id = c.org_id and k.project_id = c.project_id and kr.removed_at is null and k.agent_reads is distinct from 'when_needed'
      and (k.agent_reads is null, ${databaseCopySql(tx, tx.fragment`kr`)}, k.created_at, k.id) < (c.agent_reads is null, ${databaseCopySql(tx)}, c.created_at, c.id)
  )) then 'kept_open' else 'when_needed' end`

const REPOSITORY_VIEW = (tx: OrgTx) => tx.fragment`
  c.id, c.git_repository_id as "gitRepositoryId", r.full_name as "fullName", r.provider, r.default_branch as "defaultBranch",
  (r.removed_at is not null) as removed, ${unreadColumns(tx)}, ${isArchivedSql(tx)} as archived, c.specs_root as "specsRoot", c.steering_root as "steeringRoot",
  ${agentReadsNow(tx)} as "agentReads", c.agent_reads is not null as "agentReadsChosen", c.workspace_id as "workspaceId", c.created_by as "connectedBy", c.created_at as "connectedAt",
  c.code_page as "codePage"`

/** The project's connected repositories, in the order they were connected. */
export async function listRepositories(tx: OrgTx, projectId: string, page: PageRequest): Promise<PageOf<RepositoryView>> {
  const after = decodeCursor(page.cursor)
  const rows = await tx.named('specs.repository.list')<RepositoryView & { us: string }>`
    select ${REPOSITORY_VIEW(tx)}, (extract(epoch from c.created_at) * 1000000)::bigint::text as us
    from spec_project_repositories c join repositories r on r.id = c.git_repository_id and r.org_id = c.org_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId}
      and (${after?.us ?? null}::bigint is null
           or (c.created_at, c.id) > (to_timestamp(0) + ${after?.us ?? null}::bigint * interval '1 microsecond', ${after?.id ?? null}::uuid))
    order by c.created_at, c.id
    limit ${page.limit + 1}`
  return pageOf(rows, page.limit, (r) => r.id, ({ us: _us, ...v }) => v)
}

export async function getRepository(tx: OrgTx, connectionId: string): Promise<RepositoryView | null> {
  const rows = await tx.named('specs.repository.view')<RepositoryView>`
    select ${REPOSITORY_VIEW(tx)}
    from spec_project_repositories c join repositories r on r.id = c.git_repository_id and r.org_id = c.org_id
    where c.org_id = ${tx.orgId} and c.id = ${connectionId}`
  return rows[0] ?? null
}

// ---- specs ----

export type DocumentSummary = Pick<SpecDocumentRow, 'id' | 'kind' | 'title' | 'revision' | 'sizeBytes' | 'updatedAt'>

export interface SpecView {
  spec: SpecRow
  documents: DocumentSummary[]
}

/** The documents of each spec, in workflow order (requirements or bugfix, design, tasks). */
/** The Markdown documents of specs. Their API contracts are read apart (`contracts/store.ts`, DSI-1): a spec holds one document of each kind here. */
async function documentsOf(tx: OrgTx, specIds: string[]): Promise<Map<string, DocumentSummary[]>> {
  // The ids come from the database (UUIDs), so the array literal needs no quoting; Bun's driver sends a JS array as text.
  const out = new Map<string, DocumentSummary[]>(specIds.map((id) => [id, []]))
  if (specIds.length === 0) return out
  const rows = await tx.named('specs.document.summaries')<DocumentSummary & { specId: string }>`
    select id, spec_id as "specId", kind, title, revision::float8 as revision, size_bytes as "sizeBytes", updated_at as "updatedAt"
    from spec_documents
    where org_id = ${tx.orgId} and spec_id = any(${`{${specIds.join(',')}}`}::uuid[]) and deleted_at is null and kind <> 'contract'
    order by spec_id, array_position(array['requirements', 'bugfix', 'design', 'tasks']::text[], kind), id`
  for (const { specId, ...doc } of rows) out.get(specId)?.push(doc)
  return out
}

/** The project's live specs, most recently changed first. */
export async function listSpecs(tx: OrgTx, projectId: string, page: PageRequest): Promise<PageOf<SpecView>> {
  const after = decodeCursor(page.cursor)
  const rows = await tx.named('specs.spec.list')<SpecRow & { us: string }>`
    select ${SPEC_COLUMNS(tx)}, (extract(epoch from updated_at) * 1000000)::bigint::text as us
    from specs
    where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null
      and (${after?.us ?? null}::bigint is null
           or (updated_at, id) < (to_timestamp(0) + ${after?.us ?? null}::bigint * interval '1 microsecond', ${after?.id ?? null}::uuid))
    order by updated_at desc, id desc
    limit ${page.limit + 1}`
  const page1 = pageOf(rows, page.limit, (r) => r.id, ({ us: _us, ...spec }) => spec as SpecRow)
  const docs = await documentsOf(tx, page1.items.map((s) => s.id))
  return { items: page1.items.map((spec) => ({ spec, documents: docs.get(spec.id) ?? [] })), nextCursor: page1.nextCursor }
}

/** DOC-7: every live spec of the project with its documents; `maxSpecsPerProject` limits them. */
export async function allSpecs(tx: OrgTx, projectId: string): Promise<SpecView[]> {
  const specs = await tx.named('specs.spec.all')<SpecRow>`
    select ${SPEC_COLUMNS(tx)} from specs where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null order by updated_at desc, id desc`
  const docs = await documentsOf(tx, specs.map((s) => s.id))
  return specs.map((spec) => ({ spec, documents: docs.get(spec.id) ?? [] }))
}

export type DeletedSpecRow = Pick<SpecRow, 'id' | 'slug' | 'title' | 'type'> & { deletedAt: Date; isSigned: boolean }

/** DPH-7: `s` was joined with its feature (one-page/join.ts). It is not deleted for the people of the project: taking the join back brings it back. */
const wasJoined = (tx: OrgTx) => tx.fragment`exists (select 1 from feature_joins j where j.org_id = s.org_id and j.spec_id = s.id and j.state = 'joined')`

/** The project's deleted specs that can still be restored (deleted after `since`), latest deletion first. */
export async function listDeletedSpecs(tx: OrgTx, projectId: string, since: Date, page: PageRequest): Promise<PageOf<DeletedSpecRow>> {
  const after = decodeCursor(page.cursor)
  const rows = await tx.named('specs.spec.list_deleted')<DeletedSpecRow & { us: string }>`
    select id, slug, title, type, deleted_at as "deletedAt", ${signedSpec(tx)} as "isSigned", (extract(epoch from deleted_at) * 1000000)::bigint::text as us
    from specs s
    where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at > ${since} and not ${wasJoined(tx)}
      and (${after?.us ?? null}::bigint is null
           or (deleted_at, id) < (to_timestamp(0) + ${after?.us ?? null}::bigint * interval '1 microsecond', ${after?.id ?? null}::uuid))
    order by deleted_at desc, id desc
    limit ${page.limit + 1}`
  return pageOf(rows, page.limit, (r) => r.id, ({ us: _us, ...spec }) => spec as DeletedSpecRow)
}

/** A spec with its documents. */
export async function specView(tx: OrgTx, spec: SpecRow): Promise<SpecView> {
  const docs = await documentsOf(tx, [spec.id])
  return { spec, documents: docs.get(spec.id) ?? [] }
}

/** A live spec of the project by its slug. */
export async function getSpecBySlug(tx: OrgTx, projectId: string, slug: string): Promise<SpecRow | null> {
  const rows = await tx.named('specs.spec.by_slug')<SpecRow>`
    select ${SPEC_COLUMNS(tx)} from specs where org_id = ${tx.orgId} and project_id = ${projectId} and slug = ${slug} and deleted_at is null`
  return rows[0] ?? null
}

// ---- documents ----

/** A document that is not deleted and whose spec (if any) is not deleted, with its Markdown. */
export async function getDocument(tx: OrgTx, documentId: string): Promise<SpecDocumentRow | null> {
  const rows = await tx.named('specs.document.get')<SpecDocumentRow>`
    select ${DOCUMENT_COLUMNS(tx)} from spec_documents d
    where d.org_id = ${tx.orgId} and d.id = ${documentId} and d.deleted_at is null
      and (d.spec_id is null or exists (select 1 from specs s where s.id = d.spec_id and s.deleted_at is null))`
  return rows[0] ?? null
}
