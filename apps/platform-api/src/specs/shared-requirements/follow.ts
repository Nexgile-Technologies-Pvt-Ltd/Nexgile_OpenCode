import type { OrgTx } from '@nexgile/db'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { followRememberedAnchors, sourceAnchorsOf } from '@nexgile/spec-model'

/** The requirement in its own document follows its place there, as sources do (`materializeInTx`, the document's row locked). */
export async function followSharedInTx(tx: OrgTx, input: { documentId: string; kind: SpecDocumentKind; previous: string; markdown: string }): Promise<void> {
  const rows = await tx.named('specs.shared.places')<{ id: string; anchor: string; text: string; gone: boolean }>`
    select id, anchor, anchor_text as text, anchor_gone_at is not null as gone from shared_requirements where org_id = ${tx.orgId} and document_id = ${input.documentId} order by id for update`
  const moved = followRememberedAnchors(rows, sourceAnchorsOf(input.previous, input.kind), sourceAnchorsOf(input.markdown, input.kind))
  const changes = rows.flatMap((from, i) => {
    const to = moved[i]!
    return from.anchor === to.anchor && from.text === to.text && from.gone === to.gone ? [] : [{ id: from.id, ...to }]
  })
  if (changes.length === 0) return
  await tx.named('specs.shared.follow')`
    update shared_requirements q set anchor = c.anchor, anchor_text = c.text, anchor_gone_at = case when c.gone then coalesce(q.anchor_gone_at, now()) end
    from jsonb_to_recordset((${{ v: changes }}::jsonb) -> 'v') as c (id uuid, anchor text, text text, gone boolean) where q.org_id = ${tx.orgId} and q.id = c.id`
}
