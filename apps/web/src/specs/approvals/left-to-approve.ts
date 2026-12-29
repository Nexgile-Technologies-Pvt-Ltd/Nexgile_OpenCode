/**
 * What the end of a review leads to (QAL-1): once the last change of a page is decided, the bar at the foot offers Approve. The bar goes
 * when the person opens another page, for an open point or a question of the agent, and with it went the only button. So the page
 * remembers that its review ended with Approve, and a card over the chat offers it again (`SpecApprovalsBar`).
 *
 * It is kept for the browser (`localStorage`), not for one tab: an open point opens in a new one from the window of the approval, and
 * whoever goes on there, or comes back the next day, finds it too. Whoever only opens the page in another browser reads nothing of it.
 * The card asks for nothing that the server would refuse, because it shows with the button of the step alone. Approved or put aside in
 * one tab, it goes in the others.
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react'

export const LEFT_KEY = 'nexgile.approve-left'
/** The pages remembered; the oldest go. */
export const LEFT_MOST = 50
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const safeStorage = (): Store | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** Documents whose bar offers it at this moment: no card says the same beside it. */
const inBar = new Set<string>()
/** Without a storage it is known as long as the page is open. */
const left = new Set<string>()
const listeners = new Set<() => void>()
const changed = () => {
  for (const listener of listeners) listener()
}

/** What the storage holds; null: there is none, or it does not let itself be read. */
function kept(storage: Store | null): string[] | null {
  if (!storage) return null
  try {
    const read: unknown = JSON.parse(storage.getItem(LEFT_KEY) ?? '[]')
    return Array.isArray(read) ? read.filter((id): id is string => typeof id === 'string') : []
  } catch (error) {
    return error instanceof SyntaxError ? [] : null
  }
}

/** Whether it is written down: with no storage, and with no room in it, this page knows it alone. */
function keep(ids: readonly string[], storage: Store | null): boolean {
  try {
    if (ids.length > 0) storage?.setItem(LEFT_KEY, JSON.stringify(ids.slice(-LEFT_MOST)))
    else storage?.removeItem(LEFT_KEY)
    return storage !== null
  } catch {
    return false
  }
}

export function noteLeftToApprove(documentId: string, storage: Store | null = safeStorage()): void {
  if (isLeftToApprove(documentId, storage)) return
  if (!keep([...(kept(storage) ?? []), documentId], storage)) left.add(documentId)
  changed()
}

/** It is approved, or the person said "Not now". */
export function dropLeftToApprove(documentId: string, storage: Store | null = safeStorage()): void {
  if (!isLeftToApprove(documentId, storage)) return
  left.delete(documentId)
  const ids = kept(storage)
  if (ids?.includes(documentId)) keep(ids.filter((id) => id !== documentId), storage)
  changed()
}

export function isLeftToApprove(documentId: string, storage: Store | null = safeStorage()): boolean {
  return left.has(documentId) || kept(storage)?.includes(documentId) === true
}

const subscribe = (listener: () => void) => {
  // what another tab wrote; null: everything was cleared
  const fromOtherTab = (event: StorageEvent) => {
    if (event.key === LEFT_KEY || event.key === null) listener()
  }
  listeners.add(listener)
  window.addEventListener('storage', fromOtherTab)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', fromOtherTab)
  }
}

/** The bar of `documentId` offers Approve now (`isOffered`): that is remembered, and no card stands beside it. */
export function useApproveInBar(documentId: string, isOffered: boolean): void {
  useEffect(() => {
    if (!isOffered) return
    inBar.add(documentId)
    noteLeftToApprove(documentId)
    changed()
    return () => {
      inBar.delete(documentId)
      changed()
    }
  }, [documentId, isOffered])
}

/** The review of the page ended with Approve, and nothing on the page offers it now. */
export function useLeftToApprove(documentId: string | null): boolean {
  return useSyncExternalStore(subscribe, useCallback(() => documentId !== null && !inBar.has(documentId) && isLeftToApprove(documentId), [documentId]), () => false)
}
