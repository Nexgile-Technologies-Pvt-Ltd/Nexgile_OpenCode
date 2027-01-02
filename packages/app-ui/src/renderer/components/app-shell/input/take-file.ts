import { checkAttachmentSizes, type AttachmentSizeInput } from '@nexgile/shared/protocol'
import { typeOfPicked } from '@nexgile/ui/smaller-photo'
import type { FileAttachment } from '../../../../shared/types'

/**
 * Takes one chosen, dropped or pasted file into the message. A file the browser or the computer does not give (deleted
 * or renamed since it was chosen, a folder, no permission) is named: without a word, the person would send the message
 * and believe that the file went with it.
 */
export async function takeFile(file: File, name: string, to: {
  /** Says so and answers true for a file that can never be sent */
  refuse: (attachment: AttachmentSizeInput) => boolean
  read: (file: File, name: string) => Promise<FileAttachment | null>
  add: (attachment: FileAttachment) => void
  unreadable: (name: string) => void
}): Promise<void> {
  if (to.refuse({ name, size: file.size, type: typeOfPicked(file).startsWith('image/') ? 'image' : undefined })) return
  const attachment = await to.read(file, name).catch(() => null)
  if (attachment) to.add(attachment)
  else to.unreadable(name)
}

/** What a chosen file is for the chat, by the browser's word for it and its name. */
export function kindOfPicked(file: File, name: string): Pick<FileAttachment, 'type' | 'mimeType'> {
  const mimeType = typeOfPicked(file) || 'application/octet-stream'
  if (mimeType.startsWith('image/')) return { type: 'image', mimeType }
  if (file.type === 'application/pdf') return { type: 'pdf', mimeType }
  if (file.type.includes('text') || /\.(txt|md|json|js|ts|tsx|py|css|html)$/i.test(name)) return { type: 'text', mimeType }
  if (file.type.includes('officedocument') || /\.(docx?|xlsx?|pptx?)$/i.test(name)) return { type: 'office', mimeType }
  return { type: 'unknown', mimeType }
}

/** One that was uploaded in parts lies in the workspace: the message only names it. */
export const isInMessage = ({ base64, text }: FileAttachment): boolean => base64 !== undefined || text !== undefined

/** Whether the file goes along with what the message has already. */
export const fitsInMessage = (file: File, others: readonly FileAttachment[], maxMessageBytes: number): boolean =>
  file.size === 0 || checkAttachmentSizes([...others.filter(isInMessage), { name: file.name, size: file.size, type: typeOfPicked(file).startsWith('image/') ? 'image' : undefined }], maxMessageBytes) === null
