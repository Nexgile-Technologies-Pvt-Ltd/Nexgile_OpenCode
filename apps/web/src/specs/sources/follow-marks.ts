/**
 * Marks beside the places of a text that follow a store (SCP-11's decisions, SCP-14's goals): drawn when what the store
 * knows changes, and again a moment after each change of the text. A document of which the store knows nothing is not
 * read, and gets no transaction either.
 */
import type { Transaction } from '@tiptap/pm/state'
import { DecorationSet } from '@tiptap/pm/view'
import type { SourceAnchor } from '@nexgile/spec-model/source-anchors'
import { waitAfter } from '../editor/edit-mapping'
import { setCountMarks, type MarkLook, type PlacedAnchor, type SourceMark } from './source-marks'
import { FOLLOW_DEBOUNCE_MS, placesIn, type SourcesEditor } from './useRequirementSources'

export interface MarkedStore {
  snapshot(): { items: readonly unknown[] }
  subscribe(listener: () => void): () => void
  setText(anchors: readonly SourceAnchor[]): void
}

export interface FollowMarksDeps {
  marks(placed: readonly PlacedAnchor[]): SourceMark[]
  open(anchor: string): void
  report(error: unknown): void
  debounceMs?: number
}

/** The function returned stops it and takes the marks away. */
export function followMarks(editor: SourcesEditor, store: MarkedStore, kind: string, look: MarkLook, deps: FollowMarksDeps): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  let shown = store.snapshot().items
  const draw = (marks: readonly SourceMark[]) => {
    const drawn = editor.isDestroyed ? undefined : look.key.getState(editor.state)
    if (!drawn || (marks.length === 0 && drawn.decorations === DecorationSet.empty)) return
    editor.view.dispatch(setCountMarks(look, editor.state.tr, marks, deps.open))
  }
  const run = () => {
    timer = null
    if (editor.isDestroyed) return
    if (store.snapshot().items.length === 0) return draw([])
    try {
      const placed = placesIn(editor, kind)
      store.setText(placed.map((p) => p.anchor))
      draw(deps.marks(placed))
    } catch (error) {
      // a text that cannot be written as Markdown right now: no marks until the next change
      draw([])
      deps.report(error)
    }
  }
  const soon = (ms: number) => {
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(run, ms)
  }
  const onUpdate = (event?: { transaction?: Transaction }) => soon(waitAfter(event, deps.debounceMs ?? FOLLOW_DEBOUNCE_MS))
  const stop = store.subscribe(() => {
    if (store.snapshot().items === shown) return
    shown = store.snapshot().items
    soon(0)
  })
  editor.on('update', onUpdate)
  run()
  return () => {
    if (timer !== null) clearTimeout(timer)
    stop()
    editor.off('update', onUpdate)
    draw([])
  }
}
