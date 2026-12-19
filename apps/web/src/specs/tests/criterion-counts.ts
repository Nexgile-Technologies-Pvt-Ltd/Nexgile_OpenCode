/**
 * TST-1.3: next to each acceptance criterion of a spec's requirements (or bugfix) document, the number of Active test
 * cases that check it ("1 test", "3 tests", a link to the Tests list filtered to those cases), or "No test", so a
 * reviewer sees which criteria nothing checks. Draft and Deprecated cases, and deleted ones, do not count (the API's
 * `specs.testCases.criteria` counts them so).
 *
 * - Which criteria, and where: the open document is serialized with its line map (`serializeSpecDocWithLines`) and
 *   read with the grammar the API reads the stored document with (`parseRequirements`, `parseBugfix`), so the ids are
 *   the ones cases link to; each criterion's first line names its textblock (`placeLines`, SPC-08's rule for
 *   findings) and the count goes at the end of it.
 * - How: a widget decoration (`contenteditable="false"`): typing never edits it, and it is no part of the document, its
 *   Markdown or what anyone else sees. Between two readings the widgets are mapped through the edits, so they stay on
 *   their criterion while people type.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { serializeSpecDocWithLines } from '@nexgile/spec-editor/codec'
import { parseBugfix, parseRequirements } from '@nexgile/spec-model/grammar'
import { placeLines } from '../checks/placement'

/** The documents whose criteria get a count. */
export type CriteriaDocumentKind = 'requirements' | 'bugfix'

export function isCriteriaDocument(kind: string): kind is CriteriaDocumentKind {
  return kind === 'requirements' || kind === 'bugfix'
}

/** A criterion of the document and the position at the end of its textblock. */
export interface CriterionPlace {
  id: string
  pos: number
}

/** The criteria of `doc` in document order, each with where its count goes (a criterion no block holds is left out). */
export function criterionPlaces(doc: ProseMirrorNode, kind: CriteriaDocumentKind): CriterionPlace[] {
  const serialized = serializeSpecDocWithLines(doc)
  const file = kind === 'bugfix' ? parseBugfix(serialized.markdown) : parseRequirements(serialized.markdown)
  const placed = placeLines(file.criteria.map((c) => c.line), { doc, ...serialized })
  const out: CriterionPlace[] = []
  file.criteria.forEach((criterion, index) => {
    const at = placed[index]
    if (at) out.push({ id: criterion.id, pos: at.to })
  })
  return out
}

/** One count as drawn: the words are translated by the page. */
export interface CriterionCountWidget {
  pos: number
  criterionId: string
  count: number
  /** The words shown: "1 test", "No test". */
  text: string
  /** What a screen reader and the tooltip say (it holds `text`). */
  label: string
  /** The Tests list of the criterion's Active cases; null for "No test". */
  href: string | null
}

export const criterionCountsKey = new PluginKey<DecorationSet>('specCriterionTestCounts')

type CountsMeta = { widgets: readonly CriterionCountWidget[] }

/**
 * One count's element (exported for its unit test). The words are drawn by the style sheet from `data-text`, so the
 * document's text on the page (what a test, a search of the page or an extension reads) is the document's alone; a
 * screen reader reads the count's name (`aria-label`), which holds the same words. Never HTML.
 */
export function criterionCountDom(view: EditorView, widget: CriterionCountWidget, navigate: (href: string) => void): HTMLElement {
  const doc = view.dom.ownerDocument
  const box = doc.createElement('span')
  box.className = 'spec-criterion-tests'
  box.contentEditable = 'false'
  box.setAttribute('data-criterion-tests', widget.criterionId)
  box.setAttribute('data-test-count', String(widget.count))
  if (widget.href !== null) {
    const href = widget.href
    const link = doc.createElement('a')
    link.href = href
    link.title = widget.label
    link.setAttribute('aria-label', widget.label)
    link.setAttribute('data-text', widget.text)
    link.setAttribute('data-criterion-tests-link', '')
    link.addEventListener('click', (event) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      event.preventDefault()
      navigate(href)
    })
    box.append(link)
  } else {
    const none = doc.createElement('span')
    none.title = widget.label
    // a name of its own for a screen reader, as an image's (a plain span's name is not read)
    none.setAttribute('role', 'img')
    none.setAttribute('aria-label', widget.label)
    none.setAttribute('data-text', widget.text)
    box.append(none)
  }
  return box
}

function decorationsOf(doc: ProseMirrorNode, widgets: readonly CriterionCountWidget[], navigate: (href: string) => void): DecorationSet {
  const size = doc.content.size
  const decorations = widgets
    .filter((w) => w.pos >= 0 && w.pos <= size)
    .map((w) =>
      Decoration.widget(w.pos, (view) => criterionCountDom(view, w, navigate), {
        side: 1,
        // a widget is drawn again only when what it says changes
        key: `criterion-tests:${w.criterionId}:${w.count}:${w.href ?? ''}:${w.text}:${w.label}`,
        ignoreSelection: true,
        stopEvent: () => true,
      }),
    )
  return DecorationSet.create(doc, decorations)
}

/** The counts' widgets; `navigate` opens a link in the app (the shell's router), keeping the editor's page. */
export function criterionCountsPlugin(navigate: (href: string) => void): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: criterionCountsKey,
    state: {
      init: () => DecorationSet.empty,
      apply(tr, set) {
        const meta = tr.getMeta(criterionCountsKey) as CountsMeta | undefined
        if (meta) return decorationsOf(tr.doc, meta.widgets, navigate)
        return tr.docChanged ? set.map(tr.mapping, tr.doc) : set
      },
    },
    props: {
      decorations: (state: EditorState) => criterionCountsKey.getState(state),
    },
  })
}

/** Sets the widgets (on the document as it is now: `pos` from `criterionPlaces` of `view.state.doc`). */
export function setCriterionCounts(view: Pick<EditorView, 'state' | 'dispatch'>, widgets: readonly CriterionCountWidget[]): void {
  view.dispatch(view.state.tr.setMeta(criterionCountsKey, { widgets } satisfies CountsMeta).setMeta('addToHistory', false))
}

/** The Active cases of each criterion, from the API's answer; a criterion it does not list has none. */
export function countsById(counts: ReadonlyArray<{ criterionId: string; active: number }>): Map<string, number> {
  return new Map(counts.map((c) => [c.criterionId, c.active]))
}

/** Criteria with at least one Active case, among the document's (each id once). */
export function coverage(places: readonly CriterionPlace[], counts: ReadonlyMap<string, number>): { covered: number; total: number } {
  const ids = new Set(places.map((p) => p.id))
  let covered = 0
  for (const id of ids) if ((counts.get(id) ?? 0) > 0) covered++
  return { covered, total: ids.size }
}
