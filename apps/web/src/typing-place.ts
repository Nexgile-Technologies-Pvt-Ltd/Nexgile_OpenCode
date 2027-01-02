/**
 * Whoever types keeps the field where it is (#2500). An agent begins to work, or a colleague adds something, and it stands above the box that
 * somebody writes their question in: the box went down by its height, from under the fingers. The browser does not hold it: it holds what
 * stands at the upper edge of a list (`overflow-anchor`, and `steady-place.ts` in Safari), and at the very top of a list nothing. Here the
 * list goes along with the field, as long as somebody writes in it.
 *
 * - It counts from the first letter: a page that is still being filled moves nothing because a field of it has the focus.
 * - A press, Enter and Escape end it until the next letter: what comes then is the answer to them, and is seen where it stands.
 * - A field that grows or shrinks with its own words is left alone, and so are one that sticks to an edge and a list that holds its places
 *   itself (`specs/agent/chat/keep-place.ts`).
 * - The text of a document is no field: it is long, and its editor looks after the caret.
 */
import { LISTS, stuckAround } from './steady-place'

/** Whoever has not typed for so long reads something else. */
export const TYPES_MS = 30_000
/** Less is only the rounding of the browser. */
const LEAST_PX = 2
const ENDS: ReadonlySet<string> = new Set(['Enter', 'Escape'])

interface Held {
  field: HTMLElement
  lists: readonly HTMLElement[]
  top: number
  height: number
  typedAt: number
}

const isField = (on: EventTarget | null): on is HTMLElement => (on instanceof HTMLTextAreaElement || on instanceof HTMLInputElement) && on.matches(':read-write')

/** The lists that the field goes up and down with, the nearest one first. */
function listsAround(field: HTMLElement): HTMLElement[] {
  const lists: HTMLElement[] = []
  for (let at = field.closest<HTMLElement>(LISTS); at; at = at.parentElement?.closest<HTMLElement>(LISTS) ?? null) if (!stuckAround(field, at)) lists.push(at)
  return lists
}

/** Keeps the fields in their places until the returned function is called. */
export function installTypingPlace(): () => void {
  const over = new AbortController()
  const onCapture = { capture: true, passive: true, signal: over.signal }
  let held: Held | null = null

  const note = () => {
    if (!held) return
    const { top, height } = held.field.getBoundingClientRect()
    Object.assign(held, { top, height })
  }
  const release = () => {
    held = null
    sizes.disconnect()
  }
  const keep = () => {
    if (!held) return
    const { field, lists, top, height, typedAt } = held
    if (!field.isConnected || document.activeElement !== field || performance.now() - typedAt > TYPES_MS) return release()
    if (Math.abs(field.getBoundingClientRect().height - height) < 1)
      for (const list of lists) {
        const moved = field.getBoundingClientRect().top - top
        if (Math.abs(moved) >= LEAST_PX && list.style.getPropertyValue('overflow-anchor') !== 'none') list.scrollTo({ top: list.scrollTop + moved, behavior: 'instant' })
      }
    note()
  }
  // what comes changes the height of the page; it is kept before anything is drawn
  const sizes = new ResizeObserver(keep)

  document.addEventListener(
    'input',
    ({ target }) => {
      if (!isField(target)) return
      if (held?.field !== target) {
        release()
        const lists = listsAround(target)
        if (lists.length === 0) return
        held = { field: target, lists, top: 0, height: 0, typedAt: 0 }
        for (const list of lists) for (const part of list.children) sizes.observe(part)
      }
      held.typedAt = performance.now()
      note()
    },
    onCapture,
  )
  document.addEventListener('scroll', note, onCapture)
  document.addEventListener('pointerdown', release, onCapture)
  document.addEventListener('keydown', ({ key }) => void (ENDS.has(key) && release()), onCapture)
  return () => {
    over.abort()
    release()
  }
}
