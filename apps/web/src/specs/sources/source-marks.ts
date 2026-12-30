/**
 * The marks of sources in the text (TRC-1.3): after each place that has sources, a small button with their number, which
 * opens the Sources tab at that place. The marks are decorations: the document, its text and its Markdown stay as they
 * are, and a copied passage does not hold them.
 *
 * `useRequirementSources` hands the plugin where the marks go (`setSourceMarks`) each time the text or the sources
 * change; between two times they are mapped through every edit.
 *
 * A `MarkLook` says which marks these are: SCP-1's marks of the demands a requirement answers
 * (`demands/useDocumentDemands.ts`) and SCP-11's of what a requirement is worth and takes (`scope/useDocumentScope.ts`)
 * are the same buttons with another picture.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import type { Mapping } from '@tiptap/pm/transform'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { SourceAnchor } from '@nexgile/spec-model/source-anchors'
import { placeLines, type PlacementInput } from '../checks/placement'
import { editMapping, followWords, markBehind } from '../editor/edit-mapping'
import { topBlocks, type TopBlocks } from '../editor/top-blocks'

/** One place's mark: at the end of its line. */
export interface SourceMark {
  anchor: string
  pos: number
  count: number
  /** RUL-1.2: how many of them have to be looked at; the mark then has a sign and another colour. */
  toCheck: number
  /** What a screen reader hears: "2 sources of criterion 1.2", and how many are to check. It begins with what the mark shows. */
  label: string
  /** REG-3: one of them is a draft or replaced, or looks like it. */
  doubtful?: boolean
  /** TRC-4: "from 1 July 2027", at a place whose source does not hold yet. */
  from?: string
  /** SCP-11: words in place of the number. */
  text?: string
}

interface MarksState {
  open: (anchor: string) => void
  decorations: DecorationSet
}

type MarksMeta = { marks: readonly SourceMark[]; open: (anchor: string) => void }

/** One kind of marks: its plugin, its picture and its place among the others after the same line. */
export interface MarkLook {
  key: PluginKey<MarksState>
  /** The buttons' class and data attribute. */
  className: string
  attribute: string
  /** The picture's path, in a 16 by 16 box. */
  icon: string
  side: number
}

export const sourceMarksKey = new PluginKey<MarksState>('specSourceMarks')
/** A page with a folded corner; after the count of the criterion's tests, which stands at the same place (side 1). */
const SOURCE_LOOK: MarkLook = { key: sourceMarksKey, className: 'spec-source-mark', attribute: 'data-source-mark', icon: 'M4 1.5h5L13 5.5v9H4zM9 1.5v4h4M6.5 8.5h4M6.5 11h4', side: 2 }

const SVG = 'http://www.w3.org/2000/svg'

/** The button of a mark: its look's picture and the number. */
export function markElement(mark: SourceMark, open: (anchor: string) => void, doc: Document = document, look: MarkLook = SOURCE_LOOK): HTMLElement {
  const button = doc.createElement('button')
  button.type = 'button'
  button.contentEditable = 'false'
  button.className = look.className
  button.setAttribute(look.attribute, mark.anchor)
  button.setAttribute('data-count', String(mark.count))
  if (mark.toCheck > 0) button.setAttribute('data-to-check', String(mark.toCheck))
  if (mark.doubtful) button.setAttribute('data-doubtful', '')
  button.setAttribute('aria-label', mark.label)
  button.title = mark.label
  const icon = doc.createElementNS(SVG, 'svg')
  icon.setAttribute('viewBox', '0 0 16 16')
  icon.setAttribute('aria-hidden', 'true')
  const path = doc.createElementNS(SVG, 'path')
  path.setAttribute('d', look.icon)
  icon.appendChild(path)
  const count = doc.createElement('span')
  count.textContent = mark.text ?? String(mark.count)
  button.append(icon, count)
  if (mark.toCheck > 0) {
    const sign = doc.createElement('span')
    sign.setAttribute('aria-hidden', 'true')
    sign.className = 'spec-source-mark-sign'
    sign.textContent = '!'
    button.append(sign)
  }
  if (mark.from) {
    const from = doc.createElement('span')
    from.className = 'spec-source-mark-from'
    from.textContent = mark.from
    // the space is for who reads the words of the button, not for the eye: its parts stand apart anyway
    button.append(' ', from)
  }
  // a click keeps the caret where it was
  button.addEventListener('mousedown', (event) => event.preventDefault())
  button.addEventListener('click', (event) => {
    event.preventDefault()
    open(mark.anchor)
  })
  return button
}

