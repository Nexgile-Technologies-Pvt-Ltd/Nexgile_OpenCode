/** Which line of a document in the editor a rule of a feature is (IMP-3). */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { FeatureRuleView } from '@nexgile/platform-client'
import { suggestionPartKind } from '@nexgile/spec-editor'
import { ruleKey, splitRuleRef } from '@nexgile/spec-model/feature-rules'
import { splitCriterionId } from '@nexgile/spec-model/requirement-form'
import { parseStableCriterionId } from '@nexgile/spec-model/requirement-ids'
import { writtenAnchorId } from '@nexgile/spec-model/source-anchors'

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
 *
 * The id of a criterion of a requirement in full depth (`AC-PAY-001.2`) stands on no line: it is counted below the heading
 * `REQ-PAY-001`. So such a line is found by its words among the criteria of that requirement, and the same words below another
 * heading are another one.
 */
export function placeRules(doc: ProseMirrorNode, rules: ReadonlyArray<Pick<FeatureRuleView, 'id' | 'ref' | 'text'>>): RuleAnchor[] {
  const waiting = rules.map((r) => {
    // of an id that is written twice the second one is `REQ-PAY-001~2`
    const ref = r.ref && writtenAnchorId(r.ref).id
    return { id: r.id, ref, of: ref && (parseStableCriterionId(ref)?.requirementId ?? null), key: ruleKey(r.text) }
  })
  const out: RuleAnchor[] = []
  /** The requirement whose criteria come now: until the next heading that is not below its own ("Acceptance Criteria" is). */
  let requirement: { ref: string | null; level: number } | null = null
  doc.descendants((node, pos) => {
    if (waiting.length === 0) return false
    if (!node.isTextblock) return true
    if (node.type.spec.code) return false
    const text = savedText(node).trim()
    const criterion = splitCriterionId(text)
    const { ref, rest } = criterion.id ? { ref: criterion.id, rest: criterion.rest } : splitRuleRef(text)
    const isHeading = node.type.name === 'heading'
    if (isHeading && (ref || !requirement || node.attrs.level <= requirement.level)) requirement = { ref, level: node.attrs.level as number }
    const key = ruleKey(rest)
    if (!ref && (isHeading || !key)) return false
    const at = waiting.findIndex((r) => (ref ? r.ref === ref : (r.ref === null || (r.of !== null && r.of === requirement?.ref)) && (r.key === key || r.key.startsWith(`${key} `))))
    if (at >= 0) out.push({ ruleId: waiting.splice(at, 1)[0]!.id, pos: pos + node.nodeSize - 1 })
    return false
  })
  return out
}
