/**
 * The checks' underlines (SPC-08 step 5): a ProseMirror plugin that underlines the text of each finding of the open
 * document in its severity's style (error, warning, info), with the finding's words as its title and accessible
 * description; the findings on the same text are one underline, in the most severe one's style, naming them all. The
 * words at the caret are also given to the page (`findingsAt`), which shows them under the editor, so a keyboard user
 * reads them as well.
 *
 * A result is placed on the document its run serialized (`placement.ts`); the plugin keeps the mappings of the last
 * edits, so a result that arrives after more typing is mapped onto the document as it is now. A result older than
 * those edits is dropped (the run that follows replaces it). The underlines are mapped through every edit until the
 * next result, and taken away at once when the checks become unavailable, never left on the wrong lines.
 *
 * Only the underlines in and near the part of the document on screen are drawn ({@link CHECK_WINDOW_MARGIN} positions
 * either side, followed as the page scrolls): every drawn underline costs each redraw, and a 200 KB document can have
 * hundreds of findings while 20 other people's carets redraw it many times a second (SPC-03's 50 ms input to paint).
 * The Checks tab, the caret's findings and Go to finding read every finding.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Mapping } from '@tiptap/pm/transform'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import type { SpecCheckSeverity } from '@nexgile/spec-model/checks'
import { SPEC_PLACEHOLDER } from '@nexgile/spec-model/placeholders'
import { editMapping } from '../editor/edit-mapping'

/** One underline: a finding's place in the document of its run, and what it says. */
export interface CheckMark {
  id: string
  from: number
  to: number
  severity: SpecCheckSeverity
  code: string
  /** The words shown, already translated. */
  text: string
}

export interface CheckState {
  /** Every finding's underline. */
  decorations: DecorationSet
  /** The ones drawn: those in `window` (all of them while the view has not said what is on screen). */
  shown: DecorationSet
  /** The positions on screen, with the margin; null until the view says. */
  window: { from: number; to: number } | null
  /** Counts the results shown (and clears). */
  results: number
  /** The last edits: the document each started from and its mapping. */
  history: Array<{ before: ProseMirrorNode; mapping: Mapping }>
}

type CheckMeta = { marks: readonly CheckMark[]; doc: ProseMirrorNode } | { clear: true } | { window: { from: number; to: number } }

/** How far beyond what is on screen underlines are drawn, in document positions (about a screen of text). */
export const CHECK_WINDOW_MARGIN = 4000

/** Edits remembered for mapping a result that arrives late. */
export const CHECK_HISTORY_EDITS = 500

export const checkDecorationsKey = new PluginKey<CheckState>('specChecks')

const SEVERITY_ORDER: Record<SpecCheckSeverity, number> = { error: 0, warning: 1, info: 2 }

/** The mapping from `doc` to the plugin's document, or null when `doc` is older than the edits remembered. */
function mappingFrom(state: CheckState, doc: ProseMirrorNode, current: ProseMirrorNode): Mapping | null {
  if (doc === current) return new Mapping()
  const at = state.history.findIndex((entry) => entry.before === doc)
  if (at === -1) return null
  const mapping = new Mapping()
  for (let k = at; k < state.history.length; k++) mapping.appendMapping(state.history[k]!.mapping)
  return mapping
}

/** What an underline holds: the findings on its text, most severe first, and the most severe one's severity. */
interface CheckSpec {
  severity: SpecCheckSeverity
  checks: CheckAt[]
}

/**
 * One underline per range: ProseMirror merges the attributes of decorations on the same text into one element (the
 * last `data-check-code` would win), so the findings on one range are one decoration that names every code and gives
 * every finding's words. `nodeName` makes each its own element, so a range inside another (a placeholder in a line
 * that is not EARS) is an element inside the other's, with its own code and words.
 */
function decorationsOf(marks: readonly CheckMark[], mapping: Mapping, doc: ProseMirrorNode): DecorationSet {
  const size = doc.content.size
  const ranges = new Map<string, { from: number; to: number; checks: CheckAt[] }>()
  for (const mark of marks) {
    const from = mapping.map(mark.from, 1)
    const to = mapping.map(mark.to, -1)
    if (!(from < to) || from < 0 || to > size) continue
    const key = `${from}:${to}`
    let range = ranges.get(key)
    if (!range) ranges.set(key, (range = { from, to, checks: [] }))
    range.checks.push({ id: mark.id, severity: mark.severity, code: mark.code, text: mark.text })
  }
  const decos: Decoration[] = []
  for (const { from, to, checks } of ranges.values()) {
    checks.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
    const severity = checks[0]!.severity
    const text = saidOnce(checks).map((c) => c.text).join('\n')
    decos.push(
      Decoration.inline(
        from,
        to,
        {
          nodeName: 'span',
          class: `spec-check spec-check-${severity}`,
          'data-check-code': checks.map((c) => c.code).join(' '),
          'data-check-id': checks.map((c) => c.id).join(' '),
          title: text,
          'aria-description': text,
        },
        { severity, checks } satisfies CheckSpec,
      ),
    )
  }
  return decos.length ? DecorationSet.create(doc, decos) : DecorationSet.empty
}

