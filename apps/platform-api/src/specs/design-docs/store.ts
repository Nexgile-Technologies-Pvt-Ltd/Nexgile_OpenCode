/**
 * The stored links of documents and the reads of SPC-09's routes (step 4).
 *
 * - `rebuildDocumentLinks`: after each new revision (`onDocumentMaterialized('design-docs.links')`, index.ts) the
 *   document's links are read from its Markdown again (links.ts) and stored in `spec_document_links`, one row per
 *   distinct link in order. A link that is still there with the same target keeps its last status; a new one starts
 *   as `unchecked` (or `ok` for a document link, `outside_repo` for a path leaving the repository). It runs under an
 *   advisory lock per document and reads the document's text inside it, so the last one to run stores the latest
 *   text's links. When the links are the same as stored (most edits), nothing is written.
 * - When a document of any kind is there (made, named another way, moved, brought back), the project's links to its file
 *   become document links to it (`documentArrived`, `documentAtPath`); when it leaves (deleted, moved), the links to
 *   it become code links again (`documentLeft`). "Linked from" also finds links by path.
 *
 * Paths are those of the project's first connected repository (`.nexgile/specs` and `.nexgile/steering` without one);
 * a system design document's file is its export path.
 *
 * RPO-1: a link that names a repository (`#[[file:owner/name//path]]`) is stored with that name and the project's
 * connection to it (`link_repository`, `link_repository_id`; link-repository.ts). It becomes a document link only when
 * a document's file is at its path in that repository, and a link into a repository the project is not connected to is
 * a code link that stays `unchecked`. `repositoryConnected` and `repositoryLeft` keep both right when a repository is
 * connected or disconnected.
 */
import type { OrgTx } from '@nexgile/db'
import { DESIGN_DOC_LIMITS, type Backlink, type DesignDocumentSummary, type DocumentLink, type DocumentLinkCounts, type SpecsRepositoryProvider, type LinkCheckState, type RepositoryLinkCheck } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { codeReferenceTarget } from '@nexgile/spec-model/code-reference'
import { CONTRACT_FOLDER } from '@nexgile/spec-model/contracts/files'
import { FEATURES_ROOT } from '@nexgile/spec-model/features'
import { decisionFieldsOf, type DesignScope } from '@nexgile/spec-model/project-docs'
import { SKILL_FILE, SKILLS_ROOT } from '@nexgile/spec-model/skills'
import { repositoryUrlSql } from '../code-imports/address.ts'
import { filePage, folderPage } from '../repo-sync/host-pages.ts'
import { IN_TX } from '../activity.ts'
import { DEFAULT_STEERING_ROOT } from '../store.ts'
import { designRoots, documentFilePath, type DesignRoots, type PathDocument } from './export-path.ts'
import { candidatePaths, linksOfMarkdown, namedTargets, repositoryFileKey, resolveLink, type FoundLink, type ResolvedLink } from './links.ts'
import { linkCheckJob } from './link-job.ts'
import { connectionsByName, documentRepositorySql, linkFilePathSql, linkFileRepositorySql, linkRepositorySql } from './link-repository.ts'
import { rebuildDocumentMentions, storeMentionsOfNew } from './mentions.ts'
import { rebuildDocumentBlocks, storeBlocksOfNew } from './registry.ts'
import { nameOrder } from '../../text-search/name-order.ts'

const iso = (d: Date | null) => (d ? d.toISOString() : null)

// ── where documents are ─────────────────────────────────────────────────────

export { documentFilePath, type PathDocument } from './export-path.ts'

/** The file of a live document in its repository (`documentFilePath`), for the link picker; null when it has none. */
export async function documentFileOf(tx: OrgTx, documentId: string): Promise<string | null> {
  const [doc] = await tx.named('specs.design_docs.document_file')<PathDocument & { projectId: string }>`
    select d.project_id as "projectId", d.kind, d.name, d.export_path as "exportPath", s.slug as "specSlug"
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.id = ${documentId} and d.deleted_at is null`
  return doc ? documentFilePath(await designRoots(tx, doc.projectId), doc) : null
}

/** Where each live document of the project has its file, and where it had one before (`isFormer`): links that were written to that place lead to it too. */
const filesOfDocuments = (tx: OrgTx, projectId: string, roots: DesignRoots) => tx.fragment`
  select d.id, ${documentRepositorySql(tx)} as "repositoryId",
    case
      when d.kind = 'contract' then ${roots.specsRoot} || '/' || s.slug || '/' || ${CONTRACT_FOLDER} || '/' || d.name
      when d.spec_id is not null then ${roots.specsRoot} || '/' || s.slug || '/' || d.kind || '.md'
      when d.kind = 'system_design' then coalesce(d.export_path, ${roots.steeringRoot} || '/design-' || d.name || '.md')
      when d.kind in ('product', 'steering') then ${roots.steeringRoot} || '/' || d.name || '.md'
      when d.kind = 'feature' then ${FEATURES_ROOT} || '/' || d.name || '.md'
      when d.kind = 'skill' then ${SKILLS_ROOT} || '/' || d.name || '/' || ${SKILL_FILE}
    end as path, false as "isFormer"
  from spec_documents d
  left join specs s on s.org_id = d.org_id and s.id = d.spec_id and s.deleted_at is null
  where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.deleted_at is null and (d.spec_id is null or s.id is not null)
  union all
  select d.id, ${documentRepositorySql(tx)},
    case d.kind
      when 'feature' then ${FEATURES_ROOT} || '/' || former || '.md'
      when 'skill' then ${SKILLS_ROOT} || '/' || former || '/' || ${SKILL_FILE}
      else ${roots.steeringRoot} || '/' || former || '.md'
    end, true
  from spec_documents d cross join unnest(d.former_names) former
  where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.deleted_at is null and d.kind in ('product', 'steering', 'feature', 'skill')
  union all
  -- DPH-7: a spec that was joined with its feature: its text and its design are there now
  select d.id, ${documentRepositorySql(tx)}, ${roots.specsRoot} || '/' || j.spec_slug || '/' || f.name || '.md', true
  from feature_joins j cross join lateral (values ('requirements', j.feature_id), ('tasks', j.feature_id), ('design', j.design_id)) as f(name, id)
    join spec_documents d on d.org_id = j.org_id and d.id = f.id and d.deleted_at is null left join specs s on false
  where j.org_id = ${tx.orgId} and j.project_id = ${projectId} and j.state = 'joined'`

