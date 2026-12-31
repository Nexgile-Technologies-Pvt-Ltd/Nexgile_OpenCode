/**
 * BIG-2: what stands beside the words of a page that the agent wrote, while somebody reads it: the button that leaves a requirement out,
 * the line of a flag under its place, and the number of sources with their list below. All of it is decoration: the text and its Markdown
 * stay as they are, and a copied passage does not hold it.
 *
 * `drawPageMarks` makes them of the text as it is; between two times they follow what is written (`followWords`).
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { FindingKind, PageFlag, PageToTakeSource } from '@nexgile/platform-client'
import { KIND_LOOK } from '../components/KindChip'
import { editMapping, followWords, markBehind } from '../editor/edit-mapping'
import { topBlocks } from '../editor/top-blocks'
import { markElement, type PlacedAnchor, type SourceMark } from '../sources/source-marks'

export const pageMarksKey = new PluginKey<DecorationSet>('writtenPageMarks')

export const pageMarksPlugin = (): Plugin<DecorationSet> =>
  new Plugin<DecorationSet>({
    key: pageMarksKey,
    state: {
      init: () => DecorationSet.empty,
      apply(tr, value) {
        const drawn = tr.getMeta(pageMarksKey) as DecorationSet | undefined
        if (drawn) return drawn
        return tr.docChanged && value !== DecorationSet.empty ? followWords(value, editMapping(tr), tr.doc) : value
      },
    },
    props: { decorations: (state) => pageMarksKey.getState(state) },
  })

export const showPageMarks = (state: EditorState, marks: DecorationSet): Transaction => state.tr.setMeta(pageMarksKey, marks).setMeta('addToHistory', false)

/** The words of the marks, already in the person's language. */
export interface MarkWords {
  leaveOut: string
  putBack: string
  leftOut: string
  /** For a screen reader: "Leave out REQ-RO-001". */
  leaveOutOf(place: PlacedAnchor['anchor']): string
  putBackOf(place: PlacedAnchor['anchor']): string
  kind(kind: FindingKind): string
  flag(flag: PageFlag): string
  /** "2 sources of criterion 1.2" */
  sources(count: number, place: PlacedAnchor['anchor']): string
  /** A place that rests on nothing that anybody wrote: the word, and "Criterion 1.2 was only concluded". */
  concluded: string
  concludedOf(place: PlacedAnchor['anchor']): string
  /** A place that goes further than what it names: "1 · concluded", and whose it is. */
  beside(count: number): string
  besideOf(count: number, place: PlacedAnchor['anchor']): string
  /** What a source is, before its name. */
  sourceKind(source: PageToTakeSource): string
}

export interface PageMarks {
  flags: readonly PageFlag[]
  sources: readonly PageToTakeSource[]
  /** The places whose sources are open. */
  open: ReadonlySet<string>
  left: ReadonlySet<string>
  /** Whether requirements can be left out. */
  mayChoose: boolean
  words: MarkWords
  onChoose(anchor: string): void
  onSources(anchor: string): void
}

/** What a mark says to the eye that hides part of it (`data-`), and the button that a press leads back to after it was drawn again. */
export const CHOICE = 'data-page-choice'

const el = (tag: string, className: string, text?: string): HTMLElement => {
  const made = document.createElement(tag)
  made.className = className
  if (text !== undefined) made.textContent = text
  return made
}

function button(className: string, words: string, name: string, press: () => void): HTMLElement {
  const made = el('button', className, words) as HTMLButtonElement
  made.type = 'button'
  made.contentEditable = 'false'
  made.setAttribute('aria-label', name)
  // a click keeps the caret where it was
  made.addEventListener('mousedown', (event) => event.preventDefault())
  made.addEventListener('click', (event) => {
    event.preventDefault()
    press()
  })
  return made
}

const widget = (pos: number, key: string, draw: () => HTMLElement, side: number): Decoration => markBehind(pos, draw, { side, key, ignoreSelection: true, stopEvent: () => true })

function flagLine(flag: PageFlag, words: MarkWords): HTMLElement {
  const line = el('div', 'written-page-flag')
  line.contentEditable = 'false'
  line.setAttribute('data-page-flag', flag.kind)
  const text = el('span', '', words.flag(flag))
  text.dir = 'auto'
  line.append(el('span', `written-page-flag-kind ${KIND_LOOK[flag.kind].box}`, words.kind(flag.kind)), ' ', text)
  return line
}

