/**
 * SYNC-1.1: the documents whose code links point at given files, or at folders those files are in, from the links
 * SPC-09 stores (`spec_document_links`, rebuilt after each revision). Two callers:
 *
 * - the MCP tool `list_linked_documents` (mcp/tools/list-linked-documents.ts), which then keeps the documents the person may
 *   read and names, per document, the links that matched and the paths they cover;
 * - the short cut of a code push trigger with `linkedFilesOnly` (automations/triggers/code-push.ts): a push whose
 *   changed files no document links, and no rule's evidence lies in (RUL-1.2), ends skipped `no_linked_documents`
 *   before its action starts.
 *
 * A link matches a path when its target is the path (`file`) or a folder above it (`folder`: `src/api` covers
 * `src/api/limits.ts` and `src/api/v2/rate.ts`, never `src/apiary.ts`). Only `code` links with a target count: not
 * links to other documents, outside addresses or paths outside the repository. A document is counted only when it is
 * live (not deleted, nor its spec), describes the project as it is today (RPO-10: a document about a release does not go out
 * of date when the default branch moves; RPO-14: a push to the branch of a release asks for its documents too, `releaseIds`) and, with a repository, when the link points into that repository (RPO-1,
 * link-repository.ts: the one the link names, else the document's own: a system design document's repository, or the
 * project's first connected one), as SPC-09's link check reads it. A link into a submodule points into the submodule's own
 * repository (RPO-11), and is given with that repository's name and the path there; a path asked for as it is written in
 * the repository that has the submodule finds it too. The query looks up each path and the folders above
 * it by the links' target index, so it does not read every link of the project.
 */
import type { OrgTx } from '@nexgile/db'
import type { DocumentLinkStatus } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { anyEvidenceTouched } from '../rule-evidence/touched.ts'
import { linkFilePathSql, linkFileRepositorySql, linkRepositorySql } from './link-repository.ts'

/**
 * A path as the links store targets: from the repository root, without a leading `/` or `./`, without empty or `.`
 * segments. Null for an empty path or one that climbs (`..`). Pure.
 */
export function normaliseRepoPath(path: string): string | null {
  const segments: string[] = []
  for (const s of path.split('/')) {
    if (s === '' || s === '.') continue
    if (s === '..') return null
    segments.push(s)
  }
  return segments.length > 0 ? segments.join('/') : null
}

/** Whether a link to `target` covers `path`: the file itself, a folder above it (`''` is the whole repository), or neither. Pure. */
export function linkCovers(target: string, path: string): 'file' | 'folder' | null {
  if (path === target) return 'file'
  return target === '' || path.startsWith(`${target}/`) ? 'folder' : null
}

/** The targets a link may have to cover `path`: the path and each folder above it (`a/b/c.ts`, `a/b`, `a`). Pure. */
export function targetsCovering(path: string): string[] {
  const out = [path]
  for (let i = path.lastIndexOf('/'); i > 0; i = path.lastIndexOf('/', i - 1)) out.push(path.slice(0, i))
  return out
}

/** One link that covers one or more of the paths. */
export interface CoveringLink {
  documentId: string
  kind: SpecDocumentKind
  title: string
  specSlug: string | null
  specTitle: string | null
  /** RPO-14: the release the document describes; null for one about the project as it is today. */
  releaseId: string | null
  /** The path in the repository the link's file is in; empty for a link to the whole folder of a submodule (RPO-11). */
  target: string
  /** RPO-1: the repository the link names, as written, or the one of the submodule it leads into; none for a link into the document's own repository. */
  repository?: string | null
  lineFrom: number | null
  lineTo: number | null
  status: DocumentLinkStatus
}

/** The links store targets of at most this many characters (`spec_document_links.target_path`). */
const TARGET_CHARS = 400

/** The name of the repository that the submodule is, which a link leads into. */
const submoduleNameSql = (tx: OrgTx) => tx.fragment`
  (select g.full_name from spec_project_repositories p join repositories g on g.org_id = p.org_id and g.id = p.git_repository_id
   where p.org_id = l.org_id and p.id = l.submodule_repository_id)`