/** The live documents of the project whose files are at `paths`, each with the repository its file is in; the one that is there today comes last. */
async function documentsAtPaths(tx: OrgTx, projectId: string, roots: DesignRoots, paths: readonly string[]): Promise<Array<{ id: string; path: string; repositoryId: string | null }>> {
  if (paths.length === 0) return []
  return tx.named('specs.design_docs.documents_at_paths')<{ id: string; path: string; repositoryId: string | null }>`
    select id, path, "repositoryId" from (${filesOfDocuments(tx, projectId, roots)}) docs
    where path in (select jsonb_array_elements_text((${{ v: [...paths] }}::jsonb) -> 'v'))
    order by "isFormer" desc`
}

/**
 * SRC-17: the documents of the project that the links of a text lead to, by the links as they are written. The text need not be
 * the document's present one: a page is published from an approved version.
 */
export async function documentsLinkedIn(tx: OrgTx, doc: PathDocument & { id: string; projectId: string }, markdown: string): Promise<Map<string, string>> {
  const links = linksOfMarkdown(markdown, doc.kind).filter((l) => l.referencePath === null && mayStore(l.href, null))
  if (links.length === 0) return new Map()
  const roots = await designRoots(tx, doc.projectId)
  const ownPath = documentFilePath(roots, doc) ?? `${DEFAULT_STEERING_ROOT}/${doc.id}.md`
  const files = await documentsAtPaths(tx, doc.projectId, roots, candidatePaths(links, ownPath))
  const documents = new Map(files.filter((f) => f.id !== doc.id).map((f) => [f.path, f.id]))
  return new Map(
    links.flatMap((link) => {
      const to = resolveLink(link, ownPath, documents)
      return to?.kind === 'document' && to.targetDocumentId ? [[link.href, to.targetDocumentId] as const] : []
    }),
  )
}

// ── the rebuild ─────────────────────────────────────────────────────────────

interface StoredLink {
  href: string
  kind: ResolvedLink['kind']
  repository: string | null
  repositoryId: string | null
  targetPath: string | null
  targetDocumentId: string | null
  lineFrom: number | null
  lineTo: number | null
  status: DocumentLink['status']
  checkedCommitSha: string | null
  checkedAt: Date | null
  /** RPO-11: where the check found the file of a link into a submodule. */
  submoduleRepositoryId: string | null
  submodulePath: string | null
}

const sameTarget = (a: StoredLink, b: ResolvedLink, repositoryId: string | null) =>
  a.kind === b.kind && a.repository === (b.repository ?? null) && a.repositoryId === repositoryId && a.targetPath === b.targetPath && a.targetDocumentId === b.targetDocumentId && a.lineFrom === b.lineFrom && a.lineTo === b.lineTo

