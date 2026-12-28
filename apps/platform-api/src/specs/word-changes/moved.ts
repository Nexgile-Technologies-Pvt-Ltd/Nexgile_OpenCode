/**
 * OLD-6: words of rules that a change of words exchanges, or exchanged (docs/specs/terms.md, "Change a word everywhere"). Where only a word
 * is another one the rule says the same, so what people and agents said of the old words holds for the new ones: `feature-rules.ts`
 * asks this when it reads a document again, whoever put the words in, and `rekeyRules` moves everything that hangs on them.
 */
import type { OrgTx } from '@nexgile/db'

export interface MovedWords {
  /** `wordingKey` of the words before and after. */
  from: string
  to: string
  /** The words afterwards. */
  text: string
}

/** By the rule's id: the words that mean the same as its others, in both directions. A text that somebody decided to leave is none of them. */
export async function movedWords(tx: OrgTx, documentId: string): Promise<Map<string, MovedWords[]>> {
  const rows = await tx.named('specs.word_changes.moved')<{ ruleId: string; before: string; beforeKey: string; after: string; afterKey: string }>`
    select rule_id as "ruleId", before_text as before, before_key as "beforeKey", after_text as after, after_key as "afterKey" from word_change_texts
    where org_id = ${tx.orgId} and document_id = ${documentId} and kind = 'rule' and rule_id is not null and same_meaning and after_key is not null and state in ('made', 'proposed', 'changed', 'back', 'kept')`
  const out = new Map<string, MovedWords[]>()
  for (const r of rows) {
    out.set(r.ruleId, [...(out.get(r.ruleId) ?? []), { from: r.beforeKey, to: r.afterKey, text: r.after }, { from: r.afterKey, to: r.beforeKey, text: r.before }])
  }
  return out
}

/**
 * The other words that rules have in their document now, by their ids, where those are ones that mean the same. `now`: the keys of the
 * document's rules in their order. Two rules can have exchanged their words with each other: one that still has its own in its place kept them.
 */
export function movedTo(moved: ReadonlyMap<string, readonly MovedWords[]>, rules: ReadonlyArray<{ id: string; textKey: string | null; position: number }>, now: readonly string[]): Map<string, MovedWords> {
  const out = new Map<string, MovedWords>()
  if (moved.size === 0) return out
  const there = new Set(now)
  for (const { id, textKey, position } of rules) {
    if (textKey === null || now[position] === textKey) continue
    const known = (moved.get(id) ?? []).filter((m) => m.from === textKey)
    const to = known.find((m) => m.to === now[position]) ?? (there.has(textKey) ? undefined : known.find((m) => there.has(m.to)))
    if (to) out.set(id, to)
  }
  return out
}
