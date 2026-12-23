/**
 * What stands beside the requirements (SCP-11), as rows: reading what was decided about the requirements of documents,
 * and keeping it at its place while the text changes, in the transaction of that change. Apart from the rest, so that the
 * co-editing service can use it without the routes, as `demands/link-rows.ts` is for SCP-1.
 */
import type { OrgTx } from '@nexgile/db'
import type { ScopeEffort, ScopeImportance, ScopeRequirement } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { followRememberedAnchors, sourceAnchorsOf } from '@nexgile/spec-model'

const uuids = (ids: readonly string[]) => `{${[...new Set(ids)].join(',')}}`

export interface ScopeRow {
  id: string
  documentId: string
  anchor: string
  text: string
  importance: ScopeImportance | null
  value: number | null
  effort: ScopeEffort | null
  saidBy: string | null
  cutFrom: ScopeRequirement['cutFrom']
  decidedByName: string | null
  decidedAt: Date
}

/** What was decided about the requirements of these documents: one row for each, the newest where two stand at one place. */
export async function scopeRows(tx: OrgTx, documentIds: readonly string[]): Promise<ScopeRow[]> {
  if (documentIds.length === 0) return []
  const rows = await tx.named('specs.scope.rows')<Omit<ScopeRow, 'effort'> & { size: 'S' | 'M' | 'L' | null; days: number | null }>`
    select distinct on (s.document_id, s.anchor) s.id, s.document_id as "documentId", s.anchor, s.anchor_text as text, s.importance, s.value::int as value,
      s.effort_size as size, s.effort_days::float8 as days, s.said_by as "saidBy", s.cut_from as "cutFrom",
      (select left(u.display_name, 200) from users u where u.id = s.decided_by) as "decidedByName", s.decided_at as "decidedAt"
    from requirement_scope s
    where s.org_id = ${tx.orgId} and s.document_id = any(${uuids(documentIds)}::uuid[]) and s.anchor_gone_at is null
    order by s.document_id, s.anchor, s.decided_at desc, s.id desc`
  return rows.map(({ size, days, ...r }) => ({ ...r, effort: size ? { size } : days !== null ? { days } : null }))
}

/** The rows of a document follow their requirements from one text to another (the document's row is locked). */
export async function followScopeInTx(tx: OrgTx, input: { documentId: string; kind: SpecDocumentKind; previous: string; markdown: string }): Promise<void> {
  const rows = await tx.named('specs.scope.places')<{ id: string; anchor: string; text: string; gone: boolean }>`
    select id, anchor, anchor_text as text, anchor_gone_at is not null as gone from requirement_scope
    where org_id = ${tx.orgId} and document_id = ${input.documentId} order by created_at, id for update`
  const moved = followRememberedAnchors(rows, sourceAnchorsOf(input.previous, input.kind), sourceAnchorsOf(input.markdown, input.kind))
  const changes = rows.flatMap((from, i) => {
    const to = moved[i]!
    return from.anchor === to.anchor && from.text === to.text && from.gone === to.gone ? [] : [{ id: from.id, ...to }]
  })
  if (changes.length === 0) return
  await tx.named('specs.scope.follow')`
    update requirement_scope s set anchor = c.anchor, anchor_text = c.text, anchor_gone_at = case when c.gone then coalesce(s.anchor_gone_at, now()) end
    from jsonb_to_recordset((${{ v: changes }}::jsonb) -> 'v') as c(id uuid, anchor text, text text, gone boolean)
    where s.org_id = ${tx.orgId} and s.id = c.id`
}
