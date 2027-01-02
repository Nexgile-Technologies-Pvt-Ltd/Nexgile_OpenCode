/** Opens a file in an archive, or on an email or a PDF. This runs only in processes of their own. */
import { kindOfBytes, TYPES } from '@nexgile/agent-spec/file-kinds'
import type { FileBytes } from '@nexgile/file-readers/bytes'
import { type ContainerType, Inside } from '@nexgile/file-readers/inside'
import type { AttachmentRules } from '@nexgile/file-readers/message-parts'
import { picturesShown } from '@nexgile/file-readers/message-pictures'
import { insidePdf } from '@nexgile/file-readers/pdf-attached'
import { readerTypeOf } from './kinds.ts'
import type { InsideOf } from './papers.ts'

/** The type of its reader, or else what it is. An archive that is a file of a program is no archive for us. */
async function kindOf(bytes: Uint8Array, name: string): Promise<string> {
  const { type } = await kindOfBytes(bytes, name)
  return readerTypeOf({ type, name }) ?? (type === TYPES.zip ? TYPES.unknown : type)
}

/**
 * The files on an email are read one by one. So are the pictures in its text, such as a screenshot: who recognises text reads them, and an agent can look at
 * them. Everybody who reads the text of an email takes these rules, so that the text and the files have the same names.
 */
export const ON_AN_EMAIL = { typeOf: () => 'file', max: Infinity, picturesShown } satisfies AttachmentRules

/** `mostMs`: so long the pages of a PDF are looked at for files. */
export const insideOf = (bytes: FileBytes, type: string, mostMs?: number): Inside => new Inside(bytes, type as ContainerType, kindOf, insidePdf(mostMs), ON_AN_EMAIL)

/** The bytes of one file. Null: they are given back as they came. */
export const bytesInside = async (bytes: FileBytes, inside: InsideOf | null): Promise<FileBytes> => (inside === null ? bytes : (await insideOf(bytes, inside.type).open(inside.at)).bytes)
