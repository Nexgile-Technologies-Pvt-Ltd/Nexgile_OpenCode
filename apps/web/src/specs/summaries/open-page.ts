/**
 * Whether the document that is open is a one-page summary (PGE-7): its file is made on one page, and a new chat beside it offers what can be
 * asked of one. The page of the summary says so for as long as it is there; no other page is open meanwhile.
 */
import { useSyncExternalStore } from 'react'

let open: string | null = null
const listeners = new Set<() => void>()

function show(documentId: string | null): void {
  if (open === documentId) return
  open = documentId
  for (const listener of [...listeners]) listener()
}

/** The page of `documentId` is open; the answer closes it. */
export function openOnePage(documentId: string): () => void {
  show(documentId)
  return () => {
    if (open === documentId) show(null)
  }
}

export const isOnePage = (documentId: string): boolean => open === documentId

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
const isOpen = (): boolean => open !== null
export const useIsOnePageOpen = (): boolean => useSyncExternalStore(subscribe, isOpen, () => false)
