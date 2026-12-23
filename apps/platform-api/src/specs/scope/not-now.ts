/**
 * The requirements of a spec that are "not now" (SCP-11): they stay in the document, and nobody makes a work item of them.
 * The work items, the checks and the agent ask here; `@nexgile/spec-model/scope` says which tasks are of them.
 */
import type { OrgTx } from '@nexgile/db'
import { SPECS_MCP_LIMITS, type NotNowNote } from '@nexgile/platform-client/mcp-tools'
import { compareAnchorIds, writtenAnchorId } from '@nexgile/spec-model/source-anchors'
import { isNotNow } from '@nexgile/spec-model/scope'
import { ApiError } from '../../http/errors.ts'

export interface NotNowRequirements {
  /** The spec's slug: `cart:2.3` in spec `cart` is `2.3`. */
  slug: string
  /** Their IDs, as the document writes them. */
  ids: ReadonlySet<string>
  requirements: ReadonlyArray<{ id: string; title: string }>
}

export const NOTHING_NOT_NOW: NotNowRequirements = { slug: '', ids: new Set(), requirements: [] }

/** Those of the spec's requirements document. An ID that the document writes twice counts only when both are "not now". */
export async function notNowOfSpec(tx: OrgTx, specId: string): Promise<NotNowRequirements> {
  const rows = await tx.named('specs.scope.not_now')<{ slug: string; anchor: string; title: string; importance: string | null }>`
    select distinct on (x.anchor) s.slug, x.anchor, x.anchor_text as title, x.importance
    from requirement_scope x join spec_documents d on d.org_id = x.org_id and d.id = x.document_id and d.kind = 'requirements' and d.deleted_at is null
      join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where x.org_id = ${tx.orgId} and d.spec_id = ${specId} and x.anchor_gone_at is null order by x.anchor, x.decided_at desc, x.id desc`
  const requirements = rows.filter((r) => r.importance === 'not_now').map((r) => ({ id: r.anchor, title: r.title }))
  if (requirements.length === 0) return NOTHING_NOT_NOW
  const others = new Set(rows.filter((r) => r.importance !== 'not_now').map((r) => writtenAnchorId(r.anchor).id))
  return { slug: rows[0]!.slug, ids: new Set(requirements.map((r) => writtenAnchorId(r.id).id).filter((id) => !others.has(id))), requirements }
}

/** 409 `requirement_not_now` when everything that a new work item is for is "not now". */
export async function refuseNotNow(tx: OrgTx, specId: string, requirementIds: readonly string[]): Promise<void> {
  if (requirementIds.length === 0) return
  const notNow = await notNowOfSpec(tx, specId)
  if (isNotNow(notNow.ids, requirementIds, notNow.slug)) throw new ApiError('requirement_not_now', undefined, { details: { requirementIds: requirementIds.slice(0, 20) } })
}

/** For `read_spec_document`: the requirements of a requirements document that the team left out for now. */
export async function notNowNote(tx: OrgTx, document: { kind: string; specId: string | null }): Promise<NotNowNote | null> {
  if (document.kind !== 'requirements' || !document.specId) return null
  const { requirements } = await notNowOfSpec(tx, document.specId)
  if (requirements.length === 0) return null
  const ids = requirements.map((r) => r.id).sort(compareAnchorIds)
  return { requirements: ids.slice(0, SPECS_MCP_LIMITS.withoutSource), total: ids.length }
}

/** The note in words, after the document's text. */
export function notNowText({ requirements, total }: NotNowNote): string {
  const more = total > requirements.length ? ` and ${total - requirements.length} more` : ''
  return `_Not now, not part of the document: the team left these requirements out for now: ${requirements.join(', ')}${more}. They stay in the document as they are. Plan no design work, no tasks and no tests for them, and do not report that nothing covers them._`
}
