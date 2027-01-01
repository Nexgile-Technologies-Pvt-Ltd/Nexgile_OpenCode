/**
 * The test counts of a spec's acceptance criteria in the editor (TST-1.3, TST-1 step 7): on a requirements or bugfix
 * document, each criterion gets "2 tests" after its text, the number of **Active** test cases that check it, linking to
 * the project's test cases filtered to that criterion; a criterion that none checks gets "No test". The counts are
 * decorations: the document's Markdown is unchanged.
 *
 * Two inputs, each through a transaction meta:
 *
 * - **Where the criteria are** (`setCriterionAnchors`): the checks' own run (`checks/runner.ts`) parses the document
 *   in its worker as people type and gives each criterion's id and line (`traceability`), placed on the document of
 *   that run (`checks/placement.ts`). The plugin remembers the last edits, so a result that arrives after more typing is
 *   mapped onto the document as it is now; a result older than those edits is dropped (the next run replaces it).
 * - **The counts** (`setCriterionCounts`): the test criteria route, read by `useCriterionTests` when the document opens
 *   and again when a test case of the project changes. Until they are read, or when they cannot be (the kill switch
 *   `specs.tests` off, no right to read tests, a shared document), nothing is shown.
 *
 * Both come about a second after the text (#2500). Until then each numbered item keeps room for "No test" behind its words
 * (`holdCriterionRoom`; drawn by editor.css from the two attributes here), so a line that is nearly full does not grow by a line, and push
 * down what somebody reads, when the count comes.
 *
 * Between the two, the counts are mapped through every edit; a criterion whose line someone else rewrites loses its
 * count until the next run (a fraction of a second after the typing stops), never showing it on the wrong line.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Mapping } from '@tiptap/pm/transform'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { editMapping, endAfter, followWords, markBehind } from '../editor/edit-mapping'

/**
 * A criterion of the open document: its id (`2.3`, a bugfix's `E1`) and the end of its text, in the run's document.
 * Mapped with the count after it (to the right): typing at the end of the line keeps the count after the new words.
 */
export interface CriterionAnchor {
  id: string
  pos: number
}

/** What the counts read: the Active cases per criterion id, and the words and links for each. */
export interface CriterionCounts {
  counts: ReadonlyMap<string, number>
  /** How many of them were linked to other words than the criterion has now; a criterion without any is left out. */
  changed: ReadonlyMap<string, number>
  /** "2 tests", "2 tests, 1 to check", "No test". */
  text(count: number, changed: number): string
  /** What a screen reader hears: "2 tests check criterion 2.3". */
  label(id: string, count: number, changed: number): string
  /** Where "2 tests" leads (the filtered list of test cases); null: it is not a link. */
  href(id: string): string | null
}

export interface CriterionTestsState {
  anchors: readonly CriterionAnchor[]
  /** Whether the checks have said where the criteria are. */
  isPlaced: boolean
  counts: CriterionCounts | null
  /** The words that room is kept for while the counts, or their places, are on their way. */
  room: string | null
  decorations: DecorationSet
  /** The last edits: the document each started from and its mapping (for anchors that arrive late). */
  history: Array<{ before: ProseMirrorNode; mapping: Mapping }>
}

type CriterionTestsMeta = { anchors: readonly CriterionAnchor[]; doc: ProseMirrorNode } | { counts: CriterionCounts | null } | { room: string } | { clear: true }

/** Edits remembered for mapping anchors that arrive late (as the checks' underlines do). */
export const CRITERION_HISTORY_EDITS = 500

export const criterionTestsKey = new PluginKey<CriterionTestsState>('specCriterionTests')

function mappingFrom(state: CriterionTestsState, doc: ProseMirrorNode, current: ProseMirrorNode): Mapping | null {
  if (doc === current) return new Mapping()
  const at = state.history.findIndex((entry) => entry.before === doc)
  if (at === -1) return null
  const mapping = new Mapping()
  for (let k = at; k < state.history.length; k++) mapping.appendMapping(state.history[k]!.mapping)
  return mapping
}

/** The element after a criterion: a link with the count, or "No test". */
export function countElement(id: string, count: number, counts: CriterionCounts, navigate: (path: string) => void, doc: Document = document): HTMLElement {
  const href = count > 0 ? counts.href(id) : null
  const changed = counts.changed.get(id) ?? 0
  const el = doc.createElement(href ? 'a' : 'span')
  el.contentEditable = 'false'
  el.className = `spec-criterion-tests spec-criterion-tests-${count > 0 ? 'some' : 'none'}`
  el.setAttribute('data-criterion-tests', id)
  el.setAttribute('data-count', String(count))
  if (changed > 0) el.setAttribute('data-changed', String(changed))
  el.textContent = counts.text(count, changed)
  el.setAttribute('aria-label', counts.label(id, count, changed))
  if (href && el.tagName === 'A') {
    const a = el as HTMLAnchorElement
    a.href = href
    // a click keeps the caret where it was; it leads through the shell's router, the editor's history kept
    a.addEventListener('mousedown', (event) => event.preventDefault())
    a.addEventListener('click', (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      event.preventDefault()
      navigate(href)
    })
  }
  return el
}

