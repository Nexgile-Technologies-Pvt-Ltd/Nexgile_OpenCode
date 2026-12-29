/**
 * EDT-7 in the web app, without React: what a shared document is called, and which page asks for the Share dialog.
 *
 * The toolbar's **Share** (`index.ts`) calls `openShareDialog`; the page's `ShareDialogHost` of that document opens it.
 * A request carries a number that grows, so asking twice opens it again after it was closed.
 */
import { useSyncExternalStore } from 'react'
import type { SharedDocument } from '@nexgile/platform-client'
import { SPEC_DOC_FILE_NAMES, type SpecDocKind } from '@nexgile/spec-model/types'

/** The file a shared document is in a repository (`requirements.md`, `tech.md`), shown beside its title. */
export function sharedFileName(doc: Pick<SharedDocument, 'kind' | 'name'>): string {
  // an API contract's name is its file's (DSI-1)
  if (doc.kind === 'contract' && doc.name) return doc.name
  if (doc.name) return `${doc.name}.md`
  return Object.hasOwn(SPEC_DOC_FILE_NAMES, doc.kind) ? SPEC_DOC_FILE_NAMES[doc.kind as SpecDocKind] : `${doc.kind}.md`
}

/** Whether that file says something that the title does not: on the new screens only an API contract's does, as for a guest (QAL-1). */
export const showsSharedFile = (doc: Pick<SharedDocument, 'kind'>, isNewScreens: boolean): boolean => !isNewScreens || doc.kind === 'contract'

export interface ShareDialogRequest {
  documentId: string
  seq: number
}

let request: ShareDialogRequest | null = null
const listeners = new Set<() => void>()

export function openShareDialog(documentId: string): void {
  request = { documentId, seq: (request?.seq ?? 0) + 1 }
  for (const listener of [...listeners]) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const current = (): ShareDialogRequest | null => request

export function useShareDialogRequest(): ShareDialogRequest | null {
  return useSyncExternalStore(subscribe, current, current)
}