/** The underlines of `all` in `window`. */
function shownIn(all: DecorationSet, window: CheckState['window'], doc: ProseMirrorNode): DecorationSet {
  if (!window || all === DecorationSet.empty) return all
  const found = all.find(window.from, window.to)
  return found.length ? DecorationSet.create(doc, found) : DecorationSet.empty
}

/**
 * The positions of the document on screen in `view` (none: 0 to 0), or null when they cannot be read.
 *
 * Read from the top-level blocks, a binary search over their boxes (a few reads a frame however long the document),
 * never with `posAtCoords`: a point between two blocks or in the editor's margin falls on the editor itself, and
 * ProseMirror then measures every one of its children, which lays out the whole document on each scrolled frame (a
 * 200 KB document scrolled at 64 ms a frame on a phone's CPU, where the blocks off screen are not even drawn).
 */
export function visibleRange(view: EditorView): { from: number; to: number } | null {
  const rect = view.dom.getBoundingClientRect()
  const height = window.innerHeight || document.documentElement.clientHeight
  if (rect.bottom <= 0 || rect.top >= height) return { from: 0, to: 0 }
  const blocks = view.dom.children
  if (blocks.length === 0) return { from: 0, to: view.state.doc.content.size }
  // the first block that reaches below `y` (blocks stack top to bottom in document order)
  const blockAt = (y: number): Element => {
    let lo = 0
    let hi = blocks.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if ((blocks[mid] as Element).getBoundingClientRect().bottom < y) lo = mid + 1
      else hi = mid
    }
    return blocks[lo] as Element
  }
  const at = (block: Element, end: boolean): number | null => {
    try {
      return view.posAtDOM(block, end ? block.childNodes.length : 0)
    } catch {
      // a widget of a decoration, not a block of the document
      return null
    }
  }
  const from = at(blockAt(Math.max(rect.top, 0) + 1), false)
  const to = at(blockAt(Math.min(rect.bottom, height) - 1), true)
  return from === null || to === null ? null : { from: Math.min(from, to), to: Math.max(from, to) }
}

/**
 * The window to draw for what is on screen: `visible` and {@link CHECK_WINDOW_MARGIN} either side; `current` while
 * `visible` keeps half the margin inside it (scrolling a little redraws nothing).
 */
export function windowFor(visible: { from: number; to: number }, current: CheckState['window'], size: number): { from: number; to: number } {
  const half = CHECK_WINDOW_MARGIN / 2
  if (current && (visible.from - current.from >= half || current.from === 0) && (current.to - visible.to >= half || current.to >= size) && visible.from >= current.from && visible.to <= current.to) return current
  return { from: Math.max(0, visible.from - CHECK_WINDOW_MARGIN), to: Math.min(size, visible.to + CHECK_WINDOW_MARGIN) }
}

/** The plugin; `CHECK_HISTORY_EDITS` edits are remembered for late results. */
export function checkDecorationsPlugin(): Plugin<CheckState> {
  return new Plugin<CheckState>({
    key: checkDecorationsKey,
    state: {
      init: () => ({ decorations: DecorationSet.empty, shown: DecorationSet.empty, window: null, results: 0, history: [] }),
      apply: (tr, value, _old, state) => applyCheck(tr, value, state),
    },
    props: {
      decorations: (state) => checkDecorationsKey.getState(state)?.shown ?? DecorationSet.empty,
      // `<requirement title>` is to be replaced as a whole: what is typed after a press must not land in the middle of it
      handleClick(view, pos, event) {
        if (!view.editable || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false
        const range = placeholderAt(view.state, pos)
        // it is chosen already: a second press puts the caret where it was pressed
        if (!range || (view.state.selection.from === range.from && view.state.selection.to === range.to)) return false
        view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, range.from, range.to)))
        return true
      },
    },
    view: (view) => {
      let frame = 0
      // what is on screen, read once a frame after a scroll, a resize, or an edit or result while there are findings
      const follow = () => {
        frame = 0
        if (view.isDestroyed) return
        const state = checkDecorationsKey.getState(view.state)
        if (!state || state.decorations === DecorationSet.empty) return
        const visible = visibleRange(view)
        if (!visible) return
        const next = windowFor(visible, state.window, view.state.doc.content.size)
        if (next === state.window) return
        view.dispatch(view.state.tr.setMeta(checkDecorationsKey, { window: next } satisfies CheckMeta).setMeta('addToHistory', false))
      }
      const soon = () => {
        if (!frame && typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(follow)
      }
      const scrolling = typeof window !== 'undefined'
      if (scrolling) {
        window.addEventListener('scroll', soon, { passive: true, capture: true })
        window.addEventListener('resize', soon, { passive: true })
      }
      soon()
      return {
        // a new result: what is on screen now (an edit maps the window with the underlines)
        update(view, previous) {
          if (checkDecorationsKey.getState(view.state)?.results !== checkDecorationsKey.getState(previous)?.results) soon()
        },
        destroy() {
          if (frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
          if (scrolling) {
            window.removeEventListener('scroll', soon, { capture: true })
            window.removeEventListener('resize', soon)
          }
        },
      }
    },
  })
}

