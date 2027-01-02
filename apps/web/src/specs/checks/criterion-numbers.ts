/**
 * The numbers of the acceptance criteria while people edit them in place. A criterion's id is its number as written
 * (`2.3` is item 3 of Requirement 2), and designs, tasks and tests name it, so:
 *
 * - **The page shows the number that is written.** A browser counts a list's items 1, 2, 3 whatever their numbers are:
 *   after criterion 2 was deleted, 3 was shown as 2. Each item whose written number is not the one the browser would
 *   count gets it as the `value` of its `<li>`, a decoration, so the document does not change.
 * - **An edit keeps the number of every criterion that was there.** A criterion that is new gets the number after the one
 *   above it or, where another criterion has that number, the next free one, as Insert EARS criterion gives it. Before,
 *   Enter behind criterion 2 made a second criterion 3 (the checks' `SPEC101`), and Backspace that split the list made
 *   the ones below start at 1 again.
 *   Who writes a new one in front of the words of another, and then presses Enter between them, leaves the number with the
 *   words that were there when the caret came: what names 1.1 does not name the new sentence (WLK-6).
 * - **Two lists put together have each number once.** A criterion that comes under another list's gets a new number when
 *   one above it has the same: its number named two criteria before.
 *
 * - **On the page of a feature a list of bullets that somebody begins there becomes a numbered one** (DPH-1, with
 *   `specs.full_depth`): a criterion has a number, and the list is where it comes from.
 *
 * Only what this person changes here is numbered: what comes from others, and undo, arrive through co-editing with their
 * numbers. Criteria that are written with their ID first (`2.3 WHEN …`) are named by that ID, and are left alone. Other
 * numbered lists count as in any text.
 *
 * All of this runs at every key, also in a document of thousands of criteria. So a block is read once and remembered (the
 * editor keeps the object of a block that did not change), and no position is looked up in the document: the editor finds
 * one by counting the blocks before it.
 */
import { N } from '@nexgile/spec-editor'
import { isCriteriaHeading } from '@nexgile/spec-editor/requirement-place'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Mapping } from '@tiptap/pm/transform'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import { isWholeCriteriaHeading } from '@nexgile/spec-model/requirement-form'
import { listNumbers, requirementIdOfHeading, writtenItemOf } from './ears-insert'

interface CriterionItem {
  node: ProseMirrorNode
  list: ProseMirrorNode
  /** The position before the item, and before its list. */
  pos: number
  listPos: number
  /** Whether it is its list's first item, whose number is the list's start. */
  first: boolean
  /** The number the Markdown has for it. */
  number: number
}

interface Heading {
  isCriteria: boolean
  requirementId: string | null
}

const headings = new WeakMap<ProseMirrorNode, Heading>()

function readHeading(node: ProseMirrorNode): Heading {
  let heading = headings.get(node)
  if (!heading) {
    const text = node.textContent.trim()
    const level = Number(node.attrs.level ?? 0)
    heading = { isCriteria: isCriteriaHeading(text), requirementId: level >= 2 && level <= 4 ? requirementIdOfHeading(text) : null }
    headings.set(node, heading)
  }
  return heading
}

const labels = new WeakMap<ProseMirrorNode, boolean>()

/** Whether a block is such a label: read once for each paragraph, for every key asks it of the whole text. */
function isCriteriaLabel(block: ProseMirrorNode): boolean {
  if (block.type.name !== N.paragraph || block.childCount === 0) return false
  let is = labels.get(block)
  if (is === undefined) labels.set(block, (is = readLabel(block)))
  return is
}

/** **Acceptance Criteria:** as a line in bold, or with its colon, in the place of the heading. */
function readLabel(block: ProseMirrorNode): boolean {
  if (!isWholeCriteriaHeading(block.textContent)) return false
  if (block.textContent.trim().endsWith(':')) return true
  let isBold = true
  block.forEach((child) => {
    isBold &&= child.marks.some((mark) => mark.type.name === N.bold)
  })
  return isBold
}

/** Whether an item of the list is written with its ID first; it depends on the requirement that the list is under. */
const writtenLists = new WeakMap<ProseMirrorNode, { requirementId: string; written: boolean }>()

function isWritten(list: ProseMirrorNode, requirementId: string): boolean {
  const known = writtenLists.get(list)
  if (known?.requirementId === requirementId) return known.written
  let written = false
  list.forEach((item) => {
    written ||= writtenItemOf(item.textContent, requirementId) !== null
  })
  writtenLists.set(list, { requirementId, written })
  return written
}

