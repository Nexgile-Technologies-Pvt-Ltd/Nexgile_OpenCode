/** What a person wrote or attached and did not send: it is there again after another page or a reload, until the tab is closed. */
import type { StudioChatDocument } from '@nexgile/platform-client'

const PREFIX = 'nexgile.studio.assistant.'
const keyOf = (projectId: string, chatId: string | null) => `${PREFIX}${projectId}.${chatId ?? 'new'}`

export function unsentText(projectId: string, chatId: string | null): string {
  try {
    return window.sessionStorage.getItem(keyOf(projectId, chatId)) ?? ''
  } catch {
    return ''
  }
}

export function keepUnsent(projectId: string, chatId: string | null, text: string): void {
  try {
    if (text === '') window.sessionStorage.removeItem(keyOf(projectId, chatId))
    else window.sessionStorage.setItem(keyOf(projectId, chatId), text)
  } catch {
    // A browser that keeps nothing: the text is in the page only
  }
}

const documentsOf = (projectId: string, chatId: string | null) => `${keyOf(projectId, chatId)}.documents`

export function unsentDocuments(projectId: string, chatId: string | null): StudioChatDocument[] {
  try {
    const known: unknown = JSON.parse(window.sessionStorage.getItem(documentsOf(projectId, chatId)) ?? '[]')
    return Array.isArray(known) ? (known as StudioChatDocument[]).filter((one) => typeof one?.id === 'string' && typeof one.name === 'string') : []
  } catch {
    return []
  }
}

export function keepUnsentDocuments(projectId: string, chatId: string | null, documents: readonly StudioChatDocument[]): void {
  try {
    if (documents.length === 0) window.sessionStorage.removeItem(documentsOf(projectId, chatId))
    else window.sessionStorage.setItem(documentsOf(projectId, chatId), JSON.stringify(documents))
  } catch {
    // The documents are in the page only
  }
}
