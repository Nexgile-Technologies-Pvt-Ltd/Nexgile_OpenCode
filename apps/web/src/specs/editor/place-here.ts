/**
 * The place of a text that a link can lead to (QAL, #1865), for **Copy link to this place**: the requirement, criterion or heading where the
 * person is. That is where they put the cursor or marked something, as long as it is in the window; whoever only reads has no cursor, and then
 * it is what stands at the height where people read, the upper third of the window.
 */
import type { Editor } from '@tiptap/core'
import type { PlacedAnchor } from '../sources/source-marks'
import { placesIn } from '../sources/useRequirementSources'
import { scrollerOf } from './open-at-text'

const READ_AT = 1 / 3

type HereEditor = Pick<Editor, 'state' | 'view' | 'isDestroyed'>

/** Null for a text without any place: a link to it leads to its beginning. */
export function placeHere(editor: HereEditor | null, kind: string): PlacedAnchor | null {
  if (!editor || editor.isDestroyed) return null
  const placed = placesIn(editor, kind)
  const win = editor.view.dom.ownerDocument.defaultView
  if (placed.length === 0 || !win) return null
  const box = scrollerOf(editor.view.dom)?.getBoundingClientRect() ?? { top: 0, bottom: win.innerHeight }
  const [top, bottom] = [Math.max(0, box.top), Math.min(win.innerHeight, box.bottom)]
  const heightOf = (pos: number) => editor.view.coordsAtPos(Math.min(pos, editor.state.doc.content.size)).top
  const { from, to } = editor.state.selection
  // the cursor that nobody has put anywhere stands at the very beginning
  if (from !== to || from > 1) {
    const at = heightOf(from)
    if (at >= top && at <= bottom) return placed.findLast((place) => place.from <= from) ?? null
  }
  const line = top + (bottom - top) * READ_AT
  return placed.findLast((place) => heightOf(place.from) <= line) ?? null
}

/** What a person calls a place: a criterion by its number, a requirement by its number and title, a heading by its words. */
export function placeName({ id, kind, text }: Pick<PlacedAnchor['anchor'], 'id' | 'kind' | 'text'>): string {
  if (kind === 'criterion') return id
  return kind === 'heading' ? text : `${id} ${text}`.trim()
}
