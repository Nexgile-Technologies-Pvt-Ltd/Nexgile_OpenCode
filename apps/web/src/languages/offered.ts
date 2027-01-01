/** EVR-5: whether the platform offers the browser's language to whoever is signed out. The sign-in page asks for it with the ways to sign in (`auth.methods`). */
import { useSyncExternalStore } from 'react'

let offered = false
const listeners = new Set<() => void>()
export function offerLanguages(isOffered: boolean): void {
  if (offered === isOffered) return
  offered = isOffered
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
export const useOffered = (): boolean => useSyncExternalStore(subscribe, () => offered)
