/** The section `## AI behaviour` written into the open requirements document (DSI-7): before its requirements, as a change or in Suggesting as one suggestion. */
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { parseSpecMarkdown, proposeBlockSuggestion } from '@nexgile/spec-editor'
import { requirementIdOfHeading } from '@nexgile/spec-editor/requirement-place'
import { aiBehaviorSection, isAiBehaviorTitle } from '@nexgile/spec-model/ai-behavior'
import { isTranslatedHeading, type SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { SUGGEST_TRACKED_META } from '../suggestions/suggest-plugin'

const levelOf = (node: ProseMirrorNode) => (node.type.name === 'heading' ? Number(node.attrs.level ?? 0) : 0)
const isSuggested = (node: ProseMirrorNode) => typeof node.attrs.suggestion === 'string' && node.attrs.suggestion.startsWith('insert:')
const isRequirements = (node: ProseMirrorNode) => {
  const [level, text] = [levelOf(node), node.textContent.trim()]
  return level > 1 && (/^requirements$/i.test(text) || isTranslatedHeading('requirements', text) || requirementIdOfHeading(text) !== null)
}

/** Whether a suggestion with the section waits for a decision: a second one would make two of them. */
export function isAiBehaviorWaiting(doc: ProseMirrorNode): boolean {
  let isWaiting = false
  doc.forEach((node) => {
    isWaiting ||= isSuggested(node) && levelOf(node) > 0 && isAiBehaviorTitle(node.textContent)
  })
  return isWaiting
}

/** `suggestionId`: in Suggesting, the id of the suggestion. */
export function insertAiBehavior(state: EditorState, language: SpecLanguage, suggestionId?: string): Transaction {
  let at = state.doc.content.size
  state.doc.forEach((node, offset) => {
    if (offset < at && isRequirements(node)) at = offset
  })
  const blocks = (parseSpecMarkdown(aiBehaviorSection(language), 'requirements').doc.content ?? []).map((json) => state.schema.nodeFromJSON(json))
  const tr = state.tr
  if (suggestionId) {
    proposeBlockSuggestion(tr, { id: suggestionId, from: at, to: at, blocks })
    tr.setMeta(SUGGEST_TRACKED_META, true)
  } else tr.insert(at, blocks)
  return tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(at + 1, tr.doc.content.size)))).scrollIntoView()
}
