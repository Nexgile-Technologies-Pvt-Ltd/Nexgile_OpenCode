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
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { N } from '@nexgile/spec-editor'
import { getEarsPattern } from '@nexgile/spec-model/ears'
import { idPrefixFromName, nextRequirementId, requirementHeadingText, requirementIdStyleOf, type RequirementIdStyle } from '@nexgile/spec-model/requirement-ids'
import { requirementIdOfHeading } from './ears-insert'

export const REQUIREMENT_TITLE_PLACEHOLDER = '<requirement title>'
const STORY_LABEL = 'User Story:'
const STORY_TEXT = ' As a <role>, I want <capability>, so that <benefit>'
const CRITERIA_TITLE = 'Acceptance Criteria'

export interface RequirementPlace {
  /** The new requirement's ID (`4`, `REQ-CHK-004`). */
  id: string
  style: RequirementIdStyle
  /** Whether the document's IDs chose the style; false: it has none, and the project's standard did. */
  fromDocument: boolean
  /** The level of the new requirement's heading (2 to 4). */
  level: number
  /** Where it is inserted (a position between top-level blocks). */
  insertAt: number
}

const headingLevel = (node: ProseMirrorNode) => (node.type.name === N.heading ? Number(node.attrs.level ?? 0) : 0)

/** The document's requirement IDs, in order. */
export function requirementIdsOf(doc: ProseMirrorNode): string[] {
  const ids: string[] = []
  doc.forEach((node) => {
    const level = headingLevel(node)
    const id = level >= 2 && level <= 4 ? requirementIdOfHeading(node.textContent) : null
    if (id !== null) ids.push(id)
  })
  return ids
}

/** Where the next requirement goes and its ID; `standard` is the project's ID style, used when the document has no ID. */
export function requirementPlace(doc: ProseMirrorNode, standard: RequirementIdStyle = 'numbered'): RequirementPlace {
  const blocks: Array<{ node: ProseMirrorNode; pos: number }> = []
  doc.forEach((node, offset) => blocks.push({ node, pos: offset }))
  const requirements: Array<{ index: number; level: number }> = []
  let section: { index: number; level: number } | null = null
  let title = ''
  blocks.forEach(({ node }, index) => {
    const level = headingLevel(node)
    if (level === 1 && !title) title = node.textContent.replace(/^requirements(?:\s+document)?\s*:?\s*/i, '').trim()
    if (level >= 2 && level <= 4 && requirementIdOfHeading(node.textContent) !== null) requirements.push({ index, level })
    else if (level > 0 && section === null && /^requirements\s*$/i.test(node.textContent.trim())) section = { index, level }
  })
  const ids = requirementIdsOf(doc)
  const written = requirementIdStyleOf(ids)
  const style = written ?? standard
  const id = nextRequirementId(ids, { style, fallbackPrefix: idPrefixFromName(title) })
  const endOf = (from: { index: number; level: number }) => {
    for (let k = from.index + 1; k < blocks.length; k++) {
      const level = headingLevel(blocks[k]!.node)
      if (level > 0 && level <= from.level) return blocks[k]!.pos
    }
    return doc.content.size
  }
  const last = requirements[requirements.length - 1]
  const anchor = section as { index: number; level: number } | null
  if (last) return { id, style, fromDocument: written !== null, level: last.level, insertAt: endOf(last) }
  if (anchor) return { id, style, fromDocument: false, level: Math.min(4, Math.max(2, anchor.level + 1)), insertAt: endOf(anchor) }
  return { id, style, fromDocument: false, level: 2, insertAt: doc.content.size }
}

/** The transaction that inserts the requirement at `place`, its title placeholder selected. */
export function insertRequirement(state: EditorState, place: RequirementPlace): Transaction {
  const { schema } = state
  const heading = (level: number, text: string) => schema.nodes[N.heading]!.create({ level }, schema.text(text))
  const paragraph = (...content: ProseMirrorNode[]) => schema.nodes[N.paragraph]!.create(null, content)
  const headingText = requirementHeadingText(place.id, REQUIREMENT_TITLE_PLACEHOLDER)
  const story = paragraph(schema.text(STORY_LABEL, [schema.marks[N.bold]!.create()]), schema.text(STORY_TEXT))
  const criterion = schema.nodes[N.listItem]!.create({ number: 1 }, paragraph(schema.text(getEarsPattern('event').template)))
  const nodes = [
    heading(place.level, headingText),
    story,
    heading(Math.min(6, place.level + 1), CRITERIA_TITLE),
    schema.nodes[N.orderedList]!.create({ start: 1 }, criterion),
  ]
  const tr = state.tr.insert(place.insertAt, nodes)
  // the heading's text starts one step inside it
  const from = place.insertAt + 1 + headingText.indexOf(REQUIREMENT_TITLE_PLACEHOLDER)
  return tr.setSelection(TextSelection.create(tr.doc, from, from + REQUIREMENT_TITLE_PLACEHOLDER.length)).scrollIntoView()
}
