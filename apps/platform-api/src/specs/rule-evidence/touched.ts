/**
 * RUL-1.2: the rules whose evidence lies in given files, by name. A push that changes a file tells the check for code
 * drift which rules rest on it (the MCP tool `list_linked_documents`), and a document is found by its evidence alone,
 * also when none of its links covers the file (`linkedFilesOnly` of a code push trigger, `design-docs/linking.ts`).
 *
 * Evidence lies in a file when its lines are there, or when what a push put in their place is. Read in the caller's
 * transaction, from the database only: evidence that a push has not been followed for yet (`pushes.ts`) names the commit
 * it was last known to be right at. Only sources that count: not one that waits with a suggestion, was removed, or whose
 * rule is gone from the text.
 */
import type { OrgTx } from '@nexgile/db'
import type { CodeSourceState } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { documentsOf } from '../design-docs/linking.ts'

/** One piece of evidence in one of the files, with its rule and document. */
export interface TouchedEvidence {
  documentId: string
  kind: SpecDocumentKind
  title: string
  specSlug: string | null
  specTitle: string | null
  /** RPO-14: the release the document describes. */
  releaseId: string | null
  /** The rule: its id (`REQ-BIL-014`), or another place of a document, and its words. */
  anchor: string
  anchorText: string
  repository: string
  path: string
  lineFrom: number
  lineTo: number
  state: CodeSourceState
  /** Where the lines were last known to be right; null while they were not compared yet. */
  commit: string | null
  nowPath: string | null
  nowFrom: number | null
  nowTo: number | null
}

export interface TouchedQuery {
  projectId: string
  /** The project's connection (`spec_project_repositories.id`); null for evidence in any repository. */
  repositoryId: string | null
  /** Paths from the repository's root, as evidence keeps them. */
  paths: readonly string[]
  /** RPO-14: also documents that describe one of these releases. */
  releaseIds?: readonly string[]
}

const touching = (tx: OrgTx, q: TouchedQuery) => tx.fragment`
  from requirement_source_code x
  join requirement_sources r on r.org_id = x.org_id and r.id = x.source_id and r.removed_at is null and r.activated_at is not null and r.anchor_gone_at is null
  join spec_documents d on d.org_id = r.org_id and d.id = r.document_id and d.deleted_at is null and ${documentsOf(tx, q.releaseIds)}
  left join specs s on s.org_id = d.org_id and s.id = d.spec_id
  where x.org_id = ${tx.orgId} and x.project_id = ${q.projectId} and (d.spec_id is null or s.deleted_at is null)
    and (${q.repositoryId}::uuid is null or x.repository_id = ${q.repositoryId}::uuid)
    and (x.path in (select path from given) or x.now_path in (select path from given))`

const given = (tx: OrgTx, paths: readonly string[]) => tx.fragment`with given as (select distinct jsonb_array_elements_text((${{ paths: [...paths] }}::jsonb) -> 'paths') as path)`

/** The evidence that lies in the files, in the order a document list reads, then by its place and the order it was named in. */
export async function evidenceTouching(tx: OrgTx, q: TouchedQuery): Promise<TouchedEvidence[]> {
  if (q.paths.length === 0) return []
  return tx.named('specs.rule_evidence.touched')<TouchedEvidence>`
    ${given(tx, q.paths)}
    select r.document_id as "documentId", d.kind, d.title, s.slug as "specSlug", s.title as "specTitle", d.code_release_id as "releaseId", r.anchor, r.anchor_text as "anchorText",
           x.repository, x.path, x.line_from as "lineFrom", x.line_to as "lineTo", x.state, case when x.state = 'unchecked' then null else coalesce(x.seen_commit_sha, x.commit_sha) end as commit,
           x.now_path as "nowPath", x.now_line_from as "nowFrom", x.now_line_to as "nowTo"
    ${touching(tx, q)}
    order by (d.spec_id is not null), s.slug, d.kind, d.name, d.id, r.anchor, r.id`
}

/** Whether any evidence of the project lies in one of the files. */
export async function anyEvidenceTouched(tx: OrgTx, q: TouchedQuery): Promise<boolean> {
  if (q.paths.length === 0) return false
  const rows = await tx.named('specs.rule_evidence.any_touched')<{ found: boolean }>`${given(tx, q.paths)} select exists (select 1 ${touching(tx, q)}) as found`
  return rows[0]!.found
}
