/** PGE-4: the questions of the tree beside a document (`spec-tree.ts`): what is there, and what is open on it. */
import type { OrgTx } from '@nexgile/db'
import type { SpecDocumentKindSchema, SpecTypeSchema, CONTENTS_DOCUMENTS } from '@nexgile/platform-client'
import type { DocumentParts, QuotedPlace } from '@nexgile/spec-model/document-parts'
import type { z } from 'zod'
import { waitsForSql, waitsSql } from '../../drift/differences/store.ts'
import { stoodInFor, type DeputiesAt } from '../deputies/store.ts'
import { QUESTIONS, WAITS } from '../source-questions/store.ts'
import { waitingThreads } from '../waiting-threads.ts'
import { uuidArray } from '../work-items/rules.ts'

/** The documents whose requirements or headings the tree shows. */
const WITH_PARTS = ['requirements', 'bugfix', 'design', 'product', 'steering', 'system_design', 'feature'] as const
export type KindWithParts = (typeof WITH_PARTS)[number]
export const hasParts = (kind: TreeDocumentRow['kind']): kind is KindWithParts => (WITH_PARTS as readonly string[]).includes(kind)

export interface TreeFolderRow {
  id: string
  parentId: string | null
  position: string
  name: string
  description: string | null
  updatedAt: string
}
export interface TreePlaceRow {
  kind: 'spec' | 'document'
  id: string
  folderId: string
  position: string
}
export interface TreeSpecRow {
  id: string
  slug: string
  title: string
  type: z.infer<typeof SpecTypeSchema>
  workflow: unknown
  /** The features that it changes. */
  featureIds: string[]
}
export interface TreeDocumentRow {
  id: string
  specId: string | null
  kind: z.infer<typeof SpecDocumentKindSchema> | (typeof CONTENTS_DOCUMENTS)[number] | 'feature'
  name: string
  title: string
  parentId: string | null
  position: string | null
  /** MAP-4: the feature that it is the design of. */
  featureId: string | null
  updatedAt: string
  /** The digest of its text. */
  sha: string
  /** Only of a document with parts that are not kept, while there is room for it in one answer. */
  markdown: string | null
  /** Its parts, where they are kept. */
  parts: DocumentParts | null
}
export interface TreeRows {
  folders: TreeFolderRow[]
  places: TreePlaceRow[]
  specs: TreeSpecRow[]
  documents: TreeDocumentRow[]
}

/** Characters of texts in one answer of the database. */
const TEXT_AT_ONCE = 24_000_000

/** A document without its text, as an array: its names a thousand times over are half of the answer. */
type DocumentValues = [id: string, specId: string | null, kind: TreeDocumentRow['kind'], name: string, title: string, parentId: string | null, position: string | null, featureId: string | null, updatedAt: string, sha: string]

/** What the reader sees of a project's specification, in one question, whose answer is one text: 2,300 rows took the server longer to read. */
async function readRows(tx: OrgTx, projectId: string): Promise<TreeRows> {
  const [row] = await tx.named('specs.tree.read')<{ data: Omit<TreeRows, 'documents'> & { documents: DocumentValues[] } }>`
    select json_build_object(
      'folders', (select coalesce(json_agg(json_build_object('id', f.id, 'parentId', f.parent_id, 'position', f.position, 'name', f.name, 'description', f.description, 'updatedAt', f.updated_at)), '[]')
        from spec_folders f where f.org_id = ${tx.orgId} and f.project_id = ${projectId}),
      'places', (select coalesce(json_agg(json_build_object('kind', case when i.spec_id is null then 'document' else 'spec' end, 'id', coalesce(i.spec_id, i.document_id), 'folderId', i.folder_id, 'position', i.position)), '[]')
        from spec_folder_items i where i.org_id = ${tx.orgId} and i.project_id = ${projectId}),
      'specs', (select coalesce(json_agg(json_build_object('id', s.id, 'slug', s.slug, 'title', s.title, 'type', s.type, 'workflow', s.workflow,
          'featureIds', array(select l.document_id from spec_feature_links l where l.org_id = s.org_id and l.spec_id = s.id))), '[]')
        from specs s where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.deleted_at is null),
      'documents', (select coalesce(json_agg(json_build_array(d.id, d.spec_id, d.kind, d.name, d.title, d.parent_id, d.position, d.design_feature_id, d.updated_at, d.markdown_sha256) order by d.id), '[]')
        from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
        where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.deleted_at is null and d.retired_at is null
          and case when d.spec_id is null then d.kind in ('product', 'steering', 'system_design', 'feature') else s.id is not null and s.deleted_at is null end)) as data`
  const { folders, places, specs, documents } = row!.data
  return {
    folders, places, specs,
    documents: documents.map(([id, specId, kind, name, title, parentId, position, featureId, updatedAt, sha]) => ({ id, specId, kind, name, title, parentId, position, featureId, updatedAt, sha, markdown: null, parts: null })),
  }
}

