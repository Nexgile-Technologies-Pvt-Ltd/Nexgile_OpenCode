/** Which line of a document in the editor a rule of a feature is (IMP-3). */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { FeatureRuleView } from '@nexgile/platform-client'
import { suggestionPartKind } from '@nexgile/spec-editor'
import { ruleKey, splitRuleRef } from '@nexgile/spec-model/feature-rules'

/** A block's words as the saved text has them: without what a pending suggestion adds. */
function savedText(block: ProseMirrorNode): string {
  let text = ''
  block.forEach((node) => {
    if (node.marks.some((m) => suggestionPartKind(m) === 'insert')) return
    text += node.isText ? (node.text ?? '') : ' '
  })
  return text
}

/** A changing rule and the end of its line in the document. */
export interface RuleAnchor {
  ruleId: string
  pos: number
}

/**
 * Where the rules are in the document, in its order: by their stable id, else by their words. Two lines with the same
 * words are two rules, in the order of the text. A rule whose line someone is rewriting has no place until the text is
 * read again.
 */
export function placeRules(doc: ProseMirrorNode, rules: ReadonlyArray<Pick<FeatureRuleView, 'id' | 'ref' | 'text'>>): RuleAnchor[] {
  const waiting = rules.map((r) => ({ id: r.id, ref: r.ref, key: ruleKey(r.text) }))
  const out: RuleAnchor[] = []
  doc.descendants((node, pos) => {
    if (waiting.length === 0) return false
    if (!node.isTextblock) return true
    if (node.type.name === 'heading' || node.type.spec.code) return false
    const { ref, rest } = splitRuleRef(savedText(node).trim())
    const key = ruleKey(rest)
    if (!key && !ref) return false
    const at = waiting.findIndex((r) => (r.ref || ref ? r.ref === ref : r.key === key || r.key.startsWith(`${key} `)))
    if (at >= 0) out.push({ ruleId: waiting.splice(at, 1)[0]!.id, pos: pos + node.nodeSize - 1 })
    return false
  })
  return out
}
