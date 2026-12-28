/**
 * Which requirement of the open text the person pressed (LNK-2), for the sheet of connections beside it: **Only 1.3**. The editor's page
 * offers it (`PlaceFollower.tsx`); nothing is read from the text until somebody asks.
 */
import { useEffect, useState } from 'react'

export interface PressedPlace {
  documentId: string
  /** The requirement or criterion the caret or the last press is in; null outside of any. */
  anchor: string | null
}

interface Text {
  documentId: string
  /** Whether requirements are written in it at all. */
  hasRequirements: boolean
  read(): string | null
}

let text: Text | null = null
let presses = 0
const listeners = new Set<() => void>()
const tell = () => listeners.forEach((listener) => listener())

/** The text that is open; the function returned takes it away. */
export function offerText(next: Text): () => void {
  text = next
  tell()
  return () => {
    if (text !== next) return
    text = null
    tell()
  }
}

/** Somebody pressed in the text, or went there with the keys. */
export function placeWasPressed(): void {
  presses++
  tell()
}

export const openText = (): Pick<Text, 'documentId' | 'hasRequirements'> | null => text

/** Reading the text for its places waits until the caret rests. */
export const PRESS_SETTLE_MS = 150

/** The place that was pressed last, followed as long as the caller is there; `press` counts, so the same place twice is told apart from none. */
export function usePressedPlace(): (PressedPlace & { press: number; hasRequirements: boolean }) | null {
  const read = () => (text ? { documentId: text.documentId, hasRequirements: text.hasRequirements, anchor: text.read(), press: presses } : null)
  const [place, setPlace] = useState(read)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const later = () => {
      if (timer !== null) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        setPlace((was) => {
          const now = read()
          return JSON.stringify(was) === JSON.stringify(now) ? was : now
        })
      }, PRESS_SETTLE_MS)
    }
    listeners.add(later)
    later()
    return () => {
      listeners.delete(later)
      if (timer !== null) clearTimeout(timer)
    }
  }, [])
  return place
}

// ── Link something ──────────────────────────────────────────────────────────

/** The form for a source of the open text, at the requirement `anchor` or where the caret is; or that of a page without a text. */
interface Linker {
  /** The text; null where the page is none (a theme, a work item). */
  documentId: string | null
  link(anchor?: string): void
}
/** What **Link something** does on this page; null where a person may not link, or the page has no form for it. */
let linker: Linker | null = null
/** A requirement of a text that is opened now, whose source somebody wants to name there. */
let wanted: { documentId: string; anchor: string; until: number } | null = null
const WANTED_MS = 20_000

/** The open text takes sources; the function returned takes it back. What was asked for on another page is done then. */
export function offerLinking(next: Linker): () => void {
  linker = next
  if (wanted && wanted.documentId === next.documentId) {
    const { anchor, until } = wanted
    wanted = null
    if (Date.now() < until) next.link(anchor)
  }
  tell()
  return () => {
    if (linker !== next) return
    linker = null
    tell()
  }
}
/** Names a source at this requirement in the text that is open; null when the text is not open, or not open for it. */
export const linkAt = (documentId: string): ((anchor: string) => void) | null => (linker?.documentId === documentId ? linker.link : null)
/** The same in a text that opens next. */
export function linkWhenOpen(documentId: string, anchor: string): void {
  wanted = { documentId, anchor, until: Date.now() + WANTED_MS }
}
/** The form of the page, or the field or button marked `data-link-something`, which gets the focus. */
export function linkSomething(): (() => void) | null {
  if (linker) return linkHere
  const at = typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('main [data-link-something]')
  return at && goThere
}
/** Where the caret is. One function, whatever text is open: React reads `linkSomething` again and again. */
const linkHere = (): void => linker?.link()
/** After the sheet closed: the page is back in its place, and the focus is the person's again. */
function goThere(): void {
  setTimeout(() => {
    const at = document.querySelector<HTMLElement>('main [data-link-something]')
    at?.scrollIntoView({ block: 'center' })
    at?.focus({ preventScroll: true })
  }, 100)
}
export const subscribeText = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
