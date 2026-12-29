/** What a button asked the dialog of a file for (`DocumentFileDialogHost.tsx`). A file of its own: the area listens on every page, and the dialog's code is not needed there. */
import { useSyncExternalStore } from 'react'
import type { FileTarget } from './model'

export interface FileDialogRequest {
  orgId: string
  target: FileTarget
  seq: number
}

let request: FileDialogRequest | null = null
const listeners = new Set<() => void>()

export function openFileDialog(orgId: string, target: FileTarget): void {
  request = { orgId, target, seq: (request?.seq ?? 0) + 1 }
  for (const listener of [...listeners]) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const current = (): FileDialogRequest | null => request

export function useFileDialogRequest(): FileDialogRequest | null {
  return useSyncExternalStore(subscribe, current, current)
}
