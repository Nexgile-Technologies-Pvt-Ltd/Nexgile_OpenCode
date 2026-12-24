/**
 * EDT-2: the suggestion the review bar shows, outlined in the document (`spec-review-current`, `data-review-current`),
 * so it stays visible while the focus is in the bar and the browser draws no selection in the editor. Read again from
 * the document when it changes; an id whose marks are gone outlines nothing.
 */
import type { Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { suggestionsIn } from '@nexgile/spec-editor'

interface CurrentState {
  id: string | null
  decorations: DecorationSet
}

export const reviewCurrentKey = new PluginKey<CurrentState>('specReviewCurrent')

/**
 * The outline of suggestion `id` in `doc` (none when its marks are not there): each of its parts, and nothing of the text
 * between them, which it leaves as it is (the ids that **Number the rules** puts before many rules are one suggestion).
 */
export function currentDecorations(doc: ProseMirrorNode, id: string | null): DecorationSet {
  if (id === null) return DecorationSet.empty
  const s = suggestionsIn(doc, id).get(id)
  if (!s) return DecorationSet.empty
  const parts = s.parts.filter((part) => part.to > part.from)
  return DecorationSet.create(doc, parts.map((part) => Decoration.inline(part.from, part.to, { class: 'spec-review-current', 'data-review-current': id })))
}

export interface ReviewCurrentView {
  /** Outlines suggestion `id` (or nothing). */
  show(id: string | null): void
  remove(): void
}

type ReviewEditor = Pick<Editor, 'view' | 'registerPlugin' | 'unregisterPlugin' | 'isDestroyed'>

export function installReviewCurrent(editor: ReviewEditor): ReviewCurrentView {
  const plugin = new Plugin<CurrentState>({
    key: reviewCurrentKey,
    state: {
      init: () => ({ id: null, decorations: DecorationSet.empty }),
      apply(tr, value, _old, state) {
        const meta = tr.getMeta(reviewCurrentKey) as { id: string | null } | undefined
        const id = meta ? meta.id : value.id
        if (!meta && !tr.docChanged) return value
        if (!meta && id === null) return value
        return { id, decorations: currentDecorations(state.doc, id) }
      },
    },
    props: {
      decorations: (state) => reviewCurrentKey.getState(state)?.decorations ?? DecorationSet.empty,
    },
  })
  editor.registerPlugin(plugin)
  return {
    show(id) {
      if (editor.isDestroyed) return
      if ((reviewCurrentKey.getState(editor.view.state)?.id ?? null) === id) return
      editor.view.dispatch(editor.view.state.tr.setMeta(reviewCurrentKey, { id }).setMeta('addToHistory', false))
    },
    remove() {
      if (!editor.isDestroyed) editor.unregisterPlugin(reviewCurrentKey)
    },
  }
}
