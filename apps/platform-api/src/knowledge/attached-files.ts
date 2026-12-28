/**
 * The files attached to a saved email (DRD-11), as the converter gives them back: a line of JSON with each one's name,
 * type and size, and then their bytes one after the other.
 */
import type { AttachedFile as AttachedTo, AttachmentRules } from '@nexgile/file-readers/message-parts'
import { knowledgeNameProblem, knowledgeTypeOfName, KNOWLEDGE_ATTACHMENTS_MAX, type KnowledgeContentType } from '@nexgile/platform-client/schemas/specs-knowledge'
import { isKnowledgeContentType } from './limits.ts'

export type AttachedFile = AttachedTo<KnowledgeContentType>

/** The attached files that Knowledge reads: the types that it knows. */
export const KNOWLEDGE_ATTACHMENTS: AttachmentRules<KnowledgeContentType> = { typeOf: knowledgeTypeOfName, max: KNOWLEDGE_ATTACHMENTS_MAX }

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
    if (typeof size !== 'number' || !Number.isInteger(size) || size < 1 || at + size > packed.byteLength) return null
    files.push({ name, contentType, bytes: packed.slice(at, at + size) })
    at += size
  }
  return at === packed.byteLength ? files : null
}
