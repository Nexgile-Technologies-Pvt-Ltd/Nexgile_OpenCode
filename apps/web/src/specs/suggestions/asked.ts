/**
 * The suggestion that a link names (`suggestionHref`), for the Suggestions tab: one that is decided is in the list of the tab and not in the
 * text. The tab takes the ask when it has found it, so that it does not go there again when it is opened the next time.
 */
import { useSyncExternalStore } from 'react'

let asked: string | null = null
const listeners = new Set<() => void>()

export function askForSuggestion(id: string | null): void {
  asked = id
  for (const listener of [...listeners]) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
const snapshot = () => asked

export const useAskedSuggestion = (): string | null => useSyncExternalStore(subscribe, snapshot, snapshot)
