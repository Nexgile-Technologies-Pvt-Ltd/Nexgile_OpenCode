import type { FileAttachment } from '../../../../shared/types'

export interface ComposerInserts {
  onText: (text: string) => void
  onFiles: (attachments: FileAttachment[]) => void
}

/** The message box after `inserted` was put in: below what the person already wrote, which is never replaced (#1121). */
export function withInserted(draft: string, inserted: string): string {
  const kept = draft.trimEnd()
  return kept ? `${kept}\n\n${inserted}` : inserted
}

/** Puts `text` into the message box that listens for `sessionId`. */
export function insertInto(target: EventTarget, sessionId: string, text: string): void {
  target.dispatchEvent(new CustomEvent('craft:insert-text', { detail: { text, sessionId } }))
}

/**
 * What another part of the app puts into a message box, as `FreeFormInput` takes it in a chat: the Browser panel's
 * picked element, marked picture, found problems and recorded test. The workstream's box listens for its own panel,
 * which names the coordinator's chat, or the panel itself while there is none. Returns what ends it.
 */
export function listenForInserts(target: EventTarget, ids: readonly (string | undefined)[], { onText, onFiles }: ComposerInserts): () => void {
  const mine = (id: unknown): boolean => typeof id === 'string' && !!id && ids.includes(id)
  const text = (event: Event) => {
    const detail = (event as CustomEvent<{ text?: unknown; sessionId?: string }>).detail
    if (mine(detail?.sessionId) && typeof detail?.text === 'string') onText(detail.text)
  }
  const files = (event: Event) => {
    const detail = (event as CustomEvent<{ attachments?: FileAttachment[]; sessionId?: string }>).detail
    if (mine(detail?.sessionId) && Array.isArray(detail?.attachments) && detail.attachments.length > 0) onFiles(detail.attachments)
  }
  target.addEventListener('craft:insert-text', text)
  target.addEventListener('craft:add-attachments', files)
  return () => {
    target.removeEventListener('craft:insert-text', text)
    target.removeEventListener('craft:add-attachments', files)
  }
}
