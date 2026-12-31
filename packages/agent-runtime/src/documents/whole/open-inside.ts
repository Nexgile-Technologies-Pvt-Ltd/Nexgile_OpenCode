/** Opens a file in an archive or on an email. This runs only in processes of their own. */
import { kindOfBytes, TYPES } from '@nexgile/agent-spec/file-kinds'
import type { FileBytes } from '@nexgile/file-readers/bytes'
import { type ContainerType, Inside } from '@nexgile/file-readers/inside'
import { readerTypeOf } from './kinds.ts'
import type { InsideOf } from './papers.ts'

/** The type of its reader, or else what it is. An archive that is a file of a program is no archive for us. */
async function kindOf(bytes: Uint8Array, name: string): Promise<string> {
  const { type } = await kindOfBytes(bytes, name)
  return readerTypeOf({ type, name }) ?? (type === TYPES.zip ? TYPES.unknown : type)
}

export const insideOf = (bytes: FileBytes, type: string): Inside => new Inside(bytes, type as ContainerType, kindOf)

/** The bytes of one file. Null: they are given back as they came. */
export const bytesInside = async (bytes: FileBytes, inside: InsideOf | null): Promise<FileBytes> => (inside === null ? bytes : (await insideOf(bytes, inside.type).open(inside.at)).bytes)
