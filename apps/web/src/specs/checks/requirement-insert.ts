/**
 * GRN-9: Insert requirement, without React: the next free requirement ID of a requirements document, where the new
 * requirement goes, and the transaction that puts it there.
 *
 * - The ID is the next free one (`nextRequirementId`): the highest written plus one, so a moved or deleted
 *   requirement's ID never comes back. The document's own IDs decide its form: stable (`REQ-CHK-004`, with the prefix
 *   most of them use) once any is, numbered (`Requirement 4`) once any is; a document without any follows the
 *   project's writing standard, and a stable ID then takes a prefix made from the document's title.
 * - It goes after the last requirement (before a following `## Behaviour and rules`), else at the end of the
 *   Requirements section, else at the end of the document, at the level of the last requirement's heading.
 * - It has a title placeholder (selected, so typing replaces it), the user story's placeholders, and an Acceptance
 *   Criteria list with one event-driven EARS criterion; the checks list each placeholder until it is filled in.
 * - LNG-3: its words are those of the document's language (`languageOfDocument`).
 *
 * DPH-1: on the page of a feature it has no ID at first (`featureRequirementPlace`): the platform writes the number a moment later.
 */
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { requirementBlocks, requirementHeading, type RequirementPlace } from '@nexgile/spec-editor/requirement-place'
import { getEarsPattern } from '@nexgile/spec-model/ears'
import { EARS_LANGUAGES, type SpecLanguage } from '@nexgile/spec-model/ears-languages'

export { featureRequirementPlace, languageOfDocument, requirementIdsOf, requirementPlace, type RequirementPlace } from '@nexgile/spec-editor/requirement-place'

export const REQUIREMENT_TITLE_PLACEHOLDER = '<requirement title>'

/** The transaction that inserts the requirement at `place` in `language`, its title placeholder selected. */
export function insertRequirement(state: EditorState, place: RequirementPlace, language: SpecLanguage = 'en'): Transaction {
  const { requirementTitle: title, userStory: story } = EARS_LANGUAGES[language]
  const blocks = requirementBlocks(state.schema, place, language, { title, story, criteria: [getEarsPattern('event', language).template] })
  const tr = state.tr.insert(place.insertAt, blocks)
  // the heading's text starts one step inside it
  const from = place.insertAt + (place.section === undefined ? 0 : blocks[0]!.nodeSize) + 1 + requirementHeading(place.id, title, language).indexOf(title)
  return tr.setSelection(TextSelection.create(tr.doc, from, from + title.length)).scrollIntoView()
}
