/**
 * What goes over the line of the files of a message. Each goes once, when it is stored: the message that follows only says where it lies. The bytes went along
 * with the message too, and a text went twice in each of the two, so that a file of 5 MB that the box had taken never got through (#2305).
 *
 * Browser-safe: no Node imports.
 */
import type { StoredAttachment } from '@nexgile/core/types'
import type { FileAttachment } from './dto'

/** What a chat keeps of a file, and with it what a model is shown. */
export type SentAttachment = FileAttachment & Pick<StoredAttachment, 'storedPath' | 'markdownPath' | 'originalPath' | 'inside'>

/** The file as `file:storeAttachment` takes it: a text that is there as bytes is not said again. */
export function toStore<T extends FileAttachment>(file: T): T {
  if (!file.base64 || file.text === undefined) return file
  const { text: _, ...rest } = file
  return rest as T
}

/** The stored files as `sessions:sendMessage` takes them: for the model (`attachments`) and for the chat (`stored`). */
export function toSend(files: readonly FileAttachment[], kept: readonly StoredAttachment[]): { attachments: SentAttachment[]; stored: StoredAttachment[] } {
  return {
    attachments: files.map((file, at) => {
      const { type, storedPath, markdownPath, originalPath, inside, mimeType, resizedBase64, holdsContent } = kept[at]!
      const { base64, text, ...rest } = file
      // the types say what the file became: a photo of a telephone is a JPEG there, and a picture that nothing can show a plain file
      const sent = { ...rest, type, mimeType, storedPath, ...(markdownPath && { markdownPath }), ...(originalPath && { originalPath }), ...(inside && { inside }) }
      // an older server shows a model only what comes with the message
      return holdsContent ? sent : { ...sent, base64: resizedBase64 ?? base64, ...(text !== undefined && { text }) }
    }),
    stored: kept.map(({ resizedBase64: _, holdsContent: __, ...rest }) => rest),
  }
}

/** Why the server did not take a file, in its words; null for a failure that says nothing of the file, such as a lost connection. */
export function notStoredBecause(error: unknown): string | null {
  const [, reason] = /Failed to store attachment: (.+)$/s.exec(error instanceof Error ? error.message : String(error ?? '')) ?? []
  return reason?.replace(/[.\s]+$/, '') || null
}