export interface LinkQuery {
  projectId: string
  repositoryId: string | null
  paths: readonly string[]
  /** RPO-14: also documents that describe one of these releases. */
  releaseIds?: readonly string[]
}

/** The documents about the project as it is today, and those about these releases. */
export const documentsOf = (tx: OrgTx, releaseIds: readonly string[] = []) =>
  releaseIds.length === 0
    ? tx.fragment`d.code_release_id is null and d.retired_at is null`
    : tx.fragment`((d.code_release_id is null and d.retired_at is null) or d.code_release_id = any(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify([...releaseIds])}::text::jsonb))))`

/**
 * The code links of the project's live documents that cover any of `paths` (normalised first; ones that are not
 * paths are left out), in the order a document list reads (project documents first, then by spec, kind and name; a
 * document's links in their own order). With `repositoryId` (`spec_project_repositories.id`), only links that point
 * into it. Read in the caller's transaction, so row-level security keeps it to its organisation.
 */
export async function linksCovering(tx: OrgTx, o: LinkQuery): Promise<CoveringLink[]> {
  const targets = new Set<string>()
  for (const p of o.paths) {
    const path = normaliseRepoPath(p)
    if (!path) continue
    for (const t of targetsCovering(path)) if (t.length <= TARGET_CHARS) targets.add(t)
  }
  if (targets.size === 0) return []
  const wanted = tx.fragment`(select jsonb_array_elements_text((${{ targets: [...targets] }}::jsonb) -> 'targets'))`
  return tx.named('specs.design_docs.links_covering')<CoveringLink>`
    select l.document_id as "documentId", d.kind, d.title, s.slug as "specSlug", s.title as "specTitle", d.code_release_id as "releaseId",
           case when m.written then l.target_path else l.submodule_path end as target,
           case when m.written then l.link_repository else ${submoduleNameSql(tx)} end as repository,
           l.line_from as "lineFrom", l.line_to as "lineTo", l.status
    from spec_document_links l
    join spec_documents d on d.org_id = l.org_id and d.id = l.document_id and d.deleted_at is null and ${documentsOf(tx, o.releaseIds)}
    left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    cross join lateral (
      select l.target_path in ${wanted} and (${o.repositoryId}::uuid is null or ${linkRepositorySql(tx)} = ${o.repositoryId}::uuid) as written,
             l.submodule_repository_id is not null and (l.submodule_path = '' or l.submodule_path in ${wanted})
               and (${o.repositoryId}::uuid is null or l.submodule_repository_id = ${o.repositoryId}::uuid) as inside
    ) m
    where l.org_id = ${tx.orgId} and l.project_id = ${o.projectId} and l.kind = 'code'
      and (l.target_path in ${wanted} or l.submodule_repository_id is not null)
      and (d.spec_id is null or s.deleted_at is null)
      and (m.written or m.inside)
    order by (d.spec_id is not null), s.slug, d.kind, d.name, d.id, l.position`
}

/**
 * SYNC-1.2: every code link of the project's live documents (with a target in the repository), in the order
 * `linksCovering` gives, at most `limit` links. With `repositoryId`, only links that point into it.
 * The first run of Detect code drift reads it to check every document with code links.
 */
export async function allCodeLinks(tx: OrgTx, o: { projectId: string; repositoryId: string | null; limit: number }): Promise<CoveringLink[]> {
  return tx.named('specs.design_docs.all_code_links')<CoveringLink>`
    select l.document_id as "documentId", d.kind, d.title, s.slug as "specSlug", s.title as "specTitle", d.code_release_id as "releaseId",
           ${linkFilePathSql(tx)} as target, case when l.submodule_repository_id is null then l.link_repository else ${submoduleNameSql(tx)} end as repository, l.line_from as "lineFrom", l.line_to as "lineTo", l.status
    from spec_document_links l
    join spec_documents d on d.org_id = l.org_id and d.id = l.document_id and d.deleted_at is null and d.code_release_id is null and d.retired_at is null
    left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where l.org_id = ${tx.orgId} and l.project_id = ${o.projectId} and l.kind = 'code' and l.target_path is not null
      and (d.spec_id is null or s.deleted_at is null)
      and (${o.repositoryId}::uuid is null or ${linkFileRepositorySql(tx)} = ${o.repositoryId}::uuid)
    order by (d.spec_id is not null), s.slug, d.kind, d.name, d.id, l.position
    limit ${o.limit}`
}

