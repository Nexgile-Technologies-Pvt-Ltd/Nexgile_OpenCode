/**
 * The number of each acceptance criterion, and of each rule of a feature, as a button that shows everything connected to it (LNK-3):
 * **1.3** in place of the "3." that a list counts. Decorations: the document, its text and its Markdown stay as they are, and a copied
 * passage does not hold them. The number is drawn by the style sheet from `data-number`, so what stands in an item is still only its words.
 * Who has no connections here (a guest, somebody with a part of the project) reads the same number, and it is no button.
 *
 * `PlaceFollower` says where they go (`setPlaceNumbers`) when the page opens and a moment after each change of the text. Between two
 * times each stays with its item; an item that was typed just now has the list's own number until then.
 *
 * A document can have thousands of them, and this runs at every key: what stands outside of the words that were written is moved along
 * and never drawn anew (`follow`).
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import type { Mapping } from '@tiptap/pm/transform'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { parseStableCriterionId } from '@nexgile/spec-model/requirement-ids'
import { writtenAnchorId } from '@nexgile/spec-model/source-anchors'
import { editMapping, passable } from '../editor/edit-mapping'
import { beforeOf, topBlocks } from '../editor/top-blocks'
import type { PlacedAnchor } from '../sources/source-marks'
import { placeKey } from './connections-model'

export interface PlaceNumber {
  /** The place, as the platform names it. */
  anchor: string
  /** The number in few letters: `1.3`, `001.3`. */
  number: string
  /** Its line begins with the number already: the button is a picture then. */
  isWritten: boolean
  /** Before the item of the list, or, for a place outside of any, before its paragraph. */
  pos: number
}

interface NumbersMeta {
  numbers: readonly PlaceNumber[]
  /** "Connections of 1.3", or "Connections of criterion 3 of MAT-001". */
  label(number: string, anchor: string): string
  /** What a press of a number does; null: the numbers are only read. */
  open: ((anchor: string) => void) | null
}
interface NumbersState extends NumbersMeta {
  decorations: DecorationSet
}

export const placeNumbersKey = new PluginKey<NumbersState>('specPlaceNumbers')

/** Texts whose requirements have numbers. A design is connected as a whole. */
const NUMBERED: ReadonlySet<string> = new Set(['requirements', 'bugfix', 'feature'])
export const hasPlaceNumbers = (kind: string): boolean => NUMBERED.has(kind)

const isItem = (node: ProseMirrorNode | null | undefined) => node?.type.name === 'listItem'

/** The numbers of the places that have one: criteria, and requirements that are a line of their own and no heading. */
export function numbersOfPlaces(doc: ProseMirrorNode, places: readonly PlacedAnchor[]): PlaceNumber[] {
  const taken = new Set<number>()
  const blocks = topBlocks(doc)
  return places.flatMap(({ anchor, from }) => {
    if (anchor.kind === 'heading') return []
    const place = blocks.resolve(Math.min(from, doc.content.size))
    const { at } = place
    const [block, depth] = at.parent.isTextblock ? [at.parent, at.depth] : [at.nodeAfter, at.depth + 1]
    if (!block?.isTextblock || block.type.name === 'heading') return []
    const isFirst = depth > 0 && isItem(at.node(depth - 1)) && at.index(depth - 1) === 0
    const pos = isFirst ? beforeOf(place, depth - 1) : at.depth === depth ? beforeOf(place, depth) : at.pos + place.offset
    // two places on one line: the first one has the button
    if (taken.has(pos)) return []
    taken.add(pos)
    const written = writtenAnchorId(anchor.id).id
    return [{ anchor: anchor.id, number: placeKey(anchor.id), isWritten: block.textContent.trimStart().toUpperCase().startsWith(written.toUpperCase()), pos }]
  })
}