/** The counts after each anchor of `anchors` (mapped by `mapping` onto `doc`); nothing without counts. */
export function criterionDecorations(doc: ProseMirrorNode, anchors: readonly CriterionAnchor[], counts: CriterionCounts | null, navigate: (path: string) => void, mapping: Mapping = new Mapping()): DecorationSet {
  if (!counts || anchors.length === 0) return DecorationSet.empty
  const size = doc.content.size
  const decos: Decoration[] = []
  const seen = new Set<string>()
  for (const anchor of anchors) {
    const pos = endAfter(mapping, anchor.pos)
    if (pos === null || pos < 0 || pos > size) continue
    // the same id twice (a copied criterion): each line shows it; the key keeps one element per line and count
    const count = counts.counts.get(anchor.id) ?? 0
    const key = `criterion-tests:${anchor.id}:${count}:${counts.href(anchor.id) ?? ''}:${counts.text(count, counts.changed.get(anchor.id) ?? 0)}${seen.has(anchor.id) ? ':again' : ''}`
    seen.add(anchor.id)
    decos.push(markBehind(pos, () => countElement(anchor.id, count, counts, navigate), { side: 1, key, ignoreSelection: true, stopEvent: () => true, criterionId: anchor.id }))
  }
  return decos.length ? DecorationSet.create(doc, decos) : DecorationSet.empty
}

function applyCriterionTests(tr: Transaction, value: CriterionTestsState, state: EditorState, navigate: (path: string) => void): CriterionTestsState {
  let next = value
  if (tr.docChanged) {
    const mapping = editMapping(tr)
    const history = value.history.length >= CRITERION_HISTORY_EDITS ? value.history.slice(value.history.length - CRITERION_HISTORY_EDITS + 1) : value.history.slice()
    history.push({ before: tr.before, mapping })
    const anchors: CriterionAnchor[] = []
    for (const anchor of value.anchors) {
      const pos = endAfter(mapping, anchor.pos)
      if (pos !== null) anchors.push({ id: anchor.id, pos })
    }
    next = { ...value, anchors, decorations: followWords(value.decorations, mapping, tr.doc), history }
  }
  const meta = tr.getMeta(criterionTestsKey) as CriterionTestsMeta | undefined
  if (!meta) return next
  if ('clear' in meta) return { ...next, anchors: [], isPlaced: false, room: null, decorations: DecorationSet.empty }
  if ('room' in meta) return { ...next, room: next.counts ? null : meta.room }
  if ('counts' in meta) return { ...next, counts: meta.counts, room: meta.counts && !next.isPlaced ? next.room : null, decorations: criterionDecorations(state.doc, next.anchors, meta.counts, navigate) }
  const mapping = mappingFrom(next, meta.doc, state.doc)
  if (!mapping) return next
  const anchors: CriterionAnchor[] = []
  for (const anchor of meta.anchors) {
    const pos = endAfter(mapping, anchor.pos)
    if (pos !== null && pos >= 0 && pos <= state.doc.content.size) anchors.push({ id: anchor.id, pos })
  }
  return { ...next, anchors, isPlaced: true, room: next.counts ? null : next.room, decorations: criterionDecorations(state.doc, anchors, next.counts, navigate) }
}

/** The plugin of a requirements or bugfix document's editor; `navigate` follows a count's link. */
export function criterionTestsPlugin(navigate: (path: string) => void): Plugin<CriterionTestsState> {
  return new Plugin<CriterionTestsState>({
    key: criterionTestsKey,
    state: {
      init: () => ({ anchors: [], isPlaced: false, counts: null, room: null, decorations: DecorationSet.empty, history: [] }),
      apply: (tr, value, _old, state) => applyCriterionTests(tr, value, state, navigate),
    },
    props: {
      decorations: (state) => criterionTestsKey.getState(state)?.decorations ?? DecorationSet.empty,
      attributes: (state): Record<string, string> => {
        const room = criterionTestsKey.getState(state)?.room
        return room ? { 'data-criterion-room': '', style: `--criterion-room: ${JSON.stringify(room)}` } : {}
      },
    },
  })
}

/** The transaction that places the criteria (`doc`: the document of the run that found them). */
export function setCriterionAnchors(tr: Transaction, anchors: readonly CriterionAnchor[], doc: ProseMirrorNode): Transaction {
  return tr.setMeta(criterionTestsKey, { anchors, doc } satisfies CriterionTestsMeta).setMeta('addToHistory', false)
}

/** The transaction that keeps room for `words` behind each numbered item, until the counts stand there or none will come. */
export function holdCriterionRoom(tr: Transaction, words: string): Transaction {
  return tr.setMeta(criterionTestsKey, { room: words } satisfies CriterionTestsMeta).setMeta('addToHistory', false)
}

/** The transaction that shows `counts` (null: show none). */
export function setCriterionCounts(tr: Transaction, counts: CriterionCounts | null): Transaction {
  return tr.setMeta(criterionTestsKey, { counts } satisfies CriterionTestsMeta).setMeta('addToHistory', false)
}

/** The transaction that forgets where the criteria are (the checks became unavailable). */
export function clearCriterionAnchors(tr: Transaction): Transaction {
  return tr.setMeta(criterionTestsKey, { clear: true } satisfies CriterionTestsMeta).setMeta('addToHistory', false)
}

/** The kinds of document whose criteria are counted. */
export const COUNTED_KINDS: ReadonlySet<string> = new Set(['requirements', 'bugfix'])