function applyCheck(tr: Transaction, value: CheckState, state: EditorState): CheckState {
  let next = value
  if (tr.docChanged) {
    const mapping = editMapping(tr)
    const history = value.history.length >= CHECK_HISTORY_EDITS ? value.history.slice(value.history.length - CHECK_HISTORY_EDITS + 1) : value.history.slice()
    history.push({ before: tr.before, mapping })
    const window = value.window && { from: mapping.map(value.window.from, -1), to: mapping.map(value.window.to, 1) }
    const decorations = value.decorations.map(mapping, tr.doc)
    next = { ...value, decorations, shown: value.shown === value.decorations ? decorations : value.shown.map(mapping, tr.doc), window, history }
  }
  const meta = tr.getMeta(checkDecorationsKey) as CheckMeta | undefined
  if (!meta) return next
  if ('clear' in meta) return { ...next, decorations: DecorationSet.empty, shown: DecorationSet.empty, results: next.results + 1 }
  if ('window' in meta) return { ...next, window: meta.window, shown: shownIn(next.decorations, meta.window, state.doc) }
  const mapping = mappingFrom(next, meta.doc, state.doc)
  if (!mapping) return next
  const decorations = decorationsOf(meta.marks, mapping, state.doc)
  return { ...next, decorations, shown: shownIn(decorations, next.window, state.doc), results: next.results + 1 }
}

/** The transaction that shows `marks` (placed on `doc`, the document of their run). */
export function setCheckMarks(tr: Transaction, marks: readonly CheckMark[], doc: ProseMirrorNode): Transaction {
  return tr.setMeta(checkDecorationsKey, { marks, doc } satisfies CheckMeta).setMeta('addToHistory', false)
}

/** The transaction that takes every underline away. */
export function clearCheckMarks(tr: Transaction): Transaction {
  return tr.setMeta(checkDecorationsKey, { clear: true } satisfies CheckMeta).setMeta('addToHistory', false)
}

export interface CheckAt {
  id: string
  severity: SpecCheckSeverity
  code: string
  text: string
}

/** The vague words of a criterion in one line, as `EARS005` says them, and one of them, as the analysis says it. */
const VAGUE_WORDS = /Vague terms?: (.+?)\.(?= Say what)/
const VAGUE_WORD = /uses the vague term "([^"]+)"/

/**
 * What a person reads of the findings on one text: two of the checks look for vague words, and "quickly" was said twice under the line. One
 * line has all of them, in the form that is written, and what to do. The list of the checks keeps both, each with its code.
 */
export function saidOnce(checks: readonly CheckAt[]): CheckAt[] {
  const line = checks.find((c) => c.code === 'EARS005' && VAGUE_WORDS.test(c.text))
  if (!line) return [...checks]
  const written = checks.filter((c) => c.code === 'ANALYZE_AMBIGUITY').flatMap((c) => VAGUE_WORD.exec(c.text)?.[1]?.toLowerCase() ?? [])
  const listed = VAGUE_WORDS.exec(line.text)![1]!.split(', ').map((word) => word.replace(/\.$/, ''))
  // the list has the form of its own ("appropriate"), the analysis the one that is written ("appropriately")
  const words = [...new Set([...written, ...listed.filter((word) => !written.some((one) => one.startsWith(word)))])]
  const text = line.text.replace(VAGUE_WORDS, () => `Vague ${words.length === 1 ? 'term' : 'terms'}: ${words.join(', ')}.`)
  return checks.filter((c) => c.code !== 'ANALYZE_AMBIGUITY' || !VAGUE_WORD.test(c.text)).map((c) => (c === line ? { ...c, text } : c))
}

/** The findings underlined at `pos` (the caret), most severe first. */
export function findingsAt(state: EditorState, pos: number): CheckAt[] {
  const set = checkDecorationsKey.getState(state)?.decorations
  if (!set) return []
  const found = set.find(pos, pos).flatMap((deco) => (deco.spec as CheckSpec).checks)
  const seen = new Set<string>()
  return found.filter((check) => !seen.has(check.id) && seen.add(check.id)).sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
}

/** The placeholder of a template at `pos`, as far as it still reads as one: the underline is a moment behind what is typed. */
export function placeholderAt(state: EditorState, pos: number): { from: number; to: number } | null {
  const deco = checkDecorationsKey.getState(state)?.decorations.find(pos, pos, (spec) => (spec as CheckSpec).checks.some((check) => check.code === SPEC_PLACEHOLDER))[0]
  return deco && /^<[^<>]+>$/.test(state.doc.textBetween(deco.from, deco.to)) ? { from: deco.from, to: deco.to } : null
}

/** Where the underline of finding `id` is now, or null when it has none. */
export function checkRange(state: EditorState, id: string): { from: number; to: number } | null {
  const set = checkDecorationsKey.getState(state)?.decorations
  const deco = set?.find(undefined, undefined, (spec) => (spec as Partial<CheckSpec>).checks?.some((check) => check.id === id) ?? false)[0]
  return deco ? { from: deco.from, to: deco.to } : null
}
