/**
 * The files attached to a saved email (DRD-11) or a PDF (#2215), as the converter gives them back: a line of JSON with each one's name,
 * type and size, and then their bytes one after the other. One with the size 0 is attached and cannot be read.
 */
import { isMessageType } from '@nexgile/file-readers/file-types'
import type { AttachedFile as AttachedTo, AttachmentRules } from '@nexgile/file-readers/message-parts'
import { type KnowledgeReadingNote, knowledgeNameProblem, knowledgeTypeOfName, KNOWLEDGE_ATTACHMENTS_MAX, type KnowledgeContentType } from '@nexgile/platform-client/schemas/specs-knowledge'
import { isKnowledgeContentType } from './limits.ts'

export type AttachedFile = AttachedTo<KnowledgeContentType>

/** The attached files that Knowledge reads: the types that it knows. */
export const KNOWLEDGE_ATTACHMENTS: AttachmentRules<KnowledgeContentType> = { typeOf: knowledgeTypeOfName, max: KNOWLEDGE_ATTACHMENTS_MAX }

/** All files of one PDF together. They are packed in it, so its own size does not say how large they are. */
export const ATTACHED_TO_PDF_MAX_BYTES = 100 * 1024 * 1024

/** Whether the files attached to it become files of their own. Every email is asked; a PDF says in its report that it has some. */
export const hasAttached = (contentType: string, report: readonly KnowledgeReadingNote[]): boolean => isMessageType(contentType) || report.some(({ code }) => code === 'files_attached')
/** Whether files can be attached to one of this type. */
export const canHoldFiles = (contentType: string): boolean => contentType === 'application/pdf' || isMessageType(contentType)

/** The attached files that Knowledge reads, in the converter's process. */
export async function readAttached(bytes: Uint8Array, contentType: string): Promise<AttachedFile[]> {
  if (isMessageType(contentType)) return (await import('@nexgile/file-readers/message-parts')).attachedFiles(bytes, contentType, KNOWLEDGE_ATTACHMENTS)
  if (!canHoldFiles(contentType)) throw new Error('no file can be attached to this one')
  return (await import('@nexgile/file-readers/pdf-attached')).filesAttached(bytes, KNOWLEDGE_ATTACHMENTS, { left: ATTACHED_TO_PDF_MAX_BYTES })
}

const NEWLINE = 10

export function packFiles(files: readonly AttachedFile[]): Uint8Array {
  const list = files.map(({ name, contentType, bytes }) => ({ name, contentType, size: bytes.byteLength }))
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
    const { name, contentType, size } = (item ?? {}) as Partial<Record<'name' | 'contentType' | 'size', unknown>>
    if (typeof name !== 'string' || knowledgeNameProblem(name) || typeof contentType !== 'string' || !isKnowledgeContentType(contentType)) return null
    if (typeof size !== 'number' || !Number.isInteger(size) || size < 0 || at + size > packed.byteLength) return null
    files.push({ name, contentType, bytes: packed.slice(at, at + size) })
    at += size
  }
  return at === packed.byteLength ? files : null
}