function draw(doc: ProseMirrorNode, meta: MarksMeta, look: MarkLook): DecorationSet {
  const decorations = meta.marks
    .filter((mark) => mark.pos >= 0 && mark.pos <= doc.content.size)
    .map((mark) =>
      markBehind(mark.pos, () => markElement(mark, meta.open, document, look), { side: look.side, key: `${look.className}:${mark.anchor}:${mark.count}:${mark.label}`, ignoreSelection: true, stopEvent: () => true, sourceAnchor: mark.anchor, count: mark.count }),
    )
  return decorations.length > 0 ? DecorationSet.create(doc, decorations) : DecorationSet.empty
}

function apply(tr: Transaction, value: MarksState, state: EditorState, look: MarkLook): MarksState {
  const meta = tr.getMeta(look.key) as MarksMeta | undefined
  if (meta) return { open: meta.open, decorations: draw(state.doc, meta, look) }
  return tr.docChanged && value.decorations !== DecorationSet.empty ? { ...value, decorations: followWords(value.decorations, editMapping(tr), tr.doc) } : value
}

export function countMarksPlugin(look: MarkLook): Plugin<MarksState> {
  return new Plugin<MarksState>({
    key: look.key,
    state: { init: () => ({ open: () => undefined, decorations: DecorationSet.empty }), apply: (tr, value, _old, state) => apply(tr, value, state, look) },
    props: { decorations: (state) => look.key.getState(state)?.decorations ?? DecorationSet.empty },
  })
}

/** The transaction that shows `marks` (none: takes them away); `open` is told the place of a pressed one. */
export function setCountMarks(look: MarkLook, tr: Transaction, marks: readonly SourceMark[], open: (anchor: string) => void): Transaction {
  return tr.setMeta(look.key, { marks, open } satisfies MarksMeta).setMeta('addToHistory', false)
}

export const sourceMarksPlugin = (): Plugin<MarksState> => countMarksPlugin(SOURCE_LOOK)
export const setSourceMarks = (tr: Transaction, marks: readonly SourceMark[], open: (anchor: string) => void): Transaction => setCountMarks(SOURCE_LOOK, tr, marks, open)

/** A place of the text on the screen: the line that names it. */
export interface PlacedAnchor {
  anchor: SourceAnchor
  from: number
  to: number
  /** Of a criterion: where its item of the list ends, with the lines that stand below the first one (how a target is measured). */
  itemTo?: number
}

/** The end of the item of a list that holds `pos`, with the lines indented below its first one; `pos` itself outside of a list. */
function itemEnd(blocks: TopBlocks, pos: number): number {
  const { at, offset } = blocks.resolve(pos)
  for (let depth = at.depth; depth > 0; depth--) if (at.node(depth).type.name === 'listItem') return at.end(depth) + offset
  if (at.depth < 1 || at.parent.type.name !== 'specListLine') return pos
  const lines = at.node(-1)
  const indent = (at.parent.attrs.indent as string).length
  let end = at.after() + offset
  for (let i = at.index(-1) + 1; i < lines.childCount; i++) {
    const line = lines.child(i)
    if (line.type.name === 'specListLine' && (line.attrs.indent as string).length <= indent) break
    end += line.nodeSize
  }
  return end - 1
}

/** Where `anchors` stand in the document they were read from (`markdown` and its line map); one whose line no block holds is left out. */
export function placeAnchors(anchors: readonly SourceAnchor[], input: PlacementInput): PlacedAnchor[] {
  const lines = placeLines(
    anchors.map((a) => a.line),
    input,
  )
  const blocks = topBlocks(input.doc)
  return anchors.flatMap((anchor, i) => {
    const line = lines[i]
    return line ? [{ anchor, ...line, ...(anchor.kind === 'criterion' ? { itemTo: itemEnd(blocks, line.to) } : {}) }] : []
  })
}

/** The places after a change of the text, until they are read again: each with its line, also with what is written at either end of it. */
export function followPlaces(placed: readonly PlacedAnchor[], mapping: Mapping): PlacedAnchor[] {
  return placed.flatMap((one) => {
    const from = mapping.map(one.from, -1)
    const to = mapping.map(one.to, 1)
    return from < to ? [{ ...one, from, to, ...(one.itemTo === undefined ? {} : { itemTo: mapping.map(one.itemTo, 1) }) }] : []
  })
}

/**
 * The place a position belongs to: the criterion, requirement or heading whose line holds it; else the criterion whose
 * item it is in, or the requirement or heading it is under. Null above the first one.
 */
export function anchorAt(placed: readonly PlacedAnchor[], pos: number): SourceAnchor | null {
  let under: SourceAnchor | null = null
  for (const p of placed) {
    if (p.from > pos) break
    if (pos <= p.to) return p.anchor
    if (p.anchor.kind !== 'criterion' || pos <= (p.itemTo ?? p.to)) under = p.anchor
  }
  return under
}
