/**
 * The chosen quality targets written into the open document (SCP-5): the blocks `qualitySection` makes, as one change,
 * or in Suggesting one suggestion each (a new section is one; more targets, the kind of system and more reasons for a
 * section that is there are one each, as the agent's tool writes them).
 */
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { TextSelection } from '@tiptap/pm/state'
import { parseSpecMarkdown, proposeBlockSuggestion } from '@nexgile/spec-editor'
import { qualitySection, type QualityDocumentKind, type QualitySectionInput } from '@nexgile/spec-editor/quality-section'
import { SUGGEST_TRACKED_META } from '../suggestions/suggest-plugin'

export interface QualityInsertion {
  tr: Transaction
  criterionIds: string[]
  /** The suggestions it makes (`newId` was given); empty for a direct change. */
  suggestionIds: string[]
}

/** `newId`: in Suggesting, the id of the next suggestion. Null: a suggestion with targets waits, which would take the same numbers. */
export function insertQualityTargets(state: EditorState, kind: QualityDocumentKind, input: QualitySectionInput, newId?: () => string): QualityInsertion | null {
  const made = qualitySection(state.doc, kind, input)
  if ('pending' in made) return null
  const tr = state.tr
  const suggestionIds: string[] = []
  // from the end of the document, so the places before stay right; of two at one place the later goes in first
  const places = made.places.map((place, i) => ({ ...place, i })).sort((a, b) => b.at - a.at || b.i - a.i)
  for (const place of places) {
    const blocks = (parseSpecMarkdown(place.markdown, kind).doc.content ?? []).map((json) => state.schema.nodeFromJSON(json))
    if (newId) {
      const id = newId()
      proposeBlockSuggestion(tr, { id, from: place.at, to: place.at, blocks })
      suggestionIds.unshift(id)
    } else tr.insert(place.at, blocks)
  }
  if (newId) tr.setMeta(SUGGEST_TRACKED_META, true)
  const first = Math.min(...made.places.map((p) => p.at))
  if (Number.isFinite(first)) tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(first + 1, tr.doc.content.size))))
  return { tr: tr.scrollIntoView(), criterionIds: made.criterionIds, suggestionIds }
}
