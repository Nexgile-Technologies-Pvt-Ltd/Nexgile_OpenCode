/**
 * KNW-2 (#1941): what was deleted together (`knowledge_deletions`) and can be brought back for 30 days
 * (docs/specs/knowledge.md#delete-and-bring-back).
 *
 * Its files are `deleted` for everything else: they leave the search, the agents, every list and every link at once, and their names are free.
 * Their versions, passages and links wait with them (`knowledge_files.deletion_id`), so they are back as they were. Nobody is told of a
 * deletion that holds something they may not open, or that was below such a page.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { KNOWLEDGE_DELETED_DAYS, type KnowledgeDeletion, type KnowledgeFileStatus, type KnowledgeTreeRef } from '@nexgile/platform-client'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import { isMoment, momentOf } from '../../http/moments.ts'
import { recordSpecsEvent } from '../../specs/activity.ts'
import { changeActor, changeAuditActor, everyFile, type KnowledgeActor, type KnowledgeContext } from '../files.ts'

const DAY_MS = 86_400_000
const uuids = (ids: readonly string[]) => `{${ids.join(',')}}`

/** A folder that went, as `knowledge_deletions.folders` keeps it: the one that somebody deleted first, each before what was in it. */
export interface GoneFolder {
  id: string
  parentId: string | null
  name: string
  pageId: string | null
  position: string | null
  createdBy: string | null
  createdAt: string
  /** The project's address for emails led there. */
  takesMail: boolean
}

export interface DeletionRow {
  id: string
  /** When, with microseconds. */
  moment: string
  kind: KnowledgeDeletion['kind']
  name: string
  parentId: string | null
  position: string | null
  above: string[]
  folders: GoneFolder[]
  pages: number
  files: number
  byId: string | null
  byName: string | null
  deletedAt: Date
}

/** What the row of a file `f` says before it is deleted, for `knowledge_files.deleted_from`. */
export const says = (tx: OrgTx): SqlFragment => tx.fragment`jsonb_build_object('name', f.name, 'status', f.status, 'folder_id', f.folder_id, 'position', f.position,
  'source_id', f.source_id, 'external_id', f.external_id, 'source_url', f.source_url, 'source_state', f.source_state,
  'withdrawn_at', f.withdrawn_at, 'withdrawn_reason', f.withdrawn_reason, 'withdrawn_by', f.withdrawn_by, 'withdrawn_note', f.withdrawn_note, 'withdrawn_told_at', f.withdrawn_told_at)`

/** That again, as the columns of a row for a `from` that has the file as `f`. */
export const said = (tx: OrgTx): SqlFragment => tx.fragment`jsonb_to_record(f.deleted_from) as said (name text, status text, folder_id uuid, position text, source_id uuid, external_id text, source_url text, source_state text,
  withdrawn_at timestamptz, withdrawn_reason text, withdrawn_by uuid, withdrawn_note text, withdrawn_told_at timestamptz)`

/** The file `f` is there, or can still be brought back: what has to go for good goes from both. */
export const isKept = (tx: OrgTx): SqlFragment => tx.fragment`(f.status <> 'deleted' or f.deletion_id is not null)`

/** How the file `f` stands, or stood when it was deleted. */
export const statusOf = (tx: OrgTx): SqlFragment => tx.fragment`coalesce(f.deleted_from ->> 'status', f.status)`

/** A deleted file that can be brought back, for what goes on with it meanwhile; null: there is none. The row is locked. */
export async function waitingFile(tx: OrgTx, fileId: string): Promise<{ id: string; currentVersion: number; documentId: string | null } | null> {
  const [row] = await tx.named('knowledge.tree.waiting_file')<{ id: string; currentVersion: number; documentId: string | null }>`
    select id, current_version as "currentVersion", document_id as "documentId" from knowledge_files where org_id = ${tx.orgId} and id = ${fileId} and deletion_id is not null for no key update`
  return row ?? null
}

/** For an update of the file `f`: it stands as `status` from now on, or once it is brought back. */
export const standsAs = (tx: OrgTx, status: KnowledgeFileStatus): SqlFragment => tx.fragment`
  status = case when f.deletion_id is null then ${status} else f.status end,
  deleted_from = case when f.deletion_id is not null then f.deleted_from || jsonb_build_object('status', ${status}::text) end`

/**
 * The file does not wait to be brought back any more, because it has to go for good: a legal deletion, a label that keeps nothing here, a
 * decision about its personal data that nobody took. For the rest of the transaction, which deletes it, it stands as it did, without
 * its name, folder and source. A deletion that has nothing left goes too.
 */
export async function takeOut(tx: OrgTx, fileId: string): Promise<void> {
  const [waited] = await tx.named('knowledge.tree.take_out')<{ id: string }>`
    with was as (select id, deletion_id from knowledge_files where org_id = ${tx.orgId} and id = ${fileId} and deletion_id is not null for no key update)
    update knowledge_files f set status = ${statusOf(tx)}, deletion_id = null, deleted_from = null from was where f.org_id = ${tx.orgId} and f.id = was.id returning was.deletion_id as id`
  if (!waited) return
  await tx.named('knowledge.tree.forget_empty')`
    delete from knowledge_deletions d where d.org_id = ${tx.orgId} and d.id = ${waited.id} and d.folders = '[]' and not exists (select 1 from knowledge_files f where f.org_id = d.org_id and f.deletion_id = d.id)`
}

