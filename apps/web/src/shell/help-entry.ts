/**
 * One more entry of the Help menu, from the page that is open. The menu is a part of the shell and is there before the page is loaded, so
 * the page says what it adds and takes it away when it goes (HLP-1: **Get started with this project**).
 */
import { useEffect, useRef, useSyncExternalStore } from 'react'

export interface HelpEntry {
  id: string
  /** The strings key of its words. */
  labelKey: string
  run(): void
}

let entry: HelpEntry | null = null
const listeners = new Set<() => void>()

function set(next: HelpEntry | null): void {
  entry = next
  for (const tell of [...listeners]) tell()
}

const subscribe = (tell: () => void) => {
  listeners.add(tell)
  return () => void listeners.delete(tell)
}

export const useHelpEntry = (): HelpEntry | null => useSyncExternalStore(subscribe, () => entry, () => null)

/** Adds an entry for as long as the caller is there; null: none. */
export function useAddHelpEntry(id: string, labelKey: string | null, run: () => void): void {
  const latest = useRef(run)
  latest.current = run
  useEffect(() => {
    if (labelKey === null) return
    const mine: HelpEntry = { id, labelKey, run: () => latest.current() }
    set(mine)
    return () => {
      if (entry === mine) set(null)
    }
  }, [id, labelKey])
}