const criteria = new WeakMap<ProseMirrorNode, readonly (readonly CriterionItem[])[]>()

/** The numbered criteria of each requirement of `doc`, in order: every top-level numbered list under its Acceptance Criteria. */
export function criteriaOf(doc: ProseMirrorNode): readonly (readonly CriterionItem[])[] {
  let found = criteria.get(doc)
  if (!found) criteria.set(doc, (found = readCriteria(doc)))
  return found
}

function readCriteria(doc: ProseMirrorNode): CriterionItem[][] {
  const requirements: CriterionItem[][] = []
  let requirementId: string | null = null
  let requirementLevel = 0
  let items: CriterionItem[] | null = null
  let written = false
  let inCriteria = false
  doc.forEach((block, offset) => {
    if (block.type.name === N.heading) {
      const level = Number(block.attrs.level ?? 0)
      const { isCriteria, requirementId: id } = readHeading(block)
      inCriteria = isCriteria
      if (id !== null || level <= requirementLevel) {
        requirementId = id
        requirementLevel = id === null ? 0 : level
        items = null
        written = false
      }
      return
    }
    if (requirementId !== null && isCriteriaLabel(block)) {
      inCriteria = true
      return
    }
    if (!inCriteria || requirementId === null || block.type.name !== N.orderedList || written) return
    written = isWritten(block, requirementId)
    if (written) {
      if (items) requirements.splice(requirements.indexOf(items), 1)
      return
    }
    if (!items) requirements.push((items = []))
    const into = items
    const numbers = listNumbers(block)
    block.forEach((node, at, index) => into.push({ node, list: block, pos: offset + 1 + at, listPos: offset, first: index === 0, number: numbers[index]! }))
  })
  return requirements
}

const hasText = (node: ProseMirrorNode) => node.textContent.trim() !== ''

/** The item of a list of the page that the caret is in, and its words when the caret came. */
interface Entered {
  pos: number
  words: string
}

/** The same as `was`, moved with `mapping`, while the caret stays in it: its words are read once, when the caret comes. */
function enteredNow(state: EditorState, was: Entered | null = null, mapping: Mapping | null = null): Entered | null {
  const { $head } = state.selection
  if ($head.depth < 3 || $head.node(1).type.name !== N.orderedList) return null
  const pos = $head.before(2)
  return { pos, words: was && mapping?.map(was.pos, 1) === pos ? was.words : $head.node(2).textContent.trim() }
}

/**
 * Gives the criteria of `tr.doc` their numbers: those of `before` keep theirs, wherever `mapping` puts them. `entered` is the
 * criterion that the caret was in before. True when something was to change.
 */
export function numberCriteria(tr: Transaction, before: ProseMirrorNode, mapping: Mapping, entered: Entered | null = null): boolean {
  const kept = new Map<number, number>()
  const nodes = new Map<number, ProseMirrorNode>()
  /** The list each of them was in, by its position before. */
  const lists = new Map<number, number>()
  let here: number | null = null
  for (const item of criteriaOf(before).flat()) {
    const at = mapping.mapResult(item.pos, 1)
    if (at.deletedAfter) continue
    kept.set(at.pos, item.number)
    nodes.set(at.pos, item.node)
    lists.set(at.pos, item.listPos)
    if (item.pos === entered?.pos) here = at.pos
  }
  let changed = false
  for (const items of criteriaOf(tr.doc)) {
    // Enter in front of a criterion's words leaves an item above it, empty or with what was written there: the number stays with the words
    items.forEach((item, i) => {
      const next = items[i + 1]
      const number = kept.get(item.pos)
      if (number === undefined || !next || kept.has(next.pos) || !hasText(next.node)) return
      const words = next.node.textContent
      if (hasText(item.node) ? item.pos !== here || words.trim() !== entered!.words : words !== nodes.get(item.pos)!.textContent) return
      kept.delete(item.pos)
      kept.set(next.pos, number)
    })
    // Of two lists that were put together, the one above keeps its numbers
    const above = new Set<number>()
    let list: number | undefined
    for (const item of items) {
      if (item.first) list = undefined
      const number = kept.get(item.pos)
      if (number === undefined) continue
      list ??= lists.get(item.pos)
      if (above.has(number) && lists.get(item.pos) !== list) kept.delete(item.pos)
      else above.add(number)
    }
    const used = new Set(items.flatMap((item) => kept.get(item.pos) ?? []))
    let last = 0
    /** What the serializer writes for the next item without a number of its own. */
    let follows = 1
    for (const [i, item] of items.entries()) {
      let number = kept.get(item.pos)
      if (number === undefined) {
        const own = item.node.attrs.number as number | null
        const wanted = own ?? (item.first && i === 0 ? item.number : last + 1)
        number = used.has(wanted) ? Math.max(...used) + 1 : wanted
        used.add(number)
      }
      last = number
      if (item.first && Number(item.list.attrs.start ?? 1) !== number) {
        tr.setNodeMarkup(item.listPos, undefined, { ...item.list.attrs, start: number })
        changed = true
      }
      const own = item.node.attrs.number as number | null
      if (own === null ? !item.first && follows !== number : own !== number) {
        tr.setNodeMarkup(item.pos, undefined, { ...item.node.attrs, number })
        changed = true
      }
      follows = number + 1
    }
  }
  return changed
}

