/** Opens a file in an archive, or on an email or a PDF. This runs only in processes of their own. */
import { kindOfBytes, TYPES } from '@nexgile/agent-spec/file-kinds'
import type { FileBytes } from '@nexgile/file-readers/bytes'
import { type ContainerType, Inside } from '@nexgile/file-readers/inside'
import { insidePdf } from '@nexgile/file-readers/pdf-attached'
import { readerTypeOf } from './kinds.ts'
import type { InsideOf } from './papers.ts'

/** The type of its reader, or else what it is. An archive that is a file of a program is no archive for us. */
async function kindOf(bytes: Uint8Array, name: string): Promise<string> {
  const { type } = await kindOfBytes(bytes, name)
  return readerTypeOf({ type, name }) ?? (type === TYPES.zip ? TYPES.unknown : type)
}

/** `mostMs`: so long the pages of a PDF are looked at for files. */
export const insideOf = (bytes: FileBytes, type: string, mostMs?: number): Inside => new Inside(bytes, type as ContainerType, kindOf, insidePdf(mostMs))

/** The bytes of one file. Null: they are given back as they came. */
export const bytesInside = async (bytes: FileBytes, inside: InsideOf | null): Promise<FileBytes> => (inside === null ? bytes : (await insideOf(bytes, inside.type).open(inside.at)).bytes)
