/**
 * Which headings of a document have been on the screen since its page was opened. Whoever comes from a notice and presses Approve has often seen the first of forty pages, so the Approve
 * dialog names the headings that were not there (`NotOnScreen`). It keeps nobody from approving: they may have read it on paper, or yesterday.
 * It is known in this tab alone, until it is closed or loaded again: nothing of it is stored or sent, and nobody else is told.
 */
import { useEffect } from 'react'
import type { Editor } from '@tiptap/react'
import { outlineKeys } from '../editor/Outline'
import { outlineOf } from '../editor/presence'
import { revealRange } from '../editor/reveal'

/** So long a heading stands on the screen before it counts: a text that only rushes by was not there. */
const STANDS_MS = 500
const READ_AFTER_MS = 400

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

export function useOnScreen(editor: Editor | null, documentId: string, kind: string): void {
  useEffect(() => {
    if (!editor || typeof IntersectionObserver === 'undefined') return
    const seen = seenIn.get(documentId) ?? new Set<string>()
    seenIn.set(documentId, seen)
    const keyOf = new Map<Element, string>()
    const stands = new Map<Element, ReturnType<typeof setTimeout>>()
    const leaves = (element: Element): void => {
      clearTimeout(stands.get(element))
      stands.delete(element)
    }
    const observer = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        leaves(target)
        if (!isIntersecting) continue
        stands.set(target, setTimeout(() => {
          stands.delete(target)
          observer.unobserve(target)
          const key = keyOf.get(target)
          if (key !== undefined) seen.add(key)
        }, STANDS_MS))
      }
    })
    const read = () => {
      const entries = outlineOf(editor.state.doc, kind)
      return { entries, keys: outlineKeys(entries) }
    }
    // the editor draws a heading anew when something at it changes: then it is another element
    const follow = (): void => {
      timer = null
      if (editor.isDestroyed) return
      const { entries, keys } = read()
      const there = new Set<Element>()
      for (const [index, { pos }] of entries.entries()) {
        const key = keys[index]!
        if (seen.has(key)) continue
        const element = editor.view.nodeDOM(pos)
        if (!(element instanceof Element)) continue
        there.add(element)
        if (keyOf.get(element) === key) continue
        keyOf.set(element, key)
        leaves(element)
        observer.unobserve(element)
        observer.observe(element)
      }
      for (const element of [...keyOf.keys()]) {
        if (there.has(element)) continue
        leaves(element)
        observer.unobserve(element)
        keyOf.delete(element)
      }
    }
    let timer: ReturnType<typeof setTimeout> | null = setTimeout(follow)
    const onTransaction = (): void => {
      timer ??= setTimeout(follow, READ_AFTER_MS)
    }
    editor.on('transaction', onTransaction)
    const one: Watched = {
      look() {
        const { entries, keys } = read()
        // what stands there at this moment is there, also when it came a moment ago
        return awayOf(entries.map(({ text }) => text), keys, new Set([...seen, ...[...stands.keys()].map((element) => keyOf.get(element)!)]))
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
      if (timer !== null) clearTimeout(timer)
      for (const element of [...stands.keys()]) leaves(element)
      observer.disconnect()
      if (watched.get(documentId) !== one) return
      leftAs.set(documentId, one.look())
      watched.delete(documentId)
    }
  }, [editor, documentId, kind])
}
