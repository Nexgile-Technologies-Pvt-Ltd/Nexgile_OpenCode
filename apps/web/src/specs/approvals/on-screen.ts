/**
 * Which headings of a document have been on the screen since its page was opened. Whoever comes from a notice and presses Approve has often seen the first of forty pages, so the Approve
 * dialog names the headings that were not there (`NotOnScreen`). It keeps nobody from approving: they may have read it on paper, or yesterday.
 * It is known in this tab alone, until it is closed or loaded again: nothing of it is stored or sent, and nobody else is told.
 */
import { useEffect } from 'react'
import type { Editor } from '@tiptap/react'
import { outlineKeys } from '../editor/Outline'
import { scrollerOf } from '../editor/open-at-text'
import { outlineOf, type OutlineEntry } from '../editor/presence'
import { revealRange } from '../editor/reveal'

/** So long a heading stands on the screen before it counts: a text that only rushes by was not there. */
const STANDS_MS = 500
/** How soon it is looked at again: after a change of the text, and after the text or the window moved. */
const CHANGED_MS = 400
const MOVED_MS = 100

export interface HeadingAway {
  key: string
  text: string
}
export interface OnScreen {
  /** How many headings the document has. */
  all: number
  /** Those that were never there, in the order of the text. */
  away: readonly HeadingAway[]
}

interface Watched {
  look(): OnScreen
  reveal(key: string): void
}

const watched = new Map<string, Watched>()
/** By the number of the document, the keys of `outlineKeys`: a heading that somebody words anew is another one. They stay when the person goes to the next document and comes back. */
const seenIn = new Map<string, Set<string>>()
/** How it stood when the person left the document. */
const leftAs = new Map<string, OnScreen>()

/** Null: nobody has opened the document in this tab. */
export const onScreen = (documentId: string): OnScreen | null => watched.get(documentId)?.look() ?? leftAs.get(documentId) ?? null

/** Puts a heading at the top of the text. */
export const revealHeading = (documentId: string, key: string): void => watched.get(documentId)?.reveal(key)

/** What `keys` of a text have never been there. */
export const awayOf = (texts: readonly string[], keys: readonly string[], seen: ReadonlySet<string>): OnScreen => ({
  all: keys.length, away: keys.flatMap((key, index) => (seen.has(key) ? [] : [{ key, text: texts[index]! }])),
})

/**
 * Which of `count` parts, one below the other, stand between `top` and `bottom`; null is one that is not drawn. Halving finds the first one, so a text of 300 pages with a thousand headings is asked
 * about a dozen places: an `IntersectionObserver` over all of them cost 22 ms for every letter that somebody typed (#2549).
 */
export function standingIn(count: number, boxOf: (index: number) => { top: number; bottom: number } | null, { top, bottom }: { top: number; bottom: number }): number[] {
  let first = 0
  for (let end = count; first < end;) {
    const middle = (first + end) >> 1
    let at = middle
    let box = boxOf(at)
    while (!box && ++at < end) box = boxOf(at)
    if (!box || box.bottom > top) end = middle
    else first = at + 1
  }
  const found: number[] = []
  for (let index = first; index < count; index++) {
    const box = boxOf(index)
    if (box && box.top >= bottom) break
    if (box && box.bottom > top) found.push(index)
  }
  return found
}

