import type { AttachmentSizeInput } from '@nexgile/shared/protocol'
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
