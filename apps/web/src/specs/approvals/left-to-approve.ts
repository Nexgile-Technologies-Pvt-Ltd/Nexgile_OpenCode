/**
 * What the end of a review leads to (QAL-1): once the last change of a page is decided, the bar at the foot offers Approve. The bar goes
 * when the person opens another page, for an open point or a question of the agent, and with it went the only button. So the page
 * remembers that its review ended with Approve, and a card over the chat offers it again (`SpecApprovalsBar`).
 *
 * It stands in `sessionStorage`, for this tab: whoever only opens the page reads nothing of it. The card asks for nothing that the
 * server would refuse, because it shows with the button of the step alone.
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react'

const PREFIX = 'nexgile.approve-left.'
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const safeStorage = (): Store | null => {
  try {
    return window.sessionStorage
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

export function noteLeftToApprove(documentId: string, storage: Store | null = safeStorage()): void {
  if (left.has(documentId)) return
  left.add(documentId)
  try {
    storage?.setItem(PREFIX + documentId, '1')
  } catch {
    // not allowed, or no room
  }
  changed()
}

/** It is approved, or the person said "Not now". */
export function dropLeftToApprove(documentId: string, storage: Store | null = safeStorage()): void {
  const was = isLeftToApprove(documentId, storage)
  left.delete(documentId)
  try {
    storage?.removeItem(PREFIX + documentId)
  } catch {
    // nothing was written either
  }
  if (was) changed()
}

export function isLeftToApprove(documentId: string, storage: Store | null = safeStorage()): boolean {
  if (left.has(documentId)) return true
  try {
    return storage?.getItem(PREFIX + documentId) === '1'
  } catch {
    return false
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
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
