/**
 * PGE-4: the address of a document can name one of its parts: `<document>#REQ-SAV-002` or `#2` a requirement, `#AC-SAV-002.1` or
 * `#2.1` a criterion, `#words-we-use` a heading (also as an answer of the agent names it, `cited-heading.ts`). The tree beside the
 * document has such a link for each of its rows.
 *
 * The text goes there without loading the page again, now or as soon as it has arrived, and the place is marked for two seconds.
 * Pressed once more, the same link leads there once more (`askForPlace`), although the address stays as it is.
 */
import { useSyncExternalStore } from 'react'
import type { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import { headingPosition, slugOfHash } from '../agent/chat/cited-heading'
import { markBlock } from '../search/jump-in-text'
import { placesIn } from '../sources/useRequirementSources'
import { keepInSight, OPENING_MS, revealRange } from './reveal'

export const PLACE_MARK_MS = 2_000
/** How long a page waits for the place of its address to arrive. */
export const PLACE_WAIT_MS = 30_000
const HASH_CHARS = 1_000
/** While the text arrives, or somebody writes, it is not looked through at every change. */
const LOOK_AGAIN_MS = 100

let asked = 0
const listeners = new Set<() => void>()

/** The place in the address was asked for again. */
export function askForPlace(): void {
  asked++
  for (const listener of [...listeners]) listener()
}

/** Changes each time the place in the address is asked for again. */
export const usePlaceAsked = (): number =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => asked,
    () => 0,
  )

/** Where the words of the part begin that `hash` names; null when the text has none of that name. */
export function placeOfHash(editor: Pick<Editor, 'state'>, kind: string, hash: string): number | null {
  if (!hash.startsWith('#') || hash.length < 2 || hash.length > HASH_CHARS) return null
  let anchor: string
  try {
    anchor = decodeURIComponent(hash.slice(1))
  } catch {
    return null
  }
  const placed = placesIn(editor, kind).find((p) => p.anchor.id === anchor || p.anchor.id === `#${anchor}`)
  if (placed) return placed.from
  const slug = slugOfHash(hash)
  const heading = slug === null ? null : headingPosition(editor, slug)
  return heading === null ? null : heading + 1
}

type PlaceEditor = Pick<Editor, 'state' | 'view' | 'isDestroyed' | 'on' | 'off' | 'registerPlugin'>
interface Timers {
  set(fn: () => void, ms: number): unknown
  clear(handle: unknown): void
}
const realTimers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>) }

export interface FollowPlaceOptions {
  kind: string
  hash: string
  /** The page is being opened: the place stays at the top while the rest of the page comes. */
  isOpening: boolean
  /** The focus goes to the place too: somebody pressed a link to it on this page. */
  takesFocus: boolean
}

/** Goes to the place that the address names, once it is there; returns the stop. */
export function followPlace(editor: PlaceEditor, { kind, hash, isOpening, takesFocus }: FollowPlaceOptions, timers: Timers = realTimers): () => void {
  if (editor.isDestroyed || hash.length < 2) return () => {}
  let clearMark: (() => void) | null = null
  let next: unknown = null
  const stopLooking = () => {
    editor.off('update', lookSoon)
    timers.clear(end)
    timers.clear(next)
  }
  const look = () => {
    next = null
    if (editor.isDestroyed) return
    const at = placeOfHash(editor, kind, hash)
    if (at === null) return
    stopLooking()
    const { doc } = editor.state
    const { from } = TextSelection.near(doc.resolve(Math.min(at, doc.content.size)))
    const options = { toTop: true, keepsFocus: !takesFocus }
    clearMark = markBlock(editor, doc.resolve(from).index(0), [], PLACE_MARK_MS, timers)
    revealRange(editor, { from, to: from }, options)
    if (isOpening) keepInSight(editor, OPENING_MS, options)
  }
  const lookSoon = () => {
    next ??= timers.set(look, LOOK_AGAIN_MS)
  }
  const end = timers.set(stopLooking, PLACE_WAIT_MS)
  editor.on('update', lookSoon)
  look()
  return () => {
    stopLooking()
    clearMark?.()
  }
}
