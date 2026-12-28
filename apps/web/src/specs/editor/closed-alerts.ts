/**
 * The cards of a document that a person closed (PGE-2), kept in this browser: a card that says the same is not there again.
 * Its key holds what it says (which approval, which pairs of specs), so that something new is said.
 */
import { useCallback, useSyncExternalStore } from 'react'
import { useSession } from '../../shell/session'

const KEY = 'nexgile.specs.closedAlerts:'
/** The oldest go: who works in a hundred documents sees a card twice in a year at the worst. */
const KEPT = 200

type Store = Pick<Storage, 'getItem' | 'setItem'>

function safeStorage(): Store | null {
  try {
    // eslint-disable-next-line craft-agent/no-localstorage -- the web app keeps per-browser choices here (WEB-02); it has no preferences file
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

let current: { userId: string; keys: readonly string[] } | null = null
const listeners = new Set<() => void>()

export function closedAlerts(userId: string, storage: Store | null = safeStorage()): readonly string[] {
  if (current?.userId === userId) return current.keys
  let keys: readonly string[] = []
  try {
    const kept: unknown = JSON.parse(storage?.getItem(KEY + userId) ?? '[]')
    if (Array.isArray(kept)) keys = kept.filter((key): key is string => typeof key === 'string').slice(-KEPT)
  } catch {
    // Unreadable: nothing was closed
  }
  current = { userId, keys }
  return keys
}

export function closeAlert(userId: string, key: string, storage: Store | null = safeStorage()): void {
  const keys = [...closedAlerts(userId, storage).filter((one) => one !== key), key].slice(-KEPT)
  current = { userId, keys }
  try {
    storage?.setItem(KEY + userId, JSON.stringify(keys))
  } catch {
    // A full or blocked storage only loses the convenience
  }
  for (const listener of [...listeners]) listener()
}

/** Tests: read again what the browser keeps. */
export function resetClosedAlerts(): void {
  current = null
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useClosedAlert(key: string): [isClosed: boolean, close: () => void] {
  const userId = useSession().session?.user.id ?? ''
  const read = () => closedAlerts(userId).includes(key)
  const isClosed = useSyncExternalStore(subscribe, read, () => false)
  return [isClosed, useCallback(() => closeAlert(userId, key), [userId, key])]
}