function sourceList(sources: readonly PageToTakeSource[], name: string, words: MarkWords): HTMLElement {
  const list = el('ul', 'written-page-sources')
  list.contentEditable = 'false'
  list.setAttribute('aria-label', name)
  list.setAttribute('data-page-sources', sources[0]?.anchor ?? '')
  for (const source of sources) {
    const item = document.createElement('li')
    const head = el('p', 'written-page-source-name', `${words.sourceKind(source)}${source.name ? ': ' : ''}`)
    if (source.name) {
      const of = el('strong', '', source.name)
      of.dir = 'auto'
      head.append(of)
    }
    item.append(head)
    if (source.section) item.append(el('p', 'written-page-source-section', source.section))
    if (source.quote) {
      const code = source.kind === 'code' || source.kind === 'config_row'
      const quote = el(code ? 'pre' : 'blockquote', 'written-page-source-quote', source.quote)
      if (!code) quote.dir = 'auto'
      else quote.tabIndex = 0
      item.append(quote)
    }
    list.append(item)
  }
  return list
}

/** The top-level blocks that go with a requirement: from its heading to the next one of the same level or a higher one. */
export function blocksOf(doc: ProseMirrorNode, pos: number): Array<{ from: number; to: number }> {
  const out: Array<{ from: number; to: number }> = []
  let level: number | null = null
  doc.forEach((node, offset) => {
    const heading = node.type.name === 'heading' ? (node.attrs.level as number) : null
    if (level === null) {
      if (offset <= pos && pos < offset + node.nodeSize && heading !== null) level = heading
      else return
    } else if (heading !== null && heading <= level) {
      level = 0
      return
    }
    // level 0: behind its end
    if (level > 0) out.push({ from: offset, to: offset + node.nodeSize })
  })
  return out
}

/**
 * What the mark of a place says: how many sources it has, and that the agent concluded it, also beside a source that says less than the place does.
 * Why it concluded something is told with the sources, and is none.
 */
export function sourceMarkOf(own: readonly Pick<PageToTakeSource, 'kind'>[], anchor: PlacedAnchor['anchor'], words: Pick<MarkWords, 'sources' | 'concluded' | 'concludedOf' | 'beside' | 'besideOf'>): Pick<SourceMark, 'count' | 'label' | 'text' | 'doubtful'> {
  const count = own.filter((s) => s.kind !== 'conclusion').length
  if (count === own.length) return { count, label: words.sources(count, anchor) }
  return { count, doubtful: true, ...(count > 0 ? { text: words.beside(count), label: words.besideOf(count, anchor) } : { text: words.concluded, label: words.concludedOf(anchor) }) }
}

/** All marks of the page, for the places of the text as it is now. */
export function drawPageMarks(doc: ProseMirrorNode, placed: readonly PlacedAnchor[], marks: PageMarks): DecorationSet {
  const out: Decoration[] = []
  const { words } = marks
  const blocks = topBlocks(doc)
  /** Behind the line of a place, where the next line begins. */
  const below = (place: PlacedAnchor): number => {
    const { at, offset } = blocks.resolve(place.to)
    return (at.depth === 0 ? at.parent.content.size + 1 : at.after()) + offset
  }
  const sources = Map.groupBy(marks.sources, (s) => s.anchor)
  const flags = Map.groupBy(marks.flags.filter((f) => f.anchor !== null), (f) => f.anchor!)
  for (const place of placed) {
    const { anchor } = place
    const own = sources.get(anchor.id) ?? []
    const isLeft = marks.left.has(anchor.id)
    if (anchor.kind === 'requirement' && !anchor.isLine && (marks.mayChoose || isLeft)) {
      if (isLeft) {
        for (const { from, to } of blocksOf(doc, place.from)) out.push(Decoration.node(from, to, { class: 'written-page-left-out' }))
        out.push(widget(place.to, `left:${anchor.id}`, () => el('span', 'written-page-left-word', words.leftOut), 2))
      }
      if (marks.mayChoose) {
        out.push(
          widget(place.to, `choice:${anchor.id}:${isLeft}`, () => {
            const choice = button('written-page-choice', isLeft ? words.putBack : words.leaveOut, isLeft ? words.putBackOf(anchor) : words.leaveOutOf(anchor), () => marks.onChoose(anchor.id))
            choice.setAttribute(CHOICE, anchor.id)
            return choice
          }, 3),
        )
      }
    }
    if (own.length > 0) {
      const isOpen = marks.open.has(anchor.id)
      const said = sourceMarkOf(own, anchor, words)
      out.push(
        widget(place.to, `sources:${anchor.id}:${own.length}${said.doubtful ? ':concluded' : ''}:${isOpen}`, () => {
          const mark = markElement({ anchor: anchor.id, pos: place.to, toCheck: 0, ...said }, marks.onSources)
          mark.setAttribute('aria-expanded', String(isOpen))
          return mark
        }, 1),
      )
      if (isOpen) out.push(widget(below(place), `source-list:${anchor.id}`, () => sourceList(own, said.label, words), 2))
    }
    for (const [i, flag] of (flags.get(anchor.id) ?? []).entries()) out.push(widget(below(place), `flag:${anchor.id}:${i}:${flag.kind}`, () => flagLine(flag, words), 1))
  }
  return out.length > 0 ? DecorationSet.create(doc, out) : DecorationSet.empty
}
