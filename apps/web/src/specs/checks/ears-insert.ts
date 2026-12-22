/**
 * Insert EARS criterion (SPC-08 step 6), without React: where a new criterion goes and the transaction that puts it
 * there. It goes at the end of the Acceptance Criteria list of the requirement the cursor is in, as `N. ` plus
 * `renderEars(id, fields)` with `N` the next free number of that list (the highest number written there plus one):
 * an existing number never changes, since the grammar's criterion ids are the numbers as written. A requirement with
 * an Acceptance Criteria heading but no list yet gets a list starting at 1 right under the heading. Placeholders left
 * empty stay as `<placeholder>`; the checks report each as `SPEC_PLACEHOLDER`. With the cursor in an empty item of
 * that list (a `/` typed there opens the menu), the criterion fills that item and keeps its number.
 *
 * GRN-9: a requirement with a stable ID (`### REQ-CHK-003: …`) works the same; its criterion's ID is `AC-CHK-003.<N>`.
 * Criteria written with their ID first (`- AC-CHK-003.2: …`, `- 3.2 …`) count too, so the next free number is never
 * one already written; when such a bulleted list is the requirement's only list, a stable requirement's new criterion
 * goes at its end, its ID written first like the others.
 *
 * LNG-3: in a German or French document the headings are in its language (`Anforderung 3`, `Critères d'acceptation`),
 * and the criterion is written with that language's pattern.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { N } from '@nexgile/spec-editor'
import { renderEars, type EarsPatternId } from '@nexgile/spec-model/ears'
import { englishRequirementHeading, isTranslatedHeading, type SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { criterionIdFor, isStableRequirementId, parseStableCriterionId, STABLE_CRITERION_ID_SOURCE, STABLE_REQUIREMENT_ID_SOURCE } from '@nexgile/spec-model/requirement-ids'

/**
 * A requirement heading as `parseRequirementsMd` reads one (`### Requirement 2: Sign in`, `## 2. Sign in`, and GRN-9's
 * `### REQ-CHK-002: Sign in`), with its ID.
 */
const REQUIREMENT_HEADING = new RegExp(
  `^(?:Requirement\\s+(\\d+(?:\\.\\d+)?)(?:\\s*[:.\\-–—]?\\s*.*)?|(\\d+(?:\\.\\d+)?)[.)]?\\s+.+|(?:Requirement\\s+)?(${STABLE_REQUIREMENT_ID_SOURCE})(?![\\w-]).*)$`,
  'i',
)
const isCriteriaHeading = (text: string) => /^acceptance criteria\s*$/i.test(text) || isTranslatedHeading('criteria', text)
/** A criterion written with its ID first, as the grammar reads one (`2.3 WHEN …`, `AC-CHK-002.3: WHEN …`). */
const WRITTEN_ID = new RegExp(`^(?:(\\d+)\\.(\\d+)|(${STABLE_CRITERION_ID_SOURCE}))[.):]?\\s`, 'i')

/** The ID of a requirement heading's text (`2`, `REQ-CHK-002`), or null when it is not one. */
export function requirementIdOfHeading(text: string): string | null {
  if (isCriteriaHeading(text.trim())) return null
  const t = englishRequirementHeading(text.trim())
  const m = REQUIREMENT_HEADING.exec(t)
  if (!m) return null
  return m[1] ?? m[2] ?? m[3]!.toUpperCase()
}

/** The item number of a criterion of `requirementId` written with its ID first, or null. */
export function writtenItemOf(text: string, requirementId: string): number | null {
  const m = WRITTEN_ID.exec(`${text.trim()} `)
  if (!m) return null
  if (m[3]) {
    const stable = parseStableCriterionId(m[3])
    return stable && stable.requirementId === requirementId ? stable.item : null
  }
  return String(Number(m[1])) === requirementId ? Number(m[2]) : null
}

export type EarsFields = Parameters<typeof renderEars>[1]

