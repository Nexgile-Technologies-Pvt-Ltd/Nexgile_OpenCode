/**
 * The number of each acceptance criterion, and of each rule of a feature, as a button that shows everything connected to it (LNK-3):
 * **1.3** in place of the "3." that a list counts. Decorations: the document, its text and its Markdown stay as they are, and a copied
 * passage does not hold them. The number is drawn by the style sheet from `data-number`, so what stands in an item is still only its words.
 *
 * `PlaceFollower` says where they go (`setPlaceNumbers`) when the page opens and a moment after each change of the text. Between two
 * times each stays with its item; an item that was typed just now has the list's own number until then.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { writtenAnchorId } from '@nexgile/spec-model/source-anchors'
import { editMapping } from '../editor/edit-mapping'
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
  /** "Connections of 1.3". */
  label(number: string): string
  open(anchor: string): void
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
  return places.flatMap(({ anchor, from }) => {
    if (anchor.kind === 'heading') return []
    const at = doc.resolve(Math.min(from, doc.content.size))
    const [block, depth] = at.parent.isTextblock ? [at.parent, at.depth] : [at.nodeAfter, at.depth + 1]
    if (!block?.isTextblock || block.type.name === 'heading') return []
    const isFirst = depth > 1 && isItem(at.node(depth - 1)) && at.index(depth - 1) === 0
    const pos = isFirst ? at.before(depth - 1) : at.depth === depth ? at.before(depth) : at.pos
    // two places on one line: the first one has the button
    if (taken.has(pos)) return []
    taken.add(pos)
    const written = writtenAnchorId(anchor.id).id
    return [{ anchor: anchor.id, number: placeKey(anchor.id), isWritten: block.textContent.trimStart().toUpperCase().startsWith(written.toUpperCase()), pos }]
  })
}

const SVG = 'http://www.w3.org/2000/svg'
/** The picture of the button **Connections** (lucide's Waypoints), in a 24 by 24 box. */
const circle = (x: number, y: number) => `M${x} ${y - 2.5}a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5`
const WAYPOINTS = `${circle(12, 4.5)}M10.2 6.3l-3.9 3.9${circle(4.5, 12)}M7 12h10${circle(19.5, 12)}M13.8 17.7l3.9-3.9${circle(12, 19.5)}`

/** The button of a place. */
export function numberElement(place: Pick<PlaceNumber, 'anchor' | 'number' | 'isWritten'>, { label, open }: Pick<NumbersMeta, 'label' | 'open'>, doc: Document = document): HTMLElement {
  const button = doc.createElement('button')
  button.type = 'button'
  button.contentEditable = 'false'
  button.className = 'spec-place-number'
  button.setAttribute('data-place-number', place.anchor)
  const words = label(place.number)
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
  return button
}

function draw(doc: ProseMirrorNode, meta: NumbersMeta): DecorationSet {
  const seen = new Set<string>()
  const decorations = meta.numbers.flatMap((place) => {
    const node = place.pos < doc.content.size ? doc.nodeAt(place.pos) : null
    const inItem = isItem(node)
    if (!node || !(inItem || node.isTextblock)) return []
    const key = `place-number:${place.anchor}:${place.isWritten}:${meta.label(place.number)}`
    if (seen.has(key)) return []
    seen.add(key)
    return [
      Decoration.node(place.pos, place.pos + node.nodeSize, { class: inItem ? 'spec-numbered' : 'spec-numbered-line' }),
      Decoration.widget(place.pos + 1, () => numberElement(place, meta), { side: -1, key, ignoreSelection: true, stopEvent: () => true, placeNumber: place.number }),
    ]
  })
  return decorations.length > 0 ? DecorationSet.create(doc, decorations) : DecorationSet.empty
}

const NOTHING: NumbersState = { numbers: [], label: (number) => number, open: () => undefined, decorations: DecorationSet.empty }

function apply(tr: Transaction, value: NumbersState, state: EditorState): NumbersState {
  const meta = tr.getMeta(placeNumbersKey) as NumbersMeta | undefined
  if (meta) return { ...meta, decorations: draw(state.doc, meta) }
  if (!tr.docChanged || value.numbers.length === 0) return value
  const mapping = editMapping(tr)
  const numbers = value.numbers.flatMap((place) => {
    const at = mapping.mapResult(place.pos, 1)
    return at.deletedAfter ? [] : [at.pos === place.pos ? place : { ...place, pos: at.pos }]
  })
  return { ...value, numbers, decorations: draw(state.doc, { ...value, numbers }) }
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