/** A link worth storing at all (a place in the same document is not); the rest is decided by `resolveLink`. */
const mayStore = (href: string, referencePath: string | null) => referencePath !== null || !/^[#?]/.test(href)

export interface RebuildResult {
  /** False when the stored links were already the document's. */
  changed: boolean
  links: number
  /** Its code links (with a repository path): what a link check reads. */
  codeLinks: number
}

/**
 * Stores the links of the document's current text (see the file comment). Null for a document that is gone. With
 * `force`, the links are resolved again even when they read the same (the document's own file moved).
 */
export async function rebuildDocumentLinks(tx: OrgTx, documentId: string, opts: { force?: boolean } = {}): Promise<RebuildResult | null> {
  await tx.named('specs.design_docs.links.lock')`select pg_advisory_xact_lock(hashtextextended(${`spec-links:${documentId}`}, 0))`
  const [doc] = await tx.named('specs.design_docs.links.document')<PathDocument & { projectId: string; markdown: string; repositoryId: string | null }>`
    select d.project_id as "projectId", d.kind, d.name, d.markdown, d.export_path as "exportPath", s.slug as "specSlug",
           ${documentRepositorySql(tx)} as "repositoryId"
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.id = ${documentId} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)`
  if (!doc) return null
  const found = linksOfMarkdown(doc.markdown, doc.kind)
  // DOC-4: the items the links mention, under the same lock (they change only when the links do, but are stored apart)
  await rebuildDocumentMentions(tx, documentId, doc.projectId, found)
  // DOC-3: the component registry's blocks of the document, under the same lock
  await rebuildDocumentBlocks(tx, documentId, doc.projectId, doc.markdown)
  const existing = await tx.named('specs.design_docs.links.stored')<StoredLink>`
    select href, kind, link_repository as repository, link_repository_id as "repositoryId", target_path as "targetPath", target_document_id as "targetDocumentId",
           line_from as "lineFrom", line_to as "lineTo", status, checked_commit_sha as "checkedCommitSha", checked_at as "checkedAt",
           submodule_repository_id as "submoduleRepositoryId", submodule_path as "submodulePath"
    from spec_document_links where org_id = ${tx.orgId} and document_id = ${documentId} order by position`
  const storable = found.filter((l) => mayStore(l.href, l.referencePath))
  // earlier releases stored a reference's repository (RPO-1), or its line anchor, as a part of its path: it is resolved again
  const same = (l: FoundLink, stored: StoredLink) => {
    if (l.href !== stored.href || l.referencePath === null) return l.href === stored.href
    const { repository, anchor } = codeReferenceTarget(l.referencePath)
    return repository === stored.repository && !(anchor !== '' && stored.targetPath?.endsWith(anchor))
  }
  const unchanged = { changed: false, links: existing.length, codeLinks: existing.filter((l) => l.kind === 'code' && l.targetPath !== null).length }
  const asBefore = !opts.force && storable.length === existing.length && storable.every((l, i) => same(l, existing[i]!))
  if (asBefore && unchanged.codeLinks === 0) return unchanged

  const roots = await designRoots(tx, doc.projectId)
  const from = { ...doc, id: documentId, ownPath: ownPathOf(roots, doc, documentId), storable, existing }
  const near = await linkedNear(tx, doc.projectId, roots, [from])
  const rows = linkRowsOf(from, near)
  // #2531: earlier releases left a link to a document that came after it a code link
  if (asBefore && !rows.some((row, i) => row.kind === 'document' && existing[i]!.kind === 'code')) return unchanged
  await tx.named('specs.design_docs.links.clear')`delete from spec_document_links where org_id = ${tx.orgId} and document_id = ${documentId}`
  await insertLinks(tx, doc.projectId, rows)
  return { changed: true, links: rows.length, codeLinks: rows.filter((r) => r.kind === 'code' && r.target_path !== null).length }
}

const ownPathOf = (roots: DesignRoots, doc: PathDocument, documentId: string) => documentFilePath(roots, doc) ?? `${DEFAULT_STEERING_ROOT}/${documentId}.md`

/** A document whose links are stored. */
interface Linking {
  id: string
  /** The connected repository that its file is in. */
  repositoryId: string | null
  ownPath: string
  storable: readonly FoundLink[]
  existing: readonly StoredLink[]
}

/** What links can lead to: the project's documents whose files are at the paths that the texts name, and the repositories that they name. */
interface LinkedNear {
  files: ReadonlyArray<{ id: string; path: string; repositoryId: string | null }>
  connections: ReadonlyMap<string, string>
}

async function linkedNear(tx: OrgTx, projectId: string, roots: DesignRoots, documents: readonly Linking[]): Promise<LinkedNear> {
  const named = documents.flatMap((d) => namedTargets(d.storable))
  const connections = await connectionsByName(tx, projectId, named.map((n) => n.repository))
  const files = await documentsAtPaths(tx, projectId, roots, [...new Set([...documents.flatMap((d) => candidatePaths(d.storable, d.ownPath)), ...named.flatMap((n) => n.paths)])])
  return { files, connections }
}

/** The rows of the document's links, in the order of its text. */
function linkRowsOf({ id: documentId, repositoryId: ownRepositoryId, ownPath, storable, existing }: Linking, near: LinkedNear) {
  const before = new Map(existing.map((l) => [l.href, l]))
  const connections = new Map(near.connections)
  // a repository renamed on its host keeps the links that name it the old way: they were stored with its connection
  for (const l of existing) if (l.repository !== null && l.repositoryId !== null && !connections.has(l.repository.toLowerCase())) connections.set(l.repository.toLowerCase(), l.repositoryId)
  const documents = new Map<string, string>()
  const named = namedTargets(storable)
  const wanted = new Set(candidatePaths(storable, ownPath))
  const files = near.files.filter((f) => f.id !== documentId && (wanted.has(f.path) || named.some((n) => n.paths.includes(f.path))))
  for (const f of files) if (wanted.has(f.path)) documents.set(f.path, f.id)
  // two documents can have the same path in two repositories: the one in the document's own repository is meant
  for (const f of files) if (wanted.has(f.path) && f.repositoryId === ownRepositoryId) documents.set(f.path, f.id)
  documents.delete(ownPath)
  for (const n of named) {
    const connection = connections.get(n.repository.toLowerCase())
    if (!connection) continue
    for (const f of files) if (f.repositoryId === connection && n.paths.includes(f.path)) documents.set(repositoryFileKey(n.repository, f.path), f.id)
  }
  // a document that got another name, and one that has the name by now: a link that is there already stays with the one it was written for
  const isStillThere = (old: StoredLink | undefined, l: ResolvedLink) => old?.targetDocumentId && l.kind === 'document' && old.targetPath === l.targetPath && files.some((f) => f.id === old.targetDocumentId && f.path === l.targetPath)
  return storable
    .map((l) => resolveLink(l, ownPath, documents))
    .filter((l): l is ResolvedLink => l !== null)
    .map((l) => (isStillThere(before.get(l.href), l) ? { ...l, targetDocumentId: before.get(l.href)!.targetDocumentId } : l))
    .map((l, position) => {
      const old = before.get(l.href)
      const repositoryId = l.repository === undefined ? null : (connections.get(l.repository.toLowerCase()) ?? null)
      const keep = old !== undefined && sameTarget(old, l, repositoryId) && l.kind !== 'document' && l.status !== 'outside_repo'
      return {
        id: Bun.randomUUIDv7(),
        document_id: documentId,
        position,
        kind: l.kind,
        href: l.href,
        link_repository: l.repository ?? null,
        link_repository_id: repositoryId,
        target_path: l.targetPath,
        target_document_id: l.targetDocumentId,
        line_from: l.lineFrom,
        line_to: l.lineTo,
        status: keep ? old.status : l.status,
        checked_commit_sha: keep ? old.checkedCommitSha : null,
        checked_at: keep ? iso(old.checkedAt) : null,
        submodule_repository_id: keep ? old.submoduleRepositoryId : null,
        submodule_path: keep && old.submoduleRepositoryId ? old.submodulePath : null,
      }
    })
}

async function insertLinks(tx: OrgTx, projectId: string, rows: ReadonlyArray<ReturnType<typeof linkRowsOf>[number]>): Promise<void> {
  if (rows.length === 0) return
  await tx.named('specs.design_docs.links.insert')`
    insert into spec_document_links (id, org_id, project_id, document_id, position, kind, href, link_repository, link_repository_id, target_path, target_document_id, line_from, line_to, status, checked_commit_sha, checked_at,
      submodule_repository_id, submodule_path)
    select r.id, ${tx.orgId}, ${projectId}, r.document_id, r.position, r.kind, r.href, r.link_repository, r.link_repository_id, r.target_path, r.target_document_id, r.line_from, r.line_to, r.status, r.checked_commit_sha, r.checked_at,
      r.submodule_repository_id, r.submodule_path
    from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as r(id uuid, document_id uuid, position int, kind text, href text, link_repository text, link_repository_id uuid, target_path text, target_document_id uuid, line_from int, line_to int, status text, checked_commit_sha text, checked_at timestamptz,
      submodule_repository_id uuid, submodule_path text)`
}

/**
 * BIG-1: `rebuildDocumentLinks` for documents that this transaction made: their links, mentions and design blocks, for hundreds of them in as
 * many statements as for one. Nobody else has them yet, so none is locked, and nothing of them is stored.
 */
export async function storeLinksOfNew(tx: OrgTx, projectId: string, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return
  const documents = await tx.named('specs.design_docs.links.new_documents')<PathDocument & { id: string; markdown: string; repositoryId: string | null }>`
    select d.id, d.kind, d.name, d.markdown, d.export_path as "exportPath", s.slug as "specSlug", ${documentRepositorySql(tx)} as "repositoryId"
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.id = any(${`{${ids.join(',')}}`}::uuid[]) and d.deleted_at is null`
  const found = new Map(documents.map((d) => [d.id, linksOfMarkdown(d.markdown, d.kind)]))
  await storeMentionsOfNew(tx, projectId, found)
  await storeBlocksOfNew(tx, projectId, documents)
  const roots = await designRoots(tx, projectId)
  const linking = documents.flatMap((d): Linking[] => {
    const storable = found.get(d.id)!.filter((l) => mayStore(l.href, l.referencePath))
    return storable.length > 0 ? [{ id: d.id, repositoryId: d.repositoryId, ownPath: ownPathOf(roots, d, d.id), storable, existing: [] }] : []
  })
  if (linking.length === 0) return
  const near = await linkedNear(tx, projectId, roots, linking)
  await insertLinks(tx, projectId, linking.flatMap((d) => linkRowsOf(d, near)))
}

const arrivalsOf = (projectId: string) => `spec-links-arrivals:${projectId}`

/**
 * Waits until every document that arrives at this moment is there. A page whose links are stored while a document is made sees nothing of
 * that document, nor does the document of the links: whoever stored links looks at them again after this, in another transaction (index.ts).
 */
export async function documentsThatArriveAreThere(tx: OrgTx, projectId: string): Promise<void> {
  await tx.named('specs.design_docs.links.arrived')`select pg_advisory_xact_lock(hashtextextended(${arrivalsOf(projectId)}, 0))`
}

/**
 * The project's links to `path` become document links to `documentId` (its file is now there). A link that names a
 * repository, only when the document's file is in that repository; one without, unless it already points at another
 * document of the same path in its own document's repository. A link that leads to a document which is there, in the
 * same repository, stays with it: that one had the name before (#1865), and the link was written for it.
 */
export async function documentAtPath(tx: OrgTx, projectId: string, path: string, documentId: string): Promise<void> {
  await tx.named('specs.design_docs.links.arriving')`select pg_advisory_xact_lock_shared(hashtextextended(${arrivalsOf(projectId)}, 0))`
  const repositoryId = (await documentRepositoryOf(tx, documentId))?.repositoryId ?? null
  await tx.named('specs.design_docs.links.target_arrived')`
    update spec_document_links l set kind = 'document', target_document_id = ${documentId}, status = 'ok', checked_commit_sha = null, checked_at = null
    from spec_documents d
    where l.org_id = ${tx.orgId} and l.project_id = ${projectId} and l.target_path = ${path} and l.kind <> 'external' and l.document_id <> ${documentId}
      and d.org_id = l.org_id and d.id = l.document_id
      and (l.link_repository_id = ${repositoryId}::uuid
           or (l.link_repository is null and (l.target_document_id is null or ${documentRepositorySql(tx)} is not distinct from ${repositoryId}::uuid)))
      and not exists (
        select 1 from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
        where d.org_id = l.org_id and d.id = l.target_document_id and d.id <> ${documentId} and d.deleted_at is null and s.deleted_at is null
          and ${documentRepositorySql(tx)} is not distinct from ${repositoryId}::uuid)`
}

/**
 * A document of any kind is there now: somebody made it, gave it another name, or brought it back. The links of the project's other
 * documents to its file lead to it, also those to a name that it had before.
 */
export async function documentArrived(tx: OrgTx, projectId: string, documentId: string): Promise<void> {
  const files = await tx.named('specs.design_docs.files_of_document')<{ path: string }>`
    select path from (${filesOfDocuments(tx, projectId, await designRoots(tx, projectId))}) docs where id = ${documentId} and path is not null order by "isFormer"`
  for (const { path } of files) await documentAtPath(tx, projectId, path, documentId)
}

/** BIG-1: the same for many documents that this transaction made, each with the path of its file. */
export async function documentsAtTheirPaths(tx: OrgTx, projectId: string, places: ReadonlyArray<{ id: string; path: string }>): Promise<void> {
  if (places.length === 0) return
  await tx.named('specs.design_docs.links.targets_arrived')`
    update spec_document_links l set kind = 'document', target_document_id = n.id, status = 'ok', checked_commit_sha = null, checked_at = null
    from spec_documents d, (
      select r.id, r.path, (select ${documentRepositorySql(tx)} from spec_documents d where d.org_id = ${tx.orgId} and d.id = r.id) as repository_id
      from jsonb_to_recordset((${{ v: places }}::jsonb) -> 'v') as r(id uuid, path text)
    ) n
    where l.org_id = ${tx.orgId} and l.project_id = ${projectId} and l.target_path = n.path and l.kind <> 'external' and l.document_id <> n.id
      and d.org_id = l.org_id and d.id = l.document_id
      and (l.link_repository_id = n.repository_id
           or (l.link_repository is null and (l.target_document_id is null or ${documentRepositorySql(tx)} is not distinct from n.repository_id)))`
}

/**
 * Documents that this transaction made, of a new spec or of the project: the links, mentions and design blocks of the text that they start with
 * are known at once, a look at their links into the repository is queued, and the links of the project's other documents to them lead there.
 */
export async function documentsMade(tx: OrgTx, projectId: string, ids: readonly string[], now: number): Promise<void> {
  await storeLinksOfNew(tx, projectId, ids)
  const withCode = await tx.named('specs.design_docs.links.code_of_new')<{ id: string }>`
    select distinct document_id as id from spec_document_links where org_id = ${tx.orgId} and document_id = any(${`{${ids.join(',')}}`}::uuid[]) and kind = 'code' and target_path is not null`
  for (const { id } of withCode) await IN_TX.enqueue(linkCheckJob(id, now, 'revision'), tx)
  for (const id of ids) await documentArrived(tx, projectId, id)
}

/** The links to `documentId` become code links again (it was deleted, or its file moved). */
export async function documentLeft(tx: OrgTx, documentId: string): Promise<void> {
  await tx.named('specs.design_docs.links.target_left')`
    update spec_document_links set kind = 'code', target_document_id = null, status = 'unchecked', checked_commit_sha = null, checked_at = null
    where org_id = ${tx.orgId} and target_document_id = ${documentId}`
}

/**
 * RPO-1: the project was connected to a repository: the links that name it are resolved again, so they point into it.
 * RPO-11: a link that could not be decided before may lead into a submodule that is this repository. Returns the documents
 * that have code links to check now.
 */
export async function repositoryConnected(tx: OrgTx, projectId: string, connectionId: string): Promise<string[]> {
  const documents = await tx.named('specs.design_docs.links.naming')<{ id: string }>`
    select distinct l.document_id as id
    from spec_project_repositories c
    join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    join spec_document_links l on l.org_id = c.org_id and l.project_id = c.project_id and l.link_repository is not null and l.link_repository_id is null
      and lower(l.link_repository) = lower(r.full_name)
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.id = ${connectionId}
    order by l.document_id`
  const out: string[] = []
  for (const { id } of documents) if ((await rebuildDocumentLinks(tx, id, { force: true }))?.codeLinks) out.push(id)
  const undecided = await tx.named('specs.design_docs.links.undecided')<{ id: string }>`
    select distinct l.document_id as id
    from spec_document_links l join spec_documents d on d.org_id = l.org_id and d.id = l.document_id and d.deleted_at is null
    where l.org_id = ${tx.orgId} and l.project_id = ${projectId} and l.kind = 'code' and l.status = 'unchecked' and l.checked_at is not null and l.target_path is not null
    order by l.document_id`
  return [...new Set([...out, ...undecided.map((d) => d.id)])]
}

/**
 * RPO-1: the project is about to be disconnected from a repository: the links that name it are not checked any more, nor
 * are those into a submodule whose files were read there (RPO-11).
 */
export async function repositoryLeft(tx: OrgTx, projectId: string, connectionId: string): Promise<void> {
  await tx.named('specs.design_docs.links.repository_left')`
    update spec_document_links set link_repository_id = null, kind = 'code', target_document_id = null, checked_commit_sha = null, checked_at = null,
      status = case when status = 'outside_repo' then status else 'unchecked' end
    where org_id = ${tx.orgId} and project_id = ${projectId} and link_repository_id = ${connectionId}`
  await tx.named('specs.design_docs.links.submodule_left')`
    update spec_document_links set submodule_repository_id = null, submodule_path = null, status = 'unchecked', checked_commit_sha = null, checked_at = null
    where org_id = ${tx.orgId} and project_id = ${projectId} and submodule_repository_id = ${connectionId}`
}

// ── reads ───────────────────────────────────────────────────────────────────

/** `LINK_CHECK_JOB` of jobs.ts (not imported: jobs.ts imports link-check.ts, which imports this file). */
const LINK_CHECK_JOB = 'specs.links.check'

/**
 * The connected repository a document's code links point into (`spec_project_repositories.id`): a system design
 * document's own, else the project's first connected one; null while none is connected.
 */
export async function documentRepositoryOf(tx: OrgTx, documentId: string): Promise<{ projectId: string; repositoryId: string | null } | null> {
  const [doc] = await tx.named('specs.design_docs.document_repository')<{ projectId: string; repositoryId: string | null }>`
    select d.project_id as "projectId", ${documentRepositorySql(tx)} as "repositoryId"
    from spec_documents d
    where d.org_id = ${tx.orgId} and d.id = ${documentId} and d.deleted_at is null`
  return doc ?? null
}

/** RPO-2.1: whether a code link of the document points into a repository of a connection (GitLab, Azure DevOps) or an import, whose check does not need GitHub's App. */
export async function linksOutsideGitHub(tx: OrgTx, documentId: string): Promise<boolean> {
  const rows = await tx.named('specs.design_docs.links_outside_github')`
    select 1 from spec_documents d
    where d.org_id = ${tx.orgId} and d.id = ${documentId} and exists (
      select 1 from spec_document_links l
      join spec_project_repositories c on c.org_id = l.org_id and c.id = ${linkRepositorySql(tx)}
      join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
      where l.org_id = d.org_id and l.document_id = d.id and l.kind = 'code' and l.target_path is not null and r.provider in ('gitlab', 'azure_devops', 'bitbucket', 'import'))`
  return rows.length > 0
}

/** RPO-1: the last check against each other repository the document's links name, by its name; none without such links. */
async function otherChecksOf(tx: OrgTx, documentId: string): Promise<{ checks: RepositoryLinkCheck[]; next: Date[] }> {
  const rows = await tx.named('specs.design_docs.link_repository_checks')<CheckRow & { repositoryId: string; fullName: string; provider: SpecsRepositoryProvider }>`
    select c.repository_id as "repositoryId", g.full_name as "fullName", g.provider, c.commit_sha as "commitSha", c.checked_at as "checkedAt", c.attempted_at as "attemptedAt",
           c.next_check_at as "nextCheckAt", c.error
    from spec_document_link_repository_checks c
    join spec_project_repositories p on p.org_id = c.org_id and p.id = c.repository_id
    join repositories g on g.org_id = p.org_id and g.id = p.git_repository_id
    where c.org_id = ${tx.orgId} and c.document_id = ${documentId}
    order by ${nameOrder(tx, tx.fragment`g.full_name`)}, c.repository_id
    limit ${DESIGN_DOC_LIMITS.linksStored}`
  return {
    checks: rows.map((r) => ({
      repositoryId: r.repositoryId,
      fullName: r.fullName,
      ...(r.provider === 'github' ? {} : { provider: r.provider }),
      checkedAt: iso(r.checkedAt),
      commitSha: r.commitSha,
      attemptedAt: iso(r.attemptedAt),
      error: r.error as RepositoryLinkCheck['error'],
    })),
    next: rows.flatMap((r) => (r.nextCheckAt ? [r.nextCheckAt] : [])),
  }
}

const NO_CHECK: Omit<LinkCheckState, 'paused'> = { repositoryId: null, checkedAt: null, commitSha: null, attemptedAt: null, nextCheckAt: null, error: null }

interface CheckRow {
  repositoryId: string | null
  commitSha: string | null
  checkedAt: Date | null
  attemptedAt: Date | null
  nextCheckAt: Date | null
  error: string | null
}

/**
 * The last check of a document's links (no row before the first one), and when the next one runs: the earliest
 * queued or running `specs.links.check` job of the document (a revision's, at the end of its minute; "Check again"'s;
 * or a retry's), so a page can read the links again once it has run.
 */
export async function linkCheckOf(tx: OrgTx, documentId: string): Promise<Omit<LinkCheckState, 'paused'>> {
  const [row] = await tx.named('specs.design_docs.link_check')<CheckRow & { provider: SpecsRepositoryProvider | null }>`
    select c.repository_id as "repositoryId", c.commit_sha as "commitSha", c.checked_at as "checkedAt", c.attempted_at as "attemptedAt", c.next_check_at as "nextCheckAt", c.error,
           (select g.provider from spec_project_repositories p join repositories g on g.org_id = p.org_id and g.id = p.git_repository_id
            where p.org_id = c.org_id and p.id = c.repository_id) as provider
    from spec_document_link_checks c where c.org_id = ${tx.orgId} and c.document_id = ${documentId}`
  // few jobs are queued or running at once: the status index finds them
  const [queued] = await tx.named('specs.design_docs.link_check_queued')<{ runAt: Date | null }>`
    select min(run_at) as "runAt" from jobs
    where org_id = ${tx.orgId} and status in ('queued', 'running') and kind = ${LINK_CHECK_JOB} and payload->>'documentId' = ${documentId}`
  const others = await otherChecksOf(tx, documentId)
  const next = [row?.nextCheckAt, queued?.runAt, ...others.next].filter((d): d is Date => d instanceof Date).sort((a, b) => a.getTime() - b.getTime())[0] ?? null
  if (!row) return { ...NO_CHECK, nextCheckAt: iso(next) }
  return {
    repositoryId: row.repositoryId,
    ...(row.provider && row.provider !== 'github' ? { provider: row.provider } : {}),
    commitSha: row.commitSha,
    checkedAt: iso(row.checkedAt),
    attemptedAt: iso(row.attemptedAt),
    nextCheckAt: iso(next),
    error: row.error as LinkCheckState['error'],
    ...(others.checks.length > 0 ? { others: others.checks } : {}),
  }
}

interface LinkListRow extends Omit<DocumentLink, 'checkedAt' | 'repository' | 'closed' | 'url' | 'document'> {
  checkedAt: Date | null
  repository: string | null
  repositoryId: string | null
  closed: boolean
  /** The repository its file is in, and the file's path there (a submodule's own: RPO-11). */
  provider: string | null
  htmlUrl: string | null
  defaultBranch: string | null
  filePath: string | null
  inSubmodule: boolean
  /** RPO-10: the document describes a release. */
  aboutRelease: boolean
  documentKind: SpecDocumentKind | null
  documentName: string | null
  documentSpec: string | null
}

/** What {@link codeLinkUrl} reads of a link. */
export type CodeLinkPlace = Pick<LinkListRow, 'kind' | 'href' | 'status' | 'aboutRelease' | 'inSubmodule' | 'checkedCommitSha' | 'filePath' | 'provider' | 'htmlUrl' | 'defaultBranch' | 'lineFrom' | 'lineTo'> & { checkedAt: Date | string | null }

/**
 * Where a code link opens on its repository's host. Found: at the commit the check read (a submodule's file is at another
 * commit, which is not kept: its default branch). Not checked yet: on the default branch, but for a document about a release, whose
 * code is another. A link whose file was not found, or that a check could say nothing of, opens nothing.
 */
export function codeLinkUrl(l: CodeLinkPlace): string | null {
  if (l.kind !== 'code' || !l.filePath) return null
  const found = l.status === 'ok'
  if (!found && (l.status !== 'unchecked' || l.checkedAt !== null || l.aboutRelease)) return null
  const commit = found && !l.inSubmodule ? l.checkedCommitSha : null
  if (commit && l.href.startsWith('#[[folder:')) return folderPage(l, { path: l.filePath, commit })
  return filePage(l, { path: l.filePath, commit, branch: l.defaultBranch, from: l.lineFrom, to: l.lineTo })
}

/**
 * A document's stored links, in order, each with where it opens (`url`, `document`); one that names a repository (RPO-1) with it.
 * A link to a document outside the part of the project that the transaction's person sees (SGN-7) is `closed`: which document it
 * is stays unsaid.
 */
export async function documentLinks(tx: OrgTx, documentId: string): Promise<DocumentLink[]> {
  const rows = await tx.named('specs.design_docs.links.list')<LinkListRow>`
    select l.id, l.kind, l.href, l.link_repository as repository, l.link_repository_id as "repositoryId", l.target_path as "targetPath", l.target_document_id as "targetDocumentId", l.line_from as "lineFrom",
           l.line_to as "lineTo", l.status, l.checked_commit_sha as "checkedCommitSha", l.checked_at as "checkedAt", l.target_document_id is not null and t.id is null as closed,
           r.provider, ${repositoryUrlSql(tx)} as "htmlUrl", r.default_branch as "defaultBranch", ${linkFilePathSql(tx)} as "filePath", l.submodule_repository_id is not null as "inSubmodule",
           d.code_release_id is not null as "aboutRelease", t.kind as "documentKind", t.name as "documentName", s.slug as "documentSpec"
    from spec_document_links l
    join spec_documents d on d.org_id = l.org_id and d.id = l.document_id
    left join spec_documents t on t.org_id = l.org_id and t.id = l.target_document_id
    left join specs s on s.org_id = t.org_id and s.id = t.spec_id
    left join spec_project_repositories c on l.kind = 'code' and c.org_id = l.org_id and c.id = ${linkFileRepositorySql(tx)}
    left join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where l.org_id = ${tx.orgId} and l.document_id = ${documentId}
    order by l.position limit ${DESIGN_DOC_LIMITS.linksStored}`
  return rows.map((l) => {
    const url = codeLinkUrl(l)
    return {
      id: l.id,
      kind: l.kind,
      href: l.href,
      targetPath: l.closed ? null : l.targetPath,
      targetDocumentId: l.closed ? null : l.targetDocumentId,
      lineFrom: l.lineFrom,
      lineTo: l.lineTo,
      status: l.status,
      checkedCommitSha: l.checkedCommitSha,
      checkedAt: iso(l.checkedAt),
      ...(l.repository === null ? {} : { repository: { name: l.repository, id: l.repositoryId } }),
      ...(l.closed ? { closed: true as const } : {}),
      ...(url ? { url } : {}),
      ...(l.documentKind ? { document: { kind: l.documentKind, name: l.documentName, specSlug: l.documentSpec } } : {}),
    }
  })
}

type DesignRow = Omit<DesignDocumentSummary, 'links' | 'checkedAt' | 'createdAt' | 'updatedAt' | 'decision' | 'release' | 'featureId' | 'featureTitle'> &
  DocumentLinkCounts & { checkedAt: Date | null; createdAt: Date; updatedAt: Date; releaseId: string | null; releaseName: string | null; releaseDeleted: boolean; featureId: string | null; featureTitle: string | null }

/** The project's live system design documents (of one scope), overview first and decisions last in date order, with their link counts. */
export async function listDesignDocs(tx: OrgTx, projectId: string, scope?: DesignScope): Promise<DesignDocumentSummary[]> {
  const rows = await tx.named('specs.design_docs.list')<DesignRow & { markdown: string | null }>`
    select d.id, d.project_id as "projectId", d.name, d.title, coalesce(d.design_scope, 'overview') as scope,
           d.design_category_id as "categoryId", g.name as "categoryName", f.id as "featureId", left(f.title, 200) as "featureTitle",
           case when d.design_scope = 'decision' then d.markdown end as markdown,
           coalesce(d.export_path, coalesce(r.steering_root, ${DEFAULT_STEERING_ROOT}) || '/design-' || d.name || '.md') as "exportPath",
           d.repository_id as "repositoryId", d.revision::float8 as revision, c.checked_at as "checkedAt", d.created_at as "createdAt", d.updated_at as "updatedAt",
           rel.id as "releaseId", rel.name as "releaseName", rel.deleted_at is not null as "releaseDeleted",
           coalesce(l.code, 0)::int as code, coalesce(l.document, 0)::int as document, coalesce(l.external, 0)::int as external,
           coalesce(l.ok, 0)::int as ok, coalesce(l.missing, 0)::int as missing, coalesce(l.outside, 0)::int as "outsideRepo", coalesce(l.unchecked, 0)::int as unchecked
    from spec_documents d
    left join spec_project_repositories r on r.org_id = d.org_id and r.id = d.repository_id
    left join spec_design_categories g on g.org_id = d.org_id and g.id = d.design_category_id
    -- each by its id: right after an import, before PostgreSQL counted the rows, it read every document for each design
    left join lateral (select i.id, i.title from spec_documents i where i.org_id = d.org_id and i.id = d.design_feature_id and i.deleted_at is null offset 0) f on true
    left join spec_document_link_checks c on c.org_id = d.org_id and c.document_id = d.id
    left join spec_releases rel on rel.org_id = d.org_id and rel.id = d.code_release_id
    left join lateral (
      select count(*) filter (where kind = 'code') as code, count(*) filter (where kind = 'document') as document, count(*) filter (where kind = 'external') as external,
             count(*) filter (where kind <> 'external' and status = 'ok') as ok, count(*) filter (where kind <> 'external' and status = 'missing') as missing,
             count(*) filter (where kind <> 'external' and status = 'outside_repo') as outside, count(*) filter (where kind <> 'external' and status = 'unchecked') as unchecked
      from spec_document_links where org_id = d.org_id and document_id = d.id
    ) l on true
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.spec_id is null and d.kind = 'system_design' and d.deleted_at is null and d.retired_at is null
      and (${scope ?? null}::text is null or coalesce(d.design_scope, 'overview') = ${scope ?? null}::text)
    order by case coalesce(d.design_scope, 'overview') when 'overview' then 0 when 'service' then 1 when 'module' then 2 when 'category' then 3 when 'feature' then 4 else 5 end,
             ${nameOrder(tx, tx.fragment`g.name`)}, ${nameOrder(tx, tx.fragment`d.title`)}, d.name, d.id
    limit 1000`
  const out = rows.map(({ code, document, external, ok, missing, outsideRepo, unchecked, checkedAt, createdAt, updatedAt, markdown, releaseId, releaseName, releaseDeleted, featureId, featureTitle, ...d }) => ({
    ...d,
    // MAP-4
    ...(featureId ? { featureId, featureTitle: featureTitle ?? '' } : {}),
    // RPO-10
    ...(releaseId ? { release: { id: releaseId, name: releaseName ?? '', deleted: releaseDeleted } } : {}),
    // DOC-3's decision log: the status and date its text says now
    decision: d.scope === 'decision' ? decisionFieldsOf(markdown ?? '') : null,
    links: { code, document, external, ok, missing, outsideRepo, unchecked },
    checkedAt: iso(checkedAt),
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
  }))
  // decisions in date order (one without a date by the day it was created), the oldest first
  const dayOf = (d: DesignDocumentSummary) => d.decision?.date ?? d.createdAt.slice(0, 10)
  const decisions = out.filter((d) => d.scope === 'decision').sort((a, b) => dayOf(a).localeCompare(dayOf(b)) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  return [...out.filter((d) => d.scope !== 'decision'), ...decisions]
}

/**
 * The live documents of the same project whose links point at this one, by id or at its file's path ("Linked from"),
 * project documents first, then by spec; at most 500, each with up to 20 of its links to here. Null for a document
 * that is gone.
 */
export async function backlinksOf(tx: OrgTx, documentId: string): Promise<Backlink[] | null> {
  const [doc] = await tx.named('specs.design_docs.backlinks.document')<PathDocument & { projectId: string }>`
    select d.project_id as "projectId", d.kind, d.name, d.export_path as "exportPath", s.slug as "specSlug"
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.id = ${documentId} and d.deleted_at is null`
  if (!doc) return null
  const path = documentFilePath(await designRoots(tx, doc.projectId), doc)
  // a link that names a repository is to this document only when the document's file is in that repository
  const repositoryId = (await documentRepositoryOf(tx, documentId))?.repositoryId ?? null
  const rows = await tx.named('specs.design_docs.backlinks')<{
    documentId: string
    kind: SpecDocumentKind
    title: string
    name: string | null
    specId: string | null
    specSlug: string | null
    specTitle: string | null
    href: string
    lineFrom: number | null
    lineTo: number | null
  }>`
    select l.document_id as "documentId", d.kind, d.title, d.name, d.spec_id as "specId", s.slug as "specSlug", s.title as "specTitle", l.href, l.line_from as "lineFrom", l.line_to as "lineTo"
    from spec_document_links l
    join spec_documents d on d.org_id = l.org_id and d.id = l.document_id and d.deleted_at is null
    left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where l.org_id = ${tx.orgId} and l.project_id = ${doc.projectId} and l.document_id <> ${documentId}
      and (l.target_document_id = ${documentId}
           or (l.target_document_id is null and l.kind <> 'external' and ${path}::text is not null and l.target_path = ${path}::text
               and (l.link_repository is null or l.link_repository_id = ${repositoryId}::uuid)))
      and (d.spec_id is null or s.deleted_at is null)
    order by (d.spec_id is not null), s.slug, d.kind, d.name, d.id, l.position
    limit ${DESIGN_DOC_LIMITS.backlinks * DESIGN_DOC_LIMITS.backlinkHrefs}`
  const out = new Map<string, Backlink>()
  for (const r of rows) {
    let b = out.get(r.documentId)
    if (!b) {
      if (out.size >= DESIGN_DOC_LIMITS.backlinks) break
      b = { documentId: r.documentId, kind: r.kind, title: r.title, name: r.name, specId: r.specId, specSlug: r.specSlug, specTitle: r.specTitle, links: [] }
      out.set(r.documentId, b)
    }
    if (b.links.length < DESIGN_DOC_LIMITS.backlinkHrefs) b.links.push({ href: r.href, lineFrom: r.lineFrom, lineTo: r.lineTo })
  }
  return [...out.values()]
}
