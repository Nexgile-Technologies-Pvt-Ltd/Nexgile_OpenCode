/**
 * RPO-1: which connected repository a document's code link points into (`spec_project_repositories.id`). Every place
 * that reads links by their path asks here, so a path is never looked up without its repository:
 *
 * - a link that names a repository (`#[[file:owner/name//src/a.ts]]`): the project's connection to it, or none while
 *   the project has no such connection (`link_repository_id` is null). Such a link is `unchecked`: "not connected to
 *   this project";
 * - any other link: the document's own repository. A system design document's is the one it was given
 *   (`spec_documents.repository_id`), every other document's is the project's first connected one. An imported database
 *   (DBR-1.2) comes after every repository of a Git host: it is the default only while the project has nothing else.
 *
 * RPO-11: a path can lead into a submodule of that repository, and its file is then in another one that the project is
 * connected to. The link check found it there (submodules.ts) and noted where: `linkFileRepositorySql` and
 * `linkFilePathSql` say where the file is, for whoever counts or looks up files (the code coverage, the drift checks, the
 * linked documents). Whoever asks which repository's list of files decides about a link asks `linkRepositorySql`.
 *
 * `linkRepositoryOf` says it for rows in memory, `linkRepositorySql` and `documentRepositorySql` inside a query (their
 * aliases are fixed: `l` for `spec_document_links`, `d` for the link's `spec_documents`).
 */
import type { OrgTx } from '@nexgile/db'

/** The part of a stored link that says where its path is. */
export interface LinkRepository {
  /** The repository the link names, as written; null for a link into the document's own repository. */
  repository: string | null
  /** The project's connection to it; null while there is none. */
  repositoryId: string | null
}

/** The connection a link's path is in, or null when it is in none (see the file comment). Pure. */
export function linkRepositoryOf(document: { repositoryId: string | null }, link: LinkRepository): string | null {
  return link.repository === null ? document.repositoryId : link.repositoryId
}

/**
 * For an `order by` over the connections `c` or `r` (`spec_project_repositories`): the imported databases after the repositories
 * of a Git host. Specs are never exported to an import and no work runs in one, so it is never "the first" by its age.
 */
export const importsLastSql = (tx: OrgTx, alias: 'c' | 'r' | 'spec_project_repositories') => {
  const id = alias === 'c' ? tx.fragment`c.git_repository_id` : alias === 'r' ? tx.fragment`r.git_repository_id` : tx.fragment`spec_project_repositories.git_repository_id`
  return tx.fragment`(exists (select 1 from repositories imported where imported.id = ${id} and imported.provider = 'import'))`
}

/** The connection a document's links without a repository point into, for the document `d`. */
export const documentRepositorySql = (tx: OrgTx) => tx.fragment`
  coalesce(case when d.kind = 'system_design' then d.repository_id end,
           (select r.id from spec_project_repositories r where r.org_id = d.org_id and r.project_id = d.project_id order by ${importsLastSql(tx, 'r')}, r.created_at, r.id limit 1))`

/** The connection the path of the link `l` of the document `d` is in; null when it is in none. */
export const linkRepositorySql = (tx: OrgTx) => tx.fragment`
  case when l.link_repository is null then ${documentRepositorySql(tx)} else l.link_repository_id end`

/** The connection that the file of the link `l` of the document `d` is in: the submodule's own, for a link into one. */
export const linkFileRepositorySql = (tx: OrgTx) => tx.fragment`coalesce(l.submodule_repository_id, ${linkRepositorySql(tx)})`

/** The path of the file of the link `l` in that repository; empty for a link to a submodule's whole folder. */
export const linkFilePathSql = (tx: OrgTx) => tx.fragment`
  case when l.submodule_repository_id is null then l.target_path else l.submodule_path end`

/** The project's connections by the full name of their repository, in lower case (a host's names ignore letter case). */
export async function connectionsByName(tx: OrgTx, projectId: string, names: readonly string[]): Promise<Map<string, string>> {
  if (names.length === 0) return new Map()
  const rows = await tx.named('specs.design_docs.connections_by_name')<{ id: string; name: string }>`
    select c.id, lower(r.full_name) as name
    from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId}
      and lower(r.full_name) in (select lower(n) from jsonb_array_elements_text((${{ names: [...names] }}::jsonb) -> 'names') as n)
    order by c.created_at desc, c.id desc`
  // the first connected one wins, should two hosts have a repository of the same name
  return new Map(rows.map((r) => [r.name, r.id]))
}
