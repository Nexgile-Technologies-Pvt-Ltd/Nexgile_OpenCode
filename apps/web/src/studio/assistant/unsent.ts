/** What a person wrote or attached and did not send: it is there again after another page or a reload, until the tab is closed. */
import type { StudioChatDocument } from '@nexgile/platform-client'
import { isGroup, isText, keepUnsent, unsentOf } from '../unsent'

const placeOf = (projectId: string, chatId: string | null) => `assistant.${projectId}.${chatId ?? 'new'}`
const documentsOf = (projectId: string, chatId: string | null) => `${placeOf(projectId, chatId)}.documents`

export const unsentText = (projectId: string, chatId: string | null): string => unsentOf(placeOf(projectId, chatId), isText) ?? ''

export const keepUnsentText = (projectId: string, chatId: string | null, text: string): void => keepUnsent(placeOf(projectId, chatId), text === '' ? null : text)

const isDocument = (one: unknown): one is StudioChatDocument => isGroup(one) && isText(one.id) && isText(one.name)

export const unsentDocuments = (projectId: string, chatId: string | null): StudioChatDocument[] =>
  unsentOf(documentsOf(projectId, chatId), (kept): kept is unknown[] => Array.isArray(kept))?.filter(isDocument) ?? []

export const keepUnsentDocuments = (projectId: string, chatId: string | null, documents: readonly StudioChatDocument[]): void =>
  keepUnsent(documentsOf(projectId, chatId), documents.length === 0 ? null : documents)
