/**
 * What the page that is open adds to the Help menu. The menu is a part of the shell and is there before the page is loaded, so the page
 * says what it adds and takes it away when it goes: **Get started with this project** (HLP-1), and the guide of a page (BTN-3).
 */
import { useEffect, useRef, useSyncExternalStore } from 'react'

/** `guide`: it opens a guide in a tab of its own; `steps`: it opens something on the page, which takes the focus. */
export type HelpEntryKind = 'steps' | 'guide'

export interface HelpEntry {
  id: string
  /** The strings key of its words. */
  labelKey: string
  kind: HelpEntryKind
  run(): void
}

const NONE: readonly HelpEntry[] = []
let entries = NONE
const listeners = new Set<() => void>()

function set(next: readonly HelpEntry[]): void {
  entries = next
  for (const tell of [...listeners]) tell()
}

const subscribe = (tell: () => void) => {
  listeners.add(tell)
  return () => void listeners.delete(tell)
}

/** In the order in which they were added: what the frame of the page adds comes after what the page adds itself. */
export const useHelpEntries = (): readonly HelpEntry[] => useSyncExternalStore(subscribe, () => entries, () => NONE)

/** Adds an entry for as long as the caller is there; null: none. */
export function useAddHelpEntry(id: string, labelKey: string | null, run: () => void, kind: HelpEntryKind = 'steps'): void {
  const latest = useRef(run)
  latest.current = run
  useEffect(() => {
    if (labelKey === null) return
    const mine: HelpEntry = { id, labelKey, kind, run: () => latest.current() }
    set([...entries, mine])
    return () => set(entries.filter((entry) => entry !== mine))
  }, [id, labelKey, kind])
}