export interface CriteriaPlace {
  /** The requirement's heading text. */
  requirement: string
  /** GRN-9: its ID (`2`, `REQ-CHK-002`). */
  requirementId: string
  /** The number the new criterion gets. */
  number: number
  /** GRN-9: the new criterion's ID (`2.4`, `AC-CHK-002.4`). */
  criterionId: string
  /**
   * GRN-9: the list is a bulleted one whose criteria are written with their ID first: the new item is too
   * (`AC-CHK-002.4: …`). Absent: a numbered list.
   */
  writtenIds?: boolean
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
  // the requirement: the nearest heading of level 2 to 4 above the cursor that names one, unless a heading of its
  // level or above lies between (GRN-9: the cursor is then in another section, such as Behaviour and rules)
  let start = -1
  let requirementId = ''
  let crossed = Infinity
  for (let k = at; k >= 0; k--) {
    const level = headingLevel(blocks[k]!.node)
    const id = level >= 2 && level <= 4 ? requirementIdOfHeading(blocks[k]!.node.textContent) : null
    if (id !== null) {
      if (crossed <= level) return null
      start = k
      requirementId = id
      break
    }
    if (level === 1) return null
    if (level > 0) crossed = Math.min(crossed, level)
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
  const criteria = blocks.slice(start + 1, end).findIndex((b) => headingLevel(b.node) > 0 && isCriteriaHeading(b.node.textContent.trim()))
  if (criteria === -1) return null
  const heading = start + 1 + criteria
  // the list: the first ordered list after the heading, before any other heading; GRN-9: the numbers of criteria
  // written with their ID first count too, and a bulleted list of them is the list when there is no ordered one
  let list: TopBlock | null = null
  let written: TopBlock | null = null
  const writtenNumbers: number[] = []
  for (let k = heading + 1; k < end; k++) {
    const block = blocks[k]!
    if (headingLevel(block.node) > 0) break
    const kind = block.node.type.name
    if (kind === N.orderedList || kind === N.bulletList) {
      let found = false
      block.node.forEach((item) => {
        const n = writtenItemOf(item.textContent, requirementId)
        if (n !== null) {
          writtenNumbers.push(n)
          found = true
        }
      })
      if (kind === N.bulletList && found) written ??= block
    } else if (kind === N.paragraph) {
      const n = writtenItemOf(block.node.textContent, requirementId)
      if (n !== null) writtenNumbers.push(n)
    }
    if (kind === N.orderedList) list ??= block
  }
  const requirement = blocks[start]!.node.textContent.trim()
  const after = (numbers: number[]) => Math.max(0, ...numbers, ...writtenNumbers) + 1
  const withId = (place: Omit<CriteriaPlace, 'requirement' | 'requirementId' | 'criterionId'>): CriteriaPlace => ({
    requirement,
    requirementId,
    criterionId: criterionIdFor(requirementId, place.number),
    ...place,
  })
  if (!list && written && isStableRequirementId(requirementId)) {
    return withId({ number: after([]), insertAt: written.pos + written.node.nodeSize - 1, hasList: true, writtenIds: true })
  }
  if (!list) return withId({ number: after([]), insertAt: blocks[heading]!.pos + blocks[heading]!.node.nodeSize, hasList: false })
  const numbers = listNumbers(list.node)
  const place: CriteriaPlace = withId({ number: after(numbers), insertAt: list.pos + list.node.nodeSize - 1, hasList: true })
  // the cursor in an empty item of this list: fill it
  const $pos = state.doc.resolve(Math.min(pos, state.doc.content.size))
  if ($pos.parent.isTextblock && $pos.parent.content.size === 0 && $pos.depth === 3 && $pos.node(1) === list.node && $pos.node(2).type.name === N.listItem) {
    const number = numbers[$pos.index(1)]!
    return { ...place, number, criterionId: criterionIdFor(requirementId, number), fillAt: $pos.start() }
  }
  return place
}

/** The text an item gets: with its ID first in a list of criteria written so (`AC-CHK-002.4: WHEN …`), else as it is. */
export function criterionItemText(place: Pick<CriteriaPlace, 'writtenIds' | 'criterionId'>, text: string): string {
  return place.writtenIds ? `${place.criterionId}: ${text}` : text
}

/** The criterion's text: the pattern of the document's language with the fields given, other placeholders as they are. */
export function earsCriterionText(pattern: EarsPatternId, fields: EarsFields = {}, language: SpecLanguage = 'en'): string {
  return renderEars(pattern, fields, language)
}

/** The transaction that inserts the criterion at `place`, with the cursor at its end. */
export function insertEarsCriterion(state: EditorState, place: CriteriaPlace, criterion: string): Transaction {
  const { schema } = state
  const text = place.fillAt === undefined ? criterionItemText(place, criterion) : criterion
  const paragraph = schema.nodes[N.paragraph]!.create(null, text ? schema.text(text) : null)
  const tr = state.tr
  if (place.fillAt !== undefined) {
    if (text) tr.insertText(text, place.fillAt)
    return tr.setSelection(TextSelection.create(tr.doc, place.fillAt + text.length)).scrollIntoView()
  }
  // the text starts inside the item's paragraph: one step in for the item, one for the paragraph (and one for a new list)
  let textStart: number
  if (place.hasList) {
    tr.insert(place.insertAt, schema.nodes[N.listItem]!.create(place.writtenIds ? null : { number: place.number }, paragraph))
    textStart = place.insertAt + 2
  } else {
    const item = schema.nodes[N.listItem]!.create(null, paragraph)
    tr.insert(place.insertAt, schema.nodes[N.orderedList]!.create({ start: place.number }, item))
    textStart = place.insertAt + 3
  }
  return tr.setSelection(TextSelection.create(tr.doc, textStart + text.length)).scrollIntoView()
}
