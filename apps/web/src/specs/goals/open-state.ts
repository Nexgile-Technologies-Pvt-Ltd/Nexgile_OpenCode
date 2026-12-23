/** Which document's dialog **Goals** is open, and for which requirement (SCP-14): the toolbar, a mark in the text and the dialog's host share it. */
import { useSyncExternalStore } from 'react'

interface Open {
  documentId: string
  /** The requirement of a pressed mark; null: the one at the caret. */
  anchor: string | null
}

let open: Open | null = null
const listeners = new Set<() => void>()
const set = (next: Open | null) => {
  open = next
  for (const listener of [...listeners]) listener()
}

export const openRequirementGoals = (documentId: string, anchor: string | null = null): void => set({ documentId, anchor })
export function closeRequirementGoals(documentId: string): void {
  if (open?.documentId === documentId) set(null)
}
export function useOpenRequirementGoals(documentId: string): Open | null {
  const now = useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => open,
    () => null,
  )
  return now?.documentId === documentId ? now : null
}
