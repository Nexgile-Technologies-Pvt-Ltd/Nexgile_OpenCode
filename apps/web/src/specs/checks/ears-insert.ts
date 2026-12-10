/**
 * Insert EARS criterion (SPC-08 step 6), without React: where a new criterion goes and the transaction that puts it
 * there. It goes at the end of the Acceptance Criteria list of the requirement the cursor is in, as `N. ` plus
 * `renderEars(id, fields)` with `N` the next free number of that list (the highest number written there plus one):
 * an existing number never changes, since the grammar's criterion ids are the numbers as written. A requirement with
 * an Acceptance Criteria heading but no list yet gets a list starting at 1 right under the heading. Placeholders left
 * empty stay as `<placeholder>`; the checks report each as `SPEC_PLACEHOLDER`. With the cursor in an empty item of
 * that list (a `/` typed there opens the menu), the criterion fills that item and keeps its number.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { N } from '@nexgile/spec-editor'
import { renderEars, type EarsPatternId } from '@nexgile/spec-model/ears'

/** A requirement heading as `parseRequirementsMd` reads one (`### Requirement 2: Sign in`, `## 2. Sign in`). */
const REQUIREMENT_HEADING = /^(?:Requirement\s+\d+(?:\.\d+)?(?:\s*[:.\-–—]?\s*.*)?|\d+(?:\.\d+)?[.)]?\s+.+)$/i
const CRITERIA_HEADING = /^acceptance criteria\s*$/i

export type EarsFields = Parameters<typeof renderEars>[1]

export interface CriteriaPlace {
  /** The requirement's heading text. */
  requirement: string
  /** The number the new criterion gets. */
  number: number
  /** Where the new item (or, without a list, the new list) is inserted. */
  insertAt: number
  /** Whether a list exists: the item goes inside it; else a new list goes at `insertAt`. */
  hasList: boolean
  /** The text position of the empty item the cursor is in, which the criterion fills (its number kept). */
  fillAt?: number
}

interface TopBlock {
  node: ProseMirrorNode
  pos: number
}

function topBlocks(doc: ProseMirrorNode): TopBlock[] {
  const blocks: TopBlock[] = []
  doc.forEach((node, offset) => blocks.push({ node, pos: offset }))
  return blocks
}

const headingLevel = (node: ProseMirrorNode) => (node.type.name === N.heading ? Number(node.attrs.level ?? 0) : 0)

/** The numbers of an ordered list's items as the serializer writes them: the first is the start, others their own or the one after. */
export function listNumbers(list: ProseMirrorNode): number[] {
  const out: number[] = []
  list.forEach((item, _offset, index) => {
    const own = item.attrs.number
    const number = index === 0 ? Number(list.attrs.start ?? 1) : Number.isInteger(own) && own >= 0 ? (own as number) : out[index - 1]! + 1
    out.push(number)
  })
  return out
}

/** Where a criterion goes for the cursor at `pos` (the selection's start), or null outside a requirement with Acceptance Criteria. */
export function criteriaPlaceAt(state: EditorState, pos = state.selection.from): CriteriaPlace | null {
  const blocks = topBlocks(state.doc)
  const at = blocks.findIndex((b) => pos >= b.pos && pos <= b.pos + b.node.nodeSize)
  if (at === -1) return null
  // the requirement: the nearest heading of level 2 to 4 above the cursor that names one
  let start = -1
  for (let k = at; k >= 0; k--) {
    const level = headingLevel(blocks[k]!.node)
    if (level >= 2 && level <= 4 && REQUIREMENT_HEADING.test(blocks[k]!.node.textContent.trim()) && !CRITERIA_HEADING.test(blocks[k]!.node.textContent.trim())) {
      start = k
      break
    }
    if (level === 1) return null
  }
  if (start === -1) return null
  const requirementLevel = headingLevel(blocks[start]!.node)
  let end = blocks.length
  for (let k = start + 1; k < blocks.length; k++) {
    const level = headingLevel(blocks[k]!.node)
    if (level > 0 && level <= requirementLevel) {
      end = k
      break
    }
  }
  const criteria = blocks.slice(start + 1, end).findIndex((b) => headingLevel(b.node) > 0 && CRITERIA_HEADING.test(b.node.textContent.trim()))
  if (criteria === -1) return null
  const heading = start + 1 + criteria
  // the list: the first ordered list after the heading, before any other heading
  let list: TopBlock | null = null
  for (let k = heading + 1; k < end; k++) {
    const block = blocks[k]!
    if (headingLevel(block.node) > 0) break
    if (block.node.type.name === N.orderedList) {
      list = block
      break
    }
  }
  const requirement = blocks[start]!.node.textContent.trim()
  if (!list) return { requirement, number: 1, insertAt: blocks[heading]!.pos + blocks[heading]!.node.nodeSize, hasList: false }
  const numbers = listNumbers(list.node)
  const place: CriteriaPlace = { requirement, number: Math.max(...numbers) + 1, insertAt: list.pos + list.node.nodeSize - 1, hasList: true }
  // the cursor in an empty item of this list: fill it
  const $pos = state.doc.resolve(Math.min(pos, state.doc.content.size))
  if ($pos.parent.isTextblock && $pos.parent.content.size === 0 && $pos.depth === 3 && $pos.node(1) === list.node && $pos.node(2).type.name === N.listItem) {
    return { ...place, number: numbers[$pos.index(1)]!, fillAt: $pos.start() }
  }
  return place
}

/** The criterion's text: the pattern with the fields given, other placeholders as they are. */
export function earsCriterionText(pattern: EarsPatternId, fields: EarsFields = {}): string {
  return renderEars(pattern, fields)
}

/** The transaction that inserts the criterion at `place`, with the cursor at its end. */
export function insertEarsCriterion(state: EditorState, place: CriteriaPlace, text: string): Transaction {
  const { schema } = state
  const paragraph = schema.nodes[N.paragraph]!.create(null, text ? schema.text(text) : null)
  const tr = state.tr
  if (place.fillAt !== undefined) {
    if (text) tr.insertText(text, place.fillAt)
    return tr.setSelection(TextSelection.create(tr.doc, place.fillAt + text.length)).scrollIntoView()
  }
  // the text starts inside the item's paragraph: one step in for the item, one for the paragraph (and one for a new list)
  let textStart: number
  if (place.hasList) {
    tr.insert(place.insertAt, schema.nodes[N.listItem]!.create({ number: place.number }, paragraph))
    textStart = place.insertAt + 2
  } else {
    const item = schema.nodes[N.listItem]!.create(null, paragraph)
    tr.insert(place.insertAt, schema.nodes[N.orderedList]!.create({ start: place.number }, item))
    textStart = place.insertAt + 3
  }
  return tr.setSelection(TextSelection.create(tr.doc, textStart + text.length)).scrollIntoView()
}
