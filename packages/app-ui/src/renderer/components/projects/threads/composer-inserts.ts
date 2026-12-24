import type { FileAttachment } from '../../../../shared/types'

/** The workstream's Browser panel is kept under this id, also before its coordinator has a chat of its own. */
export const projectBrowserDockId = (workspaceId: string, projectId: string): string => `project:${workspaceId}:${projectId}`

export interface ComposerInserts {
  onText: (text: string, append: boolean) => void
  onFiles: (attachments: FileAttachment[]) => void
}

/**
 * What another part of the app puts into a message box, as `FreeFormInput` takes it in a chat: the Browser panel's
 * picked element, marked picture, found problems and recorded test. The workstream's box listens for its own panel,
 * which names the coordinator's chat, or the panel itself while there is none. Returns what ends it.
 */
export function listenForInserts(target: EventTarget, ids: readonly (string | undefined)[], { onText, onFiles }: ComposerInserts): () => void {
  const mine = (id: unknown): boolean => typeof id === 'string' && !!id && ids.includes(id)
  const text = (event: Event) => {
    const detail = (event as CustomEvent<{ text?: unknown; sessionId?: string; append?: boolean }>).detail
    if (mine(detail?.sessionId) && typeof detail?.text === 'string') onText(detail.text, !!detail.append)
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