/** Each criterion whose written number is not the one a browser counts, with that number. */
export function numberDecorations(doc: ProseMirrorNode): DecorationSet {
  const shown: Decoration[] = []
  let counted = 0
  for (const item of criteriaOf(doc).flat()) {
    counted = item.first ? item.number : counted + 1
    if (counted === item.number) continue
    shown.push(Decoration.node(item.pos, item.pos + item.node.nodeSize, { value: String(item.number) }))
    counted = item.number
  }
  return shown.length > 0 ? DecorationSet.create(doc, shown) : DecorationSet.empty
}

interface NumbersState {
  shown: DecorationSet
  entered: Entered | null
}

const numbersKey = new PluginKey<NumbersState>('specCriterionNumbers')

/** Whether co-editing brought `tr`: another person's change, an undo, or the document as it was read. */
const fromElsewhere = (tr: Transaction) => tr.getMeta(ySyncPluginKey) !== undefined

/**
 * The list of bullets that somebody begins under a criteria heading, as a numbered list. Only one that begins there: its first
 * item is still empty, and there was none before. True when something was to change.
 */
export function numberNewBullets(tr: Transaction, before: ProseMirrorNode): boolean {
  let inCriteria = false
  let hasList = false
  let at: number | null = null
  tr.doc.forEach((block, pos) => {
    if (block.type.name === N.heading) {
      inCriteria = readHeading(block).isCriteria
      hasList = false
    } else if (isCriteriaLabel(block)) {
      inCriteria = true
      hasList = false
    } else if (block.type.name === N.orderedList) hasList = true
    else if (block.type.name === N.bulletList) {
      if (inCriteria && !hasList && block.childCount === 1 && !hasText(block)) at = pos
      hasList = true
    }
  })
  if (at === null) return false
  const same = at < before.content.size ? before.nodeAt(at) : null
  if (same?.type.name === N.bulletList) return false
  tr.setNodeMarkup(at, tr.doc.type.schema.nodes[N.orderedList], { start: 1 })
  return true
}

/** `numbersBullets`: a list of bullets under a criteria heading becomes a numbered one (asked at each edit). */
export function criterionNumbersPlugin(numbersBullets: () => boolean = () => false): Plugin<NumbersState> {
  return new Plugin<NumbersState>({
    key: numbersKey,
    state: {
      init: (_config, state) => ({ shown: numberDecorations(state.doc), entered: enteredNow(state) }),
      apply: (tr, { shown, entered }, _before, state) => ({
        shown: tr.docChanged ? numberDecorations(tr.doc) : shown,
        entered: enteredNow(state, entered, tr.mapping),
      }),
    },
    props: {
      decorations: (state) => numbersKey.getState(state)?.shown,
    },
    appendTransaction(transactions: readonly Transaction[], before: EditorState, after: EditorState): Transaction | null {
      if (!transactions.some((tr) => tr.docChanged) || transactions.some(fromElsewhere)) return null
      const mapping = new Mapping()
      for (const tr of transactions) mapping.appendMapping(tr.mapping)
      const tr = after.tr
      const isNumbered = numbersBullets() && numberNewBullets(tr, before.doc)
      return numberCriteria(tr, before.doc, mapping, numbersKey.getState(before)?.entered) || isNumbered ? tr : null
    },
  })
}
