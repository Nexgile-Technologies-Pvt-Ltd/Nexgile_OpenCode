/**
 * What the invitation said, for the page the guest lands on (SGN-2). An invitation is accepted on the way through the
 * sign-in, without a page of its own to read it on, so its message shows above the document until it is closed. Kept
 * in memory for this page load only: the server shows an invitation's message to the invited person, before it is
 * accepted, and nowhere after.
 */
import { useSyncExternalStore } from 'react'

export interface GuestWelcome {
  orgId: string
  orgName: string
  inviterName: string | null
  message: string | null
}

let welcome: GuestWelcome | null = null
const listeners = new Set<() => void>()

export function setGuestWelcome(next: GuestWelcome | null): void {
  welcome = next
  for (const listener of [...listeners]) listener()
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
const current = (): GuestWelcome | null => welcome

/** The welcome of this organisation, or null. */
export function useGuestWelcome(orgId: string): GuestWelcome | null {
  const value = useSyncExternalStore(subscribe, current, current)
  return value?.orgId === orgId ? value : null
}
