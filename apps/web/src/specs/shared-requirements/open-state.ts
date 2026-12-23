/** SGN-6: which dialog of a document is open. The toolbar's actions ask for it, and the page's host draws it. */
import { useSyncExternalStore } from 'react'

export type SharedDialog = 'insert' | 'publish'

let open: { documentId: string; dialog: SharedDialog } | null = null
const listeners = new Set<() => void>()
const set = (next: typeof open) => {
  open = next
  for (const listener of [...listeners]) listener()
}

export const openSharedDialog = (documentId: string, dialog: SharedDialog): void => set({ documentId, dialog })
export const closeSharedDialog = (documentId: string): void => {
  if (open?.documentId === documentId) set(null)
}

export function useSharedDialog(documentId: string): SharedDialog | null {
  const now = useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => open,
    () => null,
  )
  return now?.documentId === documentId ? now.dialog : null
}