export const deletionJson = (r: DeletionRow): KnowledgeDeletion => ({
  id: r.id,
  kind: r.kind,
  name: r.name,
  counts: { pages: Number(r.pages), files: Number(r.files), folders: r.folders.filter((f) => f.pageId === null).length },
  deletedBy: r.byId === null ? null : { id: r.byId, name: r.byName ?? '' },
  deletedAt: r.deletedAt.toISOString(),
  goneAt: new Date(r.deletedAt.getTime() + KNOWLEDGE_DELETED_DAYS * DAY_MS).toISOString(),
})

/** What was deleted at this moment or before can not be brought back any more. */
export const tooOld = (now: Date): Date => new Date(now.getTime() - KNOWLEDGE_DELETED_DAYS * DAY_MS)

/** The deletions of the place that the transaction's reader is told of, the last first. */
async function read(tx: OrgTx, projectId: string | null, q: { now: Date; limit: number; only?: string; after?: { at: string; id: string } | null; lock?: boolean }): Promise<DeletionRow[]> {
  const [closed] = await tx.named('knowledge.tree.closed')<{ ids: string[] | null }>`select array_to_json(hidden_knowledge_files()) as ids`
  const ids = uuids(closed?.ids ?? [])
  const only = q.only === undefined ? tx.fragment`` : tx.fragment`and d.id = ${q.only}`
  const further = q.after ? tx.fragment`and (d.deleted_at, d.id) < (${q.after.at}::timestamptz, ${q.after.id}::uuid)` : tx.fragment``
  return everyFile(tx, () => tx.named('knowledge.tree.deletions')<DeletionRow>`
    select d.id, d.kind, d.name, d.parent_id as "parentId", d.position, array_to_json(d.above) as above, d.folders, n.pages, n.files, u.id as "byId", u.display_name as "byName", d.deleted_at as "deletedAt", ${momentOf(tx, tx.fragment`d.deleted_at`)} as moment
    from knowledge_deletions d left join users u on u.id = d.deleted_by
      cross join lateral (
        select count(*) filter (where f.kind = 'note')::int as pages, count(*) filter (where f.kind = 'file')::int as files, coalesce(bool_or(f.id = any(${ids}::uuid[])), false) as closed
        from knowledge_files f where f.org_id = d.org_id and f.deletion_id = d.id) n
    where d.org_id = ${tx.orgId} and d.project_id is not distinct from ${projectId}::uuid and d.deleted_at > ${tooOld(q.now)} ${only} ${further} and not n.closed and not d.above && ${ids}::uuid[]
    order by d.deleted_at desc, d.id desc limit ${q.limit} ${q.lock ? tx.fragment`for update of d` : tx.fragment``}`)
}

const markOf = (r: DeletionRow): string => Buffer.from(JSON.stringify([r.moment, r.id]), 'utf8').toString('base64url')

function readMark(cursor: string): { at: string; id: string } {
  try {
    const m = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown
    if (Array.isArray(m) && m.length === 2 && isMoment(m[0]) && typeof m[1] === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(m[1])) return { at: m[0], id: m[1] }
  } catch {
    // answered below
  }
  throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
}

export async function listDeletions(tx: OrgTx, projectId: string | null, q: { limit: number; cursor?: string | undefined }, now: Date): Promise<{ items: KnowledgeDeletion[]; nextCursor: string | null }> {
  const rows = await read(tx, projectId, { now, limit: q.limit + 1, after: q.cursor === undefined ? null : readMark(q.cursor) })
  const page = rows.slice(0, q.limit)
  return { items: page.map(deletionJson), nextCursor: rows.length > q.limit ? markOf(page[page.length - 1]!) : null }
}

/** One of them, held until the end of the transaction. 404 when it is not there for the reader, or its time is over. */
export async function requireDeletion(tx: OrgTx, projectId: string | null, id: string, now: Date): Promise<DeletionRow> {
  const [row] = await read(tx, projectId, { now, only: id, limit: 1, lock: true })
  if (!row) throw new ApiError('not_found')
  return row
}

type TogetherVerb = 'specs.knowledge.tree_deleted' | 'specs.knowledge.tree_restored' | 'specs.knowledge.tree_purged' | 'specs.knowledge.tree_copied'
type About = { deletionId: string } | KnowledgeTreeRef

/** What was done with something and everything below it: numbers only, never a name. In a project the open pages refresh. */
export async function recordTogether<V extends TogetherVerb>(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, verb: V, about: About, projectId: string | null, data: AuditDetailsOf<V>): Promise<void> {
  const [type, id] = 'deletionId' in about ? (['knowledge_deletion', about.deletionId] as const) : 'folderId' in about ? (['knowledge_folder', about.folderId] as const) : (['knowledge_file', about.fileId] as const)
  if (projectId) {
    await recordSpecsEvent(tx, { audit: ctx.audit, onActivityJob: ctx.onActivityJob }, { projectId, verb, objectType: type, objectId: id, ...changeActor(actor), data, meta: actor.meta })
    return
  }
  const { requestId = null, ip = null, userAgent = null } = actor.meta ?? {}
  await ctx.audit.record({ action: verb, orgId: tx.orgId, actor: changeAuditActor(actor), target: { type, id }, outcome: 'success', details: data as never, requestId, ip, userAgent }, tx)
}
