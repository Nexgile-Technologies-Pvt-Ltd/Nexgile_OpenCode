/**
 * The tree beside a document asks for a place of it, the text goes there (`follow-place.ts`). It stands here because the tree is also on
 * pages without the text editor, which `follow-place.ts` needs.
 */
import { useSyncExternalStore } from 'react'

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
