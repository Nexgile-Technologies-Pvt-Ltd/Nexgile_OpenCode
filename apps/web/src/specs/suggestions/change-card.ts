/**
 * LIV-5: the place in the text where the change that the review bar shows is decided. Its words are marked, the paragraph it
 * is in has a frame, and under it lies an element for React to draw into (`ChangeCard.tsx`): who it is from, on what it rests,
 * Reject and Accept.
 *
 * - The element is one for the life of the editor and moves from change to change, so what is drawn in it stays.
 * - It stands after the paragraph; in a cell of a table inside of it, because nothing else may stand in a row. A change in several
 *   paragraphs that follow each other has it after the last one, and no frame around them. One that is spread over the document (an
 *   ID before each rule) has it at its first place, which is the one that the bar goes to.
 * - The editor hears nothing of what happens in it. When somebody else's change makes the text be drawn again, the button that had
 *   the focus gets it back.
 */
import type { Editor } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { N, suggestionsIn } from '@nexgile/spec-editor'
import { isFocusLost } from '@nexgile/ui/focus-soon'

interface Span {
  from: number
  to: number
}

export interface CardPlace {
  /** Where the card stands. */
  at: number
  /** The paragraph that it is one frame with; null when it stands alone. */
  block: Span | null
}

const isCell = (node: ProseMirrorNode) => node.type.name === N.specTableCell || node.type.name === N.specTableHeader

/** The paragraph (or the whole block) that a part of a change is in, and where a card for it stands. */
function placeOfPart(doc: ProseMirrorNode, from: number): CardPlace & { around: Span } {
  const $from = doc.resolve(from)
  if ($from.parent.inlineContent) {
    const around = { from: $from.before(), to: $from.after() }
    return isCell($from.parent) ? { at: $from.end(), block: null, around } : { at: around.to, block: around, around }
  }
  const node = $from.nodeAfter
  const around = { from, to: from + (node?.nodeSize ?? 0) }
  // a whole row: in its first cell
  if (node?.type.name === N.specTableRow) return { at: from + (node.firstChild?.nodeSize ?? 0), block: null, around }
  return { at: around.to, block: around, around }
}

/** Whether a paragraph lies between two places. */
function hasTextBetween(doc: ProseMirrorNode, from: number, to: number): boolean {
  let found = false
  if (to > from) doc.nodesBetween(from, to, (node, pos) => {
    if (pos >= from && node.isTextblock) found = true
    return !found
  })
  return found
}

/** Where the card of suggestion `id` stands; null when its marks are not in the document. */
export function cardPlace(doc: ProseMirrorNode, id: string): CardPlace | null {
  const parts = (suggestionsIn(doc, id).get(id)?.parts ?? []).filter((part) => part.to > part.from)
  if (parts.length === 0) return null
  const places: Array<CardPlace & { around: Span }> = []
  for (const part of parts) {
    const place = placeOfPart(doc, part.from)
    if (places.at(-1)?.around.from !== place.around.from) places.push(place)
  }
  const [first] = places
  if (!first) return null
  if (places.length === 1) return { at: first.at, block: first.block }
  const together = places.every((place, i) => i === 0 || !hasTextBetween(doc, places[i - 1]!.around.to, place.around.from))
  return { at: (together ? places.at(-1)! : first).at, block: null }
}

interface CardState {
  id: string | null
  decorations: DecorationSet
}

export const changeCardKey = new PluginKey<CardState>('specChangeCard')

/** The words of change `id`, the frame around its paragraph, and `host` below. */
export function cardDecorations(doc: ProseMirrorNode, id: string | null, host: HTMLElement | null): DecorationSet {
  const place = id === null ? null : cardPlace(doc, id)
  if (id === null || !place) return DecorationSet.empty
  const parts = suggestionsIn(doc, id).get(id)?.parts.filter((part) => part.to > part.from) ?? []
  const decorations = parts.map((part) => Decoration.inline(part.from, part.to, { class: 'spec-review-current', 'data-review-current': id }))
  if (place.block) decorations.push(Decoration.node(place.block.from, place.block.to, { class: 'spec-change-framed' }))
  if (host) decorations.push(Decoration.widget(place.at, host, { key: 'spec-change-card', side: 1, marks: [], ignoreSelection: true, stopEvent: () => true }))
  return DecorationSet.create(doc, decorations)
}

export interface ChangeCardView {
  /** The element at the change, for React to draw into. */
  host: HTMLElement
  /** Goes to change `id` (null: away). */
  show(id: string | null): void
  remove(): void
}

type CardEditor = Pick<Editor, 'view' | 'registerPlugin' | 'unregisterPlugin' | 'isDestroyed'>

/** So long after its change went from the text the card may come back with the focus: it stands at the next change by then. */
const AWAY_MS = 1000

/** Gives a button of the card (or of the line under the name, `editor/under-title.ts`) the focus back when the editor drew the text again and moved it. */
export function keepFocus(host: HTMLElement): { put(): void } {
  let held: HTMLElement | null = null
  let awaySince: number | null = null
  host.addEventListener('focusin', (event) => {
    held = event.target instanceof HTMLElement ? event.target : null
    awaySince = null
  })
  // the editor draws within one task: a focus that goes in another one went because the person moved on
  host.addEventListener('focusout', () => {
    const left = held
    queueMicrotask(() => {
      if (held !== left || host.contains(document.activeElement)) return
      if (host.isConnected) held = null
      else awaySince = Date.now()
    })
  })
  return {
    put() {
      if (awaySince !== null && Date.now() - awaySince > AWAY_MS) held = null
      if (held?.isConnected && isFocusLost()) held.focus({ preventScroll: true })
    },
  }
}

/** The card begins where its work item does: an item under another is indented by its level. */
function indentWithItem(host: HTMLElement): void {
  const above = host.previousElementSibling
  const level = above instanceof HTMLElement && above.classList.contains('spec-change-framed') ? above.style.getPropertyValue('--spec-task-level') : ''
  if (host.style.getPropertyValue('--spec-task-level') === level) return
  if (level) host.style.setProperty('--spec-task-level', level)
  else host.style.removeProperty('--spec-task-level')
}

export function installChangeCard(editor: CardEditor): ChangeCardView {
  const host = document.createElement('div')
  host.className = 'spec-change-card'
  host.setAttribute('data-print-hide', '')
  const focus = keepFocus(host)
  const plugin = new Plugin<CardState>({
    key: changeCardKey,
    state: {
      init: () => ({ id: null, decorations: DecorationSet.empty }),
      apply(tr, value, _old, state) {
        const meta = tr.getMeta(changeCardKey) as { id: string | null } | undefined
        const id = meta ? meta.id : value.id
        if (!meta && (!tr.docChanged || id === null)) return value
        return { id, decorations: cardDecorations(state.doc, id, host) }
      },
    },
    props: { decorations: (state) => changeCardKey.getState(state)?.decorations ?? DecorationSet.empty },
    view: () => ({
      update: (_view: EditorView) => {
        indentWithItem(host)
        focus.put()
      },
    }),
  })
  editor.registerPlugin(plugin)
  return {
    host,
    show(id) {
      if (editor.isDestroyed || (changeCardKey.getState(editor.view.state)?.id ?? null) === id) return
      editor.view.dispatch(editor.view.state.tr.setMeta(changeCardKey, { id }).setMeta('addToHistory', false))
    },
    remove() {
      if (!editor.isDestroyed) editor.unregisterPlugin(changeCardKey)
    },
  }
}
