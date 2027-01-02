/**
 * The files of a message, where a model is to be shown what is in them. A message only says where each lies in the folder of its chat (`toSend` of the
 * protocol), and so does one that waited while the runner started again.
 */
import type { StoredAttachment } from '@nexgile/core/types'
import { MAX_INLINE_PDF_BYTES } from '@nexgile/shared/agent/pdf-inline'
import type { FileAttachment } from '@nexgile/shared/utils'
import { readStoredAttachment } from '../../handlers/allowed-files'
import { isImageAttachment } from '../runtime-config'

/** The files of a message that was read back from its chat: the chat keeps them as its bubble shows them. */
export const filesOf = (stored: readonly StoredAttachment[] | undefined): FileAttachment[] | undefined =>
  stored?.length ? stored.map(({ type, name, mimeType, size, storedPath, markdownPath, originalPath, inside }) => ({ type, name, mimeType, size, path: storedPath, storedPath, ...(markdownPath && { markdownPath }), ...(originalPath && { originalPath }), ...(inside && { inside }) })) : undefined

/** A model is shown a picture, and a PDF that is not too large for it; of every other file it is told where it lies. */
export async function withContent(files: readonly FileAttachment[] | undefined): Promise<FileAttachment[] | undefined> {
  return files && Promise.all(files.map(async (file) => {
    if (file.base64 || !file.storedPath || !(isImageAttachment(file) || (file.type === 'pdf' && file.size <= MAX_INLINE_PDF_BYTES))) return file
    const base64 = (await readStoredAttachment(file.storedPath).catch(() => null))?.base64
    return base64 ? { ...file, base64 } : file
  }))
}
