/**
 * IMP-3: what a change of a spec's document does to the links of its criteria to the rules of the features
 * (`spec_rule_changes`), in the transaction of that change. Apart from `feature-rules.ts` (the service and its
 * routes), so that the co-editing service can use it without the routes, as `source-rows.ts` is for TRC-1.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { findSourceAnchor, followRememberedAnchors, SOURCE_ANCHOR_TEXT_MAX_CHARS, sourceAnchorsOf } from '@nexgile/spec-model'

/** The words of a criterion that its link keeps to find it again. */
export const criterionWords = (text: string | null | undefined): string => Array.from((text ?? '').replaceAll('\u0000', '')).slice(0, SOURCE_ANCHOR_TEXT_MAX_CHARS).join('')

const plain = (text: string): string => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ')

/** Whether a criterion in the text has the words that its link keeps (cut to `criterionWords`; none in an old link). */
export const isCriterionOf = (kept: string, inText: string): boolean => plain(inText).startsWith(plain(kept))

/** The kinds of document whose criteria a link names. */
export const hasLinkedCriteria = (kind: SpecDocumentKind): boolean => kind === 'requirements' || kind === 'bugfix'

interface Place {
  id: string
  ruleId: string
  status: 'proposed' | 'active'
  anchor: string
  text: string
  gone: boolean
}

/**
 * The links of the spec's criteria follow them from the text `previous` to `markdown` (`materializeInTx`, the
 * document's row locked). One whose criterion is gone keeps its last number and words with `criterion_gone_at`, and
 * comes back with its words. A link of the drafting agent whose criterion is not in the text yet (a suggestion nobody
 * accepted) keeps the number the draft gave it, whether somebody accepted the link or not. Two links never end on one criterion and rule: the second is
 * left without its criterion.
 */
export async function followRuleChangesInTx(tx: OrgTx, input: { specId: string; kind: SpecDocumentKind; previous: string; markdown: string }): Promise<void> {
  const rows = await tx.named('specs.rule_changes.places')<Place>`
    select id, rule_id as "ruleId", status, criterion_id as anchor, criterion_text as text, criterion_gone_at is not null as gone
    from spec_rule_changes where org_id = ${tx.orgId} and spec_id = ${input.specId} order by (criterion_gone_at is not null), created_at, id`
  if (rows.length === 0) return
  const criteria = (markdown: string) => sourceAnchorsOf(markdown, input.kind).filter((a) => a.kind === 'criterion')
  const before = criteria(input.previous)
  const after = criteria(input.markdown)
  const moved = followRememberedAnchors(rows, before, after)
  const known = new Set(before.map((a) => plain(a.text)))
  const written = after.filter((a) => !known.has(plain(a.text)))
  const taken = new Set<string>()
  const changes: Array<{ id: string; anchor: string; text: string; gone: boolean }> = []
  rows.forEach((from, i) => {
    let to = moved[i]!
    if (!from.gone && !before.some((a) => isCriterionOf(from.text, a.text))) {
      // its criterion can only be one that this change wrote, never the one that has its number until then
      const now = findSourceAnchor(from.anchor, from.text, written)
      to = now ? { anchor: now.id, text: now.text, gone: false } : { anchor: from.anchor, text: from.text, gone: false }
    }
    if (to.gone && from.status === 'proposed') to = { anchor: from.anchor, text: from.text, gone: false }
    const place = `${to.anchor} ${from.ruleId}`
    if (!to.gone && taken.has(place)) to = { anchor: from.anchor, text: from.text, gone: true }
    if (!to.gone) taken.add(place)
    if (from.anchor !== to.anchor || from.text !== to.text || from.gone !== to.gone) changes.push({ id: from.id, anchor: to.anchor, text: to.text, gone: to.gone })
  })
  if (changes.length === 0) return
  // out of the unique index first: 1.2 may become 1.3 while 1.3 becomes 1.4
  await tx.named('specs.rule_changes.lift')`
    update spec_rule_changes c set criterion_gone_at = now()
    from jsonb_to_recordset((${{ v: changes }}::jsonb) -> 'v') as m(id uuid) where c.org_id = ${tx.orgId} and c.id = m.id and c.criterion_gone_at is null`
  await tx.named('specs.rule_changes.follow')`
    update spec_rule_changes c set criterion_id = m.anchor, criterion_text = m.text, criterion_gone_at = case when m.gone then c.criterion_gone_at end
    from jsonb_to_recordset((${{ v: changes }}::jsonb) -> 'v') as m(id uuid, anchor text, text text, gone boolean)
    where c.org_id = ${tx.orgId} and c.id = m.id`
}