/** What the button of a place is called: a criterion with a lasting number is told with its requirement, as `001.3` alone says too little to who hears it. */
export function placeWords(number: string, anchor: string, t: (key: string, values: Record<string, unknown>) => string): string {
  const of = parseStableCriterionId(writtenAnchorId(anchor).id)
  if (!of) return t('specs.connections.number', { place: number })
  return t('specs.connections.numberOfCriterion', { number: of.item, requirement: of.requirementId.replace(/^REQ-/, '') })
}

const SVG = 'http://www.w3.org/2000/svg'
/** The picture of the button **Connections** (lucide's Waypoints), in a 24 by 24 box. */
const circle = (x: number, y: number) => `M${x} ${y - 2.5}a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5`
const WAYPOINTS = `${circle(12, 4.5)}M10.2 6.3l-3.9 3.9${circle(4.5, 12)}M7 12h10${circle(19.5, 12)}M13.8 17.7l3.9-3.9${circle(12, 19.5)}`

/** The button of a place, or only its number where a press leads nowhere. */
export function numberElement(place: Pick<PlaceNumber, 'anchor' | 'number' | 'isWritten'>, { label, open }: Pick<NumbersMeta, 'label' | 'open'>, doc: Document = document): HTMLElement {
  if (!open) {
    const only = doc.createElement('span')
    only.contentEditable = 'false'
    only.className = 'spec-place-number'
    only.setAttribute('data-number', place.number)
    return passable(only, doc)
  }
  const button = doc.createElement('button')
  button.type = 'button'
  button.contentEditable = 'false'
  button.className = 'spec-place-number'
  button.setAttribute('data-place-number', place.anchor)
  const words = label(place.number, place.anchor)
  button.setAttribute('aria-label', words)
  button.title = words
  if (place.isWritten) {
    const icon = doc.createElementNS(SVG, 'svg')
    icon.setAttribute('viewBox', '0 0 24 24')
    icon.setAttribute('aria-hidden', 'true')
    const path = doc.createElementNS(SVG, 'path')
    path.setAttribute('d', WAYPOINTS)
    icon.appendChild(path)
    button.append(icon)
  } else button.setAttribute('data-number', place.number)
  // a press keeps the caret where it was
  button.addEventListener('mousedown', (event) => event.preventDefault())
  button.addEventListener('click', (event) => {
    event.preventDefault()
    // the press is no press in the text
    event.stopPropagation()
    open(place.anchor)
  })
  return passable(button, doc)
}

/** A place has its number once, also where the text names it twice: at the first of them that is a line. */
function drawnOf(doc: Pick<ProseMirrorNode, 'content' | 'nodeAt'>, meta: NumbersMeta, places: readonly PlaceNumber[]): Decoration[] {
  const seen = new Set<string>()
  return places.flatMap((place) => {
    if (seen.has(place.anchor)) return []
    const node = place.pos < doc.content.size ? doc.nodeAt(place.pos) : null
    const inItem = isItem(node)
    // a line that begins with its number has it already
    if (!node || !(inItem || node.isTextblock) || (place.isWritten && !meta.open)) return []
    seen.add(place.anchor)
    const key = `place-number:${place.anchor}:${place.isWritten}:${meta.label(place.number, place.anchor)}`
    return [
      Decoration.node(place.pos, place.pos + node.nodeSize, { class: inItem ? 'spec-numbered' : 'spec-numbered-line' }, { placeAnchor: place.anchor }),
      Decoration.widget(place.pos + 1, () => numberElement(place, meta), { side: -1, key, ignoreSelection: true, stopEvent: () => true, placeAnchor: place.anchor, placeNumber: place.number }),
    ]
  })
}

function draw(doc: ProseMirrorNode, meta: NumbersMeta): DecorationSet {
  const decorations = drawnOf({ content: doc.content, nodeAt: topBlocks(doc).nodeAt }, meta, meta.numbers)
  return decorations.length > 0 ? DecorationSet.create(doc, decorations) : DecorationSet.empty
}

/** An edit of more steps than this, such as a long list that gets other numbers, draws all of them again. */
const STEPS_MAX = 50

