/**
 * TRC-1: what a change of a document does to the rows of its requirements' sources, in the transaction of that change.
 * Apart from `requirement-sources.ts` (the service and its routes), so that the co-editing service can use it without
 * the routes.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { followRememberedAnchors, sourceAnchorsOf } from '@nexgile/spec-model'

/**
 * The document's sources follow their places from the text `previous` to `markdown` (`materializeInTx`, the document's
 * row locked): one whose place is gone keeps its last ID and words with `anchor_gone_at`, and comes back with its
 * words. A source that waits with a suggestion is placed when the suggestion is accepted: its place may not be in the
 * text yet.
 */
export async function followSourcesInTx(tx: OrgTx, input: { documentId: string; kind: SpecDocumentKind; previous: string; markdown: string }): Promise<void> {
  const rows = await tx.named('specs.sources.places')<{ anchor: string; text: string; gone: boolean }>`
    select anchor, anchor_text as text, anchor_gone_at is not null as gone from requirement_sources
    where org_id = ${tx.orgId} and document_id = ${input.documentId} and removed_at is null and activated_at is not null
    group by 1, 2, 3`
  if (rows.length === 0) return
  const moved = followRememberedAnchors(rows, sourceAnchorsOf(input.previous, input.kind), sourceAnchorsOf(input.markdown, input.kind))
  const changes = rows.flatMap((from, i) => {
    const to = moved[i]!
    return from.anchor === to.anchor && from.text === to.text && from.gone === to.gone ? [] : [{ from, to }]
  })
  if (changes.length === 0) return
  // all at once: 1.2 may become 1.3 while 1.3 becomes 1.4
  await tx.named('specs.sources.follow')`
    update requirement_sources r set anchor = c.anchor, anchor_text = c.text, anchor_gone_at = case when c.gone then coalesce(r.anchor_gone_at, now()) end
    from jsonb_to_recordset((${{ v: changes.map((c) => ({ was: c.from.anchor, was_text: c.from.text, was_gone: c.from.gone, ...c.to })) }}::jsonb) -> 'v')
      as c (was text, was_text text, was_gone boolean, anchor text, text text, gone boolean)
    where r.org_id = ${tx.orgId} and r.document_id = ${input.documentId} and r.removed_at is null and r.activated_at is not null
      and r.anchor = c.was and r.anchor_text = c.was_text and (r.anchor_gone_at is not null) = c.was_gone`
}

/** The sources that count in a document now, as a version keeps them: `[{ id, a: the place }]`. */
export function activeSourcesOf(tx: OrgTx, documentId: string) {
  return tx.fragment`coalesce((
    select jsonb_agg(jsonb_build_object('id', r.id, 'a', r.anchor) order by r.id) from requirement_sources r
    where r.org_id = ${tx.orgId} and r.document_id = ${documentId} and r.removed_at is null and r.activated_at is not null and r.anchor_gone_at is null), '[]'::jsonb)`
}
