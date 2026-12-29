/**
 * The pictures, sounds and files that a server gives beside its words, where the package takes them (docs/agents/mcp.md#files-in-an-answer). All
 * versions of the protocol write them alike: an image and a sound have `data` and `mimeType`, and an embedded resource has `uri` with `blob` or
 * `text` (https://modelcontextprotocol.io/specification/2026-07-28/server/tools#tool-result).
 */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { type CameAlong, type Json, type JsonObject, placeOfFile } from '../../contracts/index.ts'
import { bytesOfBase64, filesInValue } from '../http/files-in-values.ts'
import { nameAt } from './texts.ts'
import { isObject } from './wire.ts'

const isFile = (schema: DataSchema | undefined): boolean => schema?.type === 'string' && schema.format === 'file'

/** Where the package wants them: the first one as the whole output or in its field "file", and all of them in its list "files". */
interface Wanted {
  isOutput: boolean
  one: boolean
  all: 'files' | 'objects' | null
}
export function wantedFiles(schema: DataSchema | null): Wanted | null {
  if (isFile(schema ?? undefined)) return { isOutput: true, one: false, all: null }
  if (schema?.type !== 'object') return null
  const { file, files } = schema.properties
  const item = files?.type === 'array' ? files.items : undefined
  const all = isFile(item) ? 'files' : item?.type === 'object' && isFile(item.properties.file) ? 'objects' : null
  return isFile(file) || all ? { isOutput: false, one: isFile(file), all } : null
}

export type FileInAnswer = Extract<CameAlong, { bytes: Uint8Array }>
/** What this part of an answer has for a file. Null: it is none. "unreadable": it says that it is one, and holds no Base64. */
export function fileIn(part: JsonObject): FileInAnswer | 'unreadable' | null {
  const { type, data, mimeType } = part
  if (type === 'image' || type === 'audio') return inBase64(data, mimeType, null)
  return type === 'resource' && isObject(part.resource) ? fileAt(part.resource) : null
}
/** The same of what stands at an address. */
export function fileAt({ uri, blob, text, mimeType }: JsonObject): FileInAnswer | 'unreadable' | null {
  const name = typeof uri === 'string' ? nameAt(uri) || null : null
  if (typeof text === 'string') return { name, mediaType: typeof mimeType === 'string' ? mimeType : 'text/plain', bytes: new TextEncoder().encode(text) }
  return blob === undefined ? null : inBase64(blob, mimeType, name)
}
function inBase64(data: Json | undefined, mimeType: Json | undefined, name: string | null): FileInAnswer | 'unreadable' {
  const bytes = typeof data === 'string' ? bytesOfBase64(data) : null
  return bytes ? { name, mediaType: typeof mimeType === 'string' ? mimeType : null, bytes } : 'unreadable'
}

/** For a note: the server says that there is a file, and what it gives is none. */
export const UNREADABLE = (count: number): string => (count === 1 ? 'A file of the answer is not written as Base64. It is left out.' : `${count} files of the answer are not written as Base64. They are left out.`)

/** Some servers only name the file in their data and give it beside. Where the data has the file itself, as Base64, it is that one. */
function onlyNamed(value: JsonObject): string[] {
  const isNamed = (item: Json | undefined): boolean => typeof item === 'string' && bytesOfBase64(item) === null
  const { file, files } = value
  return [...(isNamed(file) ? ['file'] : []), ...(Array.isArray(files) && files.some((item) => isNamed(isObject(item) ? item.file : item)) ? ['files'] : [])]
}

/** The value of an answer with the places of its files. */
export function withFiles(schema: DataSchema | null, value: Json, beside: readonly FileInAnswer[], system: string): { value: Json; files?: CameAlong[]; notes: string[] } {
  const wanted = wantedFiles(schema)
  const first = beside[0]
  const about = (left: number): string[] => (left > 0 ? [left === 1 ? 'The answer had one more file. The output of the package has no place for it.' : `The answer had ${left} more files. The output of the package has no place for them.`] : [])
  if (wanted?.isOutput && first) return { value: placeOfFile(0), files: [first], notes: about(beside.length - 1) }
  const named = wanted && first && isObject(value) ? onlyNamed(value) : []
  const { value: known, files: inside = [] } = filesInValue(schema, named.length > 0 ? Object.fromEntries(Object.entries(value as JsonObject).filter(([name]) => !named.includes(name))) : value, { system })
  const at = (index: number): string => placeOfFile(inside.length + index)
  if (!wanted || !first || !isObject(known)) return { value: known, notes: about(beside.length), ...(inside.length > 0 && { files: inside }) }
  const takesOne = wanted.one && known.file === undefined
  const takesAll = wanted.all !== null && known.files === undefined
  return {
    value: {
      ...known,
      ...(takesOne && { file: at(0) }),
      ...(takesAll && { files: beside.map(({ name, mediaType, bytes }, index) => (wanted.all === 'files' ? at(index) : { file: at(index), ...(name !== null && { name }), ...(mediaType !== null && { type: mediaType }), size: bytes.length })) }),
    },
    files: takesAll ? [...inside, ...beside] : takesOne ? [...inside, first] : inside,
    notes: takesAll ? [] : about(beside.length - (takesOne ? 1 : 0)),
  }
}