/** What the reader sees of a project's specification. `kept`: the parts of a text, if they are known. The text comes along where they are not, while there is room. */
export async function readTree(tx: OrgTx, projectId: string, kept: (kind: KindWithParts, sha: string) => DocumentParts | undefined): Promise<TreeRows> {
  const rows = await readRows(tx, projectId)
  const unknown = new Map<string, TreeDocumentRow>()
  for (const d of rows.documents) {
    if (!hasParts(d.kind)) continue
    d.parts = kept(d.kind, d.sha) ?? null
    if (!d.parts) unknown.set(d.id, d)
  }
  // somebody may have written since: the digest belongs to the text that is here now
  if (unknown.size > 0) for (const { id, sha, markdown } of await readTexts(tx, [...unknown.keys()])) Object.assign(unknown.get(id)!, { sha, markdown })
  return rows
}

/** The texts that did not come along with `readTree`, for as many of `ids` as fit in one answer, one at least. */
export async function readTexts(tx: OrgTx, ids: readonly string[]): Promise<Array<{ id: string; sha: string; markdown: string }>> {
  return tx.named('specs.tree.texts')<{ id: string; sha: string; markdown: string }>`
    select t.id, t.sha, t.markdown from (
      select d.id, d.markdown_sha256 as sha, d.markdown, sum(octet_length(d.markdown)) over (order by d.id) - octet_length(d.markdown) as before
      from spec_documents d where d.org_id = ${tx.orgId} and d.id = any(${uuidArray(ids)}::uuid[]) and d.deleted_at is null) t
    where t.before < ${TEXT_AT_ONCE}`
}

/** Something that is open, at one place. One that is at several places has a row for each. */
export interface FlagRow {
  /** Which one it is, whatever its kind. */
  id: string
  /** Null: on the spec itself, not on one of its documents. */
  documentId: string | null
  specId: string | null
  /** The part of the document, by its anchor or by the words the comment is on; neither for the document as a whole. */
  anchor: string | null
  quote: QuotedPlace | null
  /** It waits for the reader, or for somebody they stand in for. */
  mine: boolean
}

export interface FlagReader {
  userId: string
  deputies: DeputiesAt
  /** What is switched on: differences, open points and questions about sources. */
  differences: boolean
  points: boolean
  questions: boolean
}

/**
 * What is open on the project's documents, in one question:
 * - comments of a kind (what an agent or a person found) that nobody settled. They wait for whoever takes part in the
 *   conversation and has not read the newest answer;
 * - questions about a source without an answer. They wait for whoever was asked;
 * - differences that wait for a decision, at each of their places. They wait for whoever was asked, or looks after them. The comment
 *   that marks such a place is the same thing: it counts with its difference, and no longer once that is decided;
 * - open points that concern a spec, a document or a place in one. They wait for their owner.
 */
export async function readFlags(tx: OrgTx, projectId: string, reader: FlagReader): Promise<FlagRow[]> {
  return tx.named('specs.tree.flags')<FlagRow>`
    with me as materialized (select ${reader.userId}::uuid || ${stoodInFor(tx, reader.userId, projectId, reader.deputies)} as ids),
    waiting as materialized (${waitingThreads(tx, projectId, reader.userId)}),
    differences as materialized (
      select d.id, coalesce(${waitsForSql(tx, tx.fragment`(select ids from me)::uuid[]`)}, false) as mine
      from drift_differences d where ${reader.differences}::boolean and d.org_id = ${tx.orgId} and d.project_id = ${projectId} and ${waitsSql(tx, projectId)}),
    points as materialized (
      select p.id, coalesce(p.owner_user_id = any((select ids from me)::uuid[]), false) as mine
      from open_points p where ${reader.points}::boolean and p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.state = 'open')
    select coalesce(n.id, t.id) as id, t.document_id as "documentId", null::uuid as "specId", null::text as anchor, t.anchor -> 'quote' as quote, t.id in (select w.thread_id from waiting w) as mine
    from spec_comment_threads t
    left join drift_difference_places x on ${reader.differences}::boolean and x.org_id = t.org_id and x.thread_id = t.id
    left join differences n on n.id = x.difference_id
    where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.status = 'open' and t.kind is not null and (x.difference_id is null or (n.id is not null and x.gone_at is null))
    union all
    select t.id, d.id, null, r.anchor, t.anchor -> 'quote', coalesce(q.to_user_id = any((select ids from me)::uuid[]), false)
    from ${QUESTIONS(tx)} left join requirement_sources r on r.org_id = q.org_id and r.id = q.source_id and r.anchor_gone_at is null
    where ${reader.questions}::boolean and q.org_id = ${tx.orgId} and q.project_id = ${projectId} and ${WAITS(tx)}
    union all
    select n.id, x.document_id, null, x.anchor, null, n.mine
    from differences n join drift_difference_places x on x.org_id = ${tx.orgId} and x.difference_id = n.id where x.document_id is not null and x.gone_at is null
    union all
    select p.id, l.document_id, l.spec_id, null, null, p.mine from points p join open_point_links l on l.org_id = ${tx.orgId} and l.point_id = p.id
    union all
    select p.id, r.document_id, null, r.anchor, null, p.mine from points p join requirement_sources r on r.org_id = ${tx.orgId} and r.ref_id = p.id
    where r.project_id = ${projectId} and r.kind in ('open_point', 'statement') and r.removed_at is null and r.activated_at is not null and r.anchor_gone_at is null`
}
