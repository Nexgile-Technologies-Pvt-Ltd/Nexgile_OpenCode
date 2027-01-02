/** The files a person gives with the first message of a chat: which can be sent, and how the runner gets them. */
import type { FileAttachment } from '@nexgile/shared/protocol'
// Not from the whole protocol: Home's first message is part of the first page, which would load all its channels
import { checkAttachmentSizes, DEFAULT_MAX_MESSAGE_BYTES, formatAttachmentBytes, MAX_SENT_IMAGE_BYTES, maxAttachmentBytes } from '@nexgile/shared/protocol/message-limits'
import { photoThatFits, typeOfPicked } from '@nexgile/ui/smaller-photo'
import type { AgentsProblem } from './agents-errors'
import { ChatProblem } from './chat-start'

/** How many files one first message takes. */
export const CHAT_FILES_MAX = 10

/** The files with the new ones, and why one of them was left out. A file that is there already is not added again. */
export function addFiles(files: readonly File[], given: readonly File[]): { files: File[]; problem: AgentsProblem | null } {
  const next = [...files]
  let problem: AgentsProblem | null = null
  for (const file of given) {
    if (next.some(one => one.name === file.name && one.size === file.size && one.lastModified === file.lastModified)) continue
    if (next.length >= CHAT_FILES_MAX) {
      problem ??= { key: 'cloud.start.files.tooMany', values: { max: CHAT_FILES_MAX } }
      break
    }
    const wrong = checkAttachmentSizes([...next, file].map(sizeOf), DEFAULT_MAX_MESSAGE_BYTES)
    if (!wrong) next.push(file)
    else if (wrong.kind === 'empty') problem ??= { key: 'cloud.start.files.empty', values: { name: file.name } }
    else if (wrong.kind === 'file') problem ??= { key: 'cloud.start.files.tooLarge', values: { name: file.name, max: formatAttachmentBytes(wrong.limit) } }
    else problem ??= { key: 'cloud.start.files.tooLargeTogether', values: { max: formatAttachmentBytes(wrong.limit) } }
  }
  return { files: next, problem }
}

/** The largest photo that is opened to make it smaller: no telephone saves a larger one. */
const PHOTO_MAX_BYTES = 80 * 1024 * 1024
/** A photo of a telephone that is too large for one message is made smaller when it is sent. */
const isLargePhoto = (file: Pick<File, 'type' | 'size'>) => /^image\/(jpeg|png|webp)$/.test(file.type) && file.size <= PHOTO_MAX_BYTES
const sizeOf = (file: File) => ({ name: file.name, size: isLargePhoto(file) ? Math.min(file.size, MAX_SENT_IMAGE_BYTES) : file.size, ...(kindOf(file) === 'image' ? { type: 'image' } : {}) })

/** What a file is for the runner; its name decides where the browser gives no type. */
export function kindOf(file: Pick<File, 'name' | 'type'>): FileAttachment['type'] {
  if (typeOfPicked(file).startsWith('image/')) return 'image'
  if (file.type.startsWith('audio/')) return 'audio'
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) return 'pdf'
  if (file.type.includes('officedocument') || /\.(docx?|xlsx?|pptx?)$/i.test(file.name)) return 'office'
  if (file.type.startsWith('text/') || /\.(txt|md|csv|json|xml|ya?ml|log|js|jsx|ts|tsx|py|css|html?)$/i.test(file.name)) return 'text'
  return 'unknown'
}

/** The file as the runner's `file:storeAttachment` takes it. */
export async function attachmentOf(chosen: File): Promise<FileAttachment> {
  let bytes: Uint8Array
  const file = await photoThatFits(chosen, maxAttachmentBytes(DEFAULT_MAX_MESSAGE_BYTES), { bytes: MAX_SENT_IMAGE_BYTES, side: 8000 })
  try {
    bytes = new Uint8Array(await file.arrayBuffer())
  } catch {
    // Deleted, renamed or changed since it was chosen
    throw new ChatProblem({ key: 'cloud.start.files.unreadable', values: { name: file.name } })
  }
  const type = kindOf(file)
  // In pieces: one call with a million arguments is refused
  let binary = ''
  for (let at = 0; at < bytes.length; at += 8192) binary += String.fromCharCode(...bytes.subarray(at, at + 8192))
  return {
    type, path: file.name, name: file.name, mimeType: typeOfPicked(file) || 'application/octet-stream', size: file.size, base64: btoa(binary),
    ...(type === 'text' ? { text: new TextDecoder().decode(bytes) } : {}),
  }
}