/**
 * SYNC-1.2: how many live documents of the project of `kinds` have code links, by the repository their links point
 * into, for the estimate of a first run of Detect code drift; a document with links into two repositories counts in
 * both (the run of each checks it). Repositories (`repositories.id`) with none are left out.
 */
export async function documentsWithCodeLinksByRepository(tx: OrgTx, o: { projectId: string; kinds: readonly string[] }): Promise<Array<{ repositoryId: string; documents: number }>> {
  return tx.named('specs.design_docs.documents_with_code_links')<{ repositoryId: string; documents: number }>`
    with linked as (
      select distinct d.id, ${linkFileRepositorySql(tx)} as connection_id
      from spec_documents d
      join spec_document_links l on l.org_id = d.org_id and l.document_id = d.id and l.kind = 'code' and l.target_path is not null
      left join specs s on s.org_id = d.org_id and s.id = d.spec_id
      where d.org_id = ${tx.orgId} and d.project_id = ${o.projectId} and d.deleted_at is null and d.code_release_id is null and d.retired_at is null and (d.spec_id is null or s.deleted_at is null)
        and d.kind in (select jsonb_array_elements_text((${{ kinds: [...o.kinds] }}::jsonb) -> 'kinds'))
    )
    select r.git_repository_id as "repositoryId", count(*)::int as documents
    from linked
    join spec_project_repositories r on r.org_id = ${tx.orgId} and r.project_id = ${o.projectId} and r.id = linked.connection_id
    group by r.git_repository_id, r.created_at, r.id
    order by r.created_at, r.id`
}

/** RPO-13: how many live documents of `kinds` have a code link into one of the repositories (`repositories.id`), each document once. */
export async function documentsLinkingInto(tx: OrgTx, o: { projectId: string; kinds: readonly string[]; repositoryIds: readonly string[] }): Promise<number> {
  const rows = await tx.named('specs.design_docs.documents_linking_into')<{ documents: number }>`
    with linked as (
      select distinct d.id, ${linkFileRepositorySql(tx)} as connection_id
      from spec_documents d
      join spec_document_links l on l.org_id = d.org_id and l.document_id = d.id and l.kind = 'code' and l.target_path is not null
      left join specs s on s.org_id = d.org_id and s.id = d.spec_id
      where d.org_id = ${tx.orgId} and d.project_id = ${o.projectId} and d.deleted_at is null and d.code_release_id is null and d.retired_at is null and (d.spec_id is null or s.deleted_at is null)
        and d.kind in (select jsonb_array_elements_text((${{ kinds: [...o.kinds] }}::jsonb) -> 'kinds'))
    )
    select count(distinct linked.id)::int as documents
    from linked
    join spec_project_repositories r on r.org_id = ${tx.orgId} and r.project_id = ${o.projectId} and r.id = linked.connection_id
    where r.git_repository_id = any(array(select e::uuid from jsonb_array_elements_text((${{ ids: [...o.repositoryIds] }}::jsonb) -> 'ids') as e))`
  return rows[0]?.documents ?? 0
}

/** Whether any live document of the project links one of `paths` or has a rule that rests on one (RUL-1.2): the short cut of `linkedFilesOnly`. */
export async function anyDocumentLinks(tx: OrgTx, o: LinkQuery): Promise<boolean> {
  if ((await linksCovering(tx, o)).length > 0) return true
  return anyEvidenceTouched(tx, { ...o, paths: o.paths.map((p) => normaliseRepoPath(p)).filter((p): p is string => p !== null) })
}