/**
 * `draw` after an edit, with everything that the edit did not write kept as it is. A place is in what was written when its line holds an
 * end of it, or begins in it.
 */
function follow(doc: ProseMirrorNode, value: NumbersState, numbers: readonly PlaceNumber[], mapping: Mapping): DecorationSet {
  if (mapping.maps.length > STEPS_MAX) return draw(doc, { ...value, numbers })
  /** The places that are drawn again. */
  const anchors = new Set<string>()
  const written: { from: number; to: number }[] = []
  for (const [i, map] of mapping.maps.entries()) {
    const after = mapping.slice(i + 1)
    map.forEach((_from, _to, from, to) => written.push({ from: after.map(from, -1), to: after.map(to, 1) }))
  }
  for (const { from, to } of written) {
    const at = doc.resolve(from)
    const around = new Set(Array.from({ length: at.depth }, (_, i) => at.before(i + 1)))
    for (const { anchor, pos } of numbers) if (around.has(pos) || (pos >= from - 1 && pos <= to)) anchors.add(anchor)
  }
  // of a place that is named twice the second one has the number now
  const there = new Set(numbers.map((place) => place.anchor))
  if (numbers.length < value.numbers.length) {
    const gone = new Map<string, number>()
    for (const { anchor } of value.numbers) gone.set(anchor, (gone.get(anchor) ?? 0) + 1)
    for (const { anchor } of numbers) gone.set(anchor, gone.get(anchor)! - 1)
    for (const [anchor, count] of gone) if (count > 0 && there.has(anchor)) anchors.add(anchor)
  }
  const kept = value.decorations.map(mapping, doc)
  const again = numbers.filter((place) => anchors.has(place.anchor))
  const old = [
    ...again.flatMap(({ pos }) => kept.find(pos, pos + 1, (spec) => anchors.has(spec.placeAnchor as string))),
    ...written.flatMap(({ from, to }) => kept.find(from, to, (spec) => !there.has(spec.placeAnchor as string))),
  ]
  return kept.remove(old).add(doc, drawnOf(doc, value, again))
}

const NOTHING: NumbersState = { numbers: [], label: (number) => number, open: null, decorations: DecorationSet.empty }

function apply(tr: Transaction, value: NumbersState, state: EditorState): NumbersState {
  const meta = tr.getMeta(placeNumbersKey) as NumbersMeta | undefined
  if (meta) return { ...meta, decorations: draw(state.doc, meta) }
  if (!tr.docChanged || value.numbers.length === 0) return value
  const mapping = editMapping(tr)
  const numbers = value.numbers.flatMap((place) => {
    const at = mapping.mapResult(place.pos, 1)
    return at.deletedAfter ? [] : [at.pos === place.pos ? place : { ...place, pos: at.pos }]
  })
  return { ...value, numbers, decorations: follow(state.doc, value, numbers, mapping) }
}

export const placeNumbersPlugin = (): Plugin<NumbersState> =>
  new Plugin<NumbersState>({
    key: placeNumbersKey,
    state: { init: () => NOTHING, apply: (tr, value, _old, state) => apply(tr, value, state) },
    props: { decorations: (state) => placeNumbersKey.getState(state)?.decorations ?? DecorationSet.empty },
  })

/** The transaction that draws the numbers; none takes them away. */
export const setPlaceNumbers = (tr: Transaction, meta: NumbersMeta | null): Transaction => tr.setMeta(placeNumbersKey, meta ?? NOTHING).setMeta('addToHistory', false)

/** Whether `numbers` are drawn already, so that nothing has to be drawn again. */
export function showsNumbers(state: EditorState, numbers: readonly PlaceNumber[]): boolean {
  const shown = placeNumbersKey.getState(state)?.numbers ?? []
  return shown.length === numbers.length && shown.every((a, i) => a.anchor === numbers[i]!.anchor && a.pos === numbers[i]!.pos && a.isWritten === numbers[i]!.isWritten)
}
