/** SCP-5: what `list_quality_questions` and `suggest_quality_targets` share: the switch, and a document that can hold quality targets. */
import type { OrgTx } from '@nexgile/db'
import { parseRequirementsMd } from '@nexgile/spec-model/ears'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { holdsQualityTargets } from '@nexgile/spec-model/quality-note'
import { QUALITY_FLAG } from '../../specs/quality.ts'
import { projectWritingStandard, type SavedStandard } from '../../specs/templates.ts'
import { McpToolFailure } from '../errors.ts'
import type { McpToolContext, McpToolDeps } from './define.ts'

/** What the tools answer while `specs.quality_targets` is off. */
export const QUALITY_OFF = 'Quality targets are turned off for now in this organisation: write the numbers as ordinary acceptance criteria.'

export const qualityToolsOn = (deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean =>
  deps.app.flags.isEnabled(QUALITY_FLAG, { ...(orgId ? { orgId } : {}), userId: ctx.principal.userId })

export const QUALITY_WRONG_KIND = "Quality targets go into the requirements document of a spec or the project's constraints document: use the id of one of them."

export interface QualityDocument {
  kind: 'requirements' | 'product'
  projectId: string
  projectKey: string
  specSlug: string | null
  name: string | null
  sizeBytes: number
  markdown: string
  /** The language it is written in: its own, else the project's. */
  language: SpecLanguage
  standard: SavedStandard
}

/** The document's text and language; `invalid_input` for a document that holds no quality targets. */
export async function qualityDocument(tx: OrgTx, documentId: string): Promise<QualityDocument> {
  const [row] = await tx.named('mcp.quality_document')<{ kind: string; projectId: string; projectKey: string; specSlug: string | null; name: string | null; sizeBytes: number; markdown: string }>`
    select d.kind, d.project_id as "projectId", p.key as "projectKey", s.slug as "specSlug", case when d.spec_id is null then d.name end as "name", d.size_bytes::int as "sizeBytes", d.markdown
    from spec_documents d join spec_projects p on p.id = d.project_id and p.org_id = d.org_id left join specs s on s.id = d.spec_id and s.org_id = d.org_id
    where d.org_id = ${tx.orgId} and d.id = ${documentId} and d.deleted_at is null`
  if (!row) throw new McpToolFailure('not_found', `The document ${documentId} was not found, or you cannot open it.`)
  if (!holdsQualityTargets(row.kind, row.name)) throw new McpToolFailure('invalid_input', `document: ${QUALITY_WRONG_KIND}`)
  const standard = await projectWritingStandard(tx, row.projectId)
  return { ...row, kind: row.kind as QualityDocument['kind'], language: parseRequirementsMd(row.markdown, { language: standard.language }).language ?? standard.language, standard }
}