export function useOnScreen(editor: Editor | null, documentId: string, kind: string): void {
  useEffect(() => {
    if (!editor || typeof ResizeObserver === 'undefined') return
    const seen = seenIn.get(documentId) ?? new Set<string>()
    seenIn.set(documentId, seen)
    /** Since when each heading stands there, by its key. */
    const stands = new Map<string, number>()
    let last: { doc: unknown; entries: OutlineEntry[]; keys: string[] } | null = null
    const read = () => {
      const { doc } = editor.state
      if (last?.doc !== doc) {
        const entries = outlineOf(doc, kind)
        last = { doc, entries, keys: outlineKeys(entries) }
      }
      return last!
    }
    /** What stands on the screen at this moment. */
    const there = (): string[] => {
      const { entries, keys } = read()
      const { view } = editor
      const win = view.dom.ownerDocument.defaultView
      if (!win || view.dom.ownerDocument.visibilityState === 'hidden') return []
      const around = scrollerOf(view.dom)
      if (around !== measured) {
        if (measured) size.unobserve(measured)
        if (around) size.observe(around)
        measured = around
      }
      const edges = around?.getBoundingClientRect()
      const frame = { top: Math.max(0, edges?.top ?? 0), bottom: Math.min(win.innerHeight, edges?.bottom ?? win.innerHeight) }
      const boxOf = (index: number) => {
        const element = view.nodeDOM(entries[index]!.pos)
        const box = element instanceof Element ? element.getBoundingClientRect() : null
        return box && box.height > 0 ? box : null
      }
      return standingIn(entries.length, boxOf, frame).map((index) => keys[index]!)
    }
    const look = (): void => {
      if (editor.isDestroyed || !editor.view.dom.isConnected) return
      const now = performance.now()
      const keys = there()
      for (const key of [...stands.keys()]) if (!keys.includes(key)) stands.delete(key)
      let next = Infinity
      for (const key of keys) {
        if (seen.has(key)) continue
        const since = stands.get(key) ?? now
        stands.set(key, since)
        if (now - since >= STANDS_MS) seen.add(key)
        else next = Math.min(next, since + STANDS_MS - now)
      }
      if (next < Infinity) soon(next)
    }
    let timer: ReturnType<typeof setTimeout> | null = null
    let due = Infinity
    const soon = (ms: number): void => {
      const at = performance.now() + ms
      if (timer !== null && due <= at) return
      if (timer !== null) clearTimeout(timer)
      due = at
      timer = setTimeout(() => {
        timer = null
        look()
      }, ms)
    }
    const page = editor.view.dom.ownerDocument
    const onTransaction = ({ transaction }: { transaction: { docChanged: boolean } }): void => void (transaction.docChanged && soon(CHANGED_MS))
    const onScroll = ({ target }: Event): void => void (target instanceof Node && target.contains(editor.view.dom) && soon(MOVED_MS))
    const onMoved = (): void => soon(MOVED_MS)
    // a picture that comes, a panel that opens, a window that becomes smaller
    const size = new ResizeObserver(onMoved)
    size.observe(editor.view.dom)
    /** What scrolls around the text, once the text is longer than that. */
    let measured: HTMLElement | null = null
    editor.on('transaction', onTransaction)
    page.addEventListener('scroll', onScroll, { capture: true, passive: true })
    page.addEventListener('visibilitychange', onMoved)
    page.defaultView?.addEventListener('resize', onMoved)
    soon(0)
    const one: Watched = {
      look() {
        // what stands there at this moment is there, also when it came a moment ago
        look()
        const { entries, keys } = read()
        return awayOf(entries.map(({ text }) => text), keys, new Set([...seen, ...stands.keys()]))
      },
      reveal(key) {
        const { entries, keys } = read()
        const entry = entries[keys.indexOf(key)]
        if (!entry) return
        const inside = Math.min(entry.pos + 1, editor.state.doc.content.size)
        revealRange(editor, { from: inside, to: inside }, { toTop: true })
      },
    }
    watched.set(documentId, one)
    return () => {
      editor.off('transaction', onTransaction)
      page.removeEventListener('scroll', onScroll, { capture: true })
      page.removeEventListener('visibilitychange', onMoved)
      page.defaultView?.removeEventListener('resize', onMoved)
      size.disconnect()
      if (watched.get(documentId) === one) {
        leftAs.set(documentId, one.look())
        watched.delete(documentId)
      }
      if (timer !== null) clearTimeout(timer)
    }
  }, [editor, documentId, kind])
}
