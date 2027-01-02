/**
 * The files attached to a saved email (DRD-11) or a PDF (#2215), as the converter gives them back: a line of JSON with each one's name,
 * type and size, and then their bytes one after the other. One with the size 0 is attached and cannot be read.
 *
 * The photo of an iPhone (HEIC) comes back as a JPEG, so the project can show it and read its words, as when somebody adds such a photo in the web app.
 */
import { isMessageType } from '@nexgile/file-readers/file-types'
import type { AttachedFile as AttachedTo, AttachmentRules } from '@nexgile/file-readers/message-parts'
import { type KnowledgeReadingNote, knowledgeNameProblem, knowledgeTypeOfName, KNOWLEDGE_ATTACHMENTS_MAX, KNOWLEDGE_NAME_MAX_CHARS, type KnowledgeContentType } from '@nexgile/platform-client/schemas/specs-knowledge'
import { cutTo, isKnowledgeContentType } from './limits.ts'
import { isPhonePhoto, isPhotoName, jpegName, jpegOfPhoto } from './pictures/phone-photo.ts'

export interface AttachedFile extends AttachedTo<KnowledgeContentType> {
  /** The email holds something else, and we made this of it: a JPEG of the photo of an iPhone. */
  isMade?: true
}

/** The attached files that Knowledge reads: the types that it knows. */
export const KNOWLEDGE_ATTACHMENTS: AttachmentRules<KnowledgeContentType> = { typeOf: (name) => knowledgeTypeOfName(name) ?? (isPhotoName(name) ? 'image/jpeg' : null), max: KNOWLEDGE_ATTACHMENTS_MAX }

/** All files of one PDF together. They are packed in it, so its own size does not say how large they are. */
export const ATTACHED_TO_PDF_MAX_BYTES = 100 * 1024 * 1024

/** Whether the files attached to it become files of their own. Every email is asked; a PDF says in its report that it has some. */
export const hasAttached = (contentType: string, report: readonly KnowledgeReadingNote[]): boolean => isMessageType(contentType) || report.some(({ code }) => code === 'files_attached')
/** Whether files can be attached to one of this type. */
export const canHoldFiles = (contentType: string): boolean => contentType === 'application/pdf' || isMessageType(contentType)

/** The photos of one email as JPEG files: all of them together, and how long all of them may take. 30 photos of 12 million dots have room in both. */
export const PHOTOS_MAX_BYTES = 60 * 1024 * 1024
const PHOTOS_MS = 30_000

/** The attached files that Knowledge reads, in the converter's process. */
export async function readAttached(bytes: Uint8Array, contentType: string, photosMs = PHOTOS_MS): Promise<AttachedFile[]> {
  return withJpegs(await filesIn(bytes, contentType), photosMs)
}

async function filesIn(bytes: Uint8Array, contentType: string): Promise<AttachedFile[]> {
  if (isMessageType(contentType)) return (await import('@nexgile/file-readers/message-parts')).attachedFiles(bytes, contentType, KNOWLEDGE_ATTACHMENTS)
  if (!canHoldFiles(contentType)) throw new Error('no file can be attached to this one')
  return (await import('@nexgile/file-readers/pdf-attached')).filesAttached(bytes, KNOWLEDGE_ATTACHMENTS, { left: ATTACHED_TO_PDF_MAX_BYTES })
}

/** Some mail programs call such a photo `.jpg`, so its first bytes say what it is. One that cannot be opened stays as an attached file that cannot be read. */
async function withJpegs(files: readonly AttachedFile[], mostMs: number): Promise<AttachedFile[]> {
  const until = performance.now() + mostMs
  let room = PHOTOS_MAX_BYTES
  const out: AttachedFile[] = []
  for (const file of files) {
    if (!isPhonePhoto(file.bytes)) {
      // the name of such a photo, and nothing of the kind in it
      out.push(isPhotoName(file.name) ? { ...file, bytes: new Uint8Array() } : file)
      continue
    }
    const jpeg = performance.now() < until ? await jpegOfPhoto(file.bytes).catch(() => null) : null
    if (jpeg && jpeg.byteLength <= room) {
      room -= jpeg.byteLength
      out.push({ name: jpegName(file.name), contentType: 'image/jpeg', bytes: jpeg, isMade: true })
    } else out.push({ ...file, bytes: new Uint8Array() })
  }
  return out
}

const EXTENSION = /\.[^.\s]{1,10}$/

/** `Offer from Acme - prices.xlsx` for `prices.xlsx` attached to `Offer from Acme.msg`: at most 255 characters, the end of the name whole. */
export function attachedName(email: string, attachment: string): string {
  const from = email.replace(EXTENSION, '')
  const extension = EXTENSION.exec(attachment)?.[0] ?? ''
  // half of the characters for each, unless the other leaves some
  const own = attachment.slice(0, attachment.length - extension.length)
  const room = KNOWLEDGE_NAME_MAX_CHARS - 3 - extension.length
  const first = cutTo(from, Math.max(Math.floor(room / 2), room - own.length))
  return `${first} - ${cutTo(own, room - first.length)}${extension}`
}

const NEWLINE = 10

export function packFiles(files: readonly AttachedFile[]): Uint8Array {
  const list = files.map(({ name, contentType, bytes, isMade }) => ({ name, contentType, size: bytes.byteLength, ...(isMade && { isMade }) }))
  return new Uint8Array(Buffer.concat([Buffer.from(`${JSON.stringify(list)}\n`), ...files.map((f) => f.bytes)]))
}

/** The files of `packFiles`, checked; null for bytes that are none. */
export function unpackFiles(packed: Uint8Array): AttachedFile[] | null {
  const end = packed.indexOf(NEWLINE)
  let list: unknown
  try {
    list = JSON.parse(new TextDecoder().decode(packed.subarray(0, Math.max(end, 0))))
  } catch {
    return null
  }
  if (!Array.isArray(list) || list.length > KNOWLEDGE_ATTACHMENTS_MAX) return null
  const files: AttachedFile[] = []
  let at = end + 1
  for (const item of list as unknown[]) {
    const { name, contentType, size, isMade } = (item ?? {}) as Partial<Record<'name' | 'contentType' | 'size' | 'isMade', unknown>>
    if (typeof name !== 'string' || knowledgeNameProblem(name) || typeof contentType !== 'string' || !isKnowledgeContentType(contentType)) return null
    if (typeof size !== 'number' || !Number.isInteger(size) || size < 0 || at + size > packed.byteLength) return null
    files.push({ name, contentType, bytes: packed.slice(at, at + size), ...(isMade === true && { isMade }) })
    at += size
  }
  return at === packed.byteLength ? files : null
}
