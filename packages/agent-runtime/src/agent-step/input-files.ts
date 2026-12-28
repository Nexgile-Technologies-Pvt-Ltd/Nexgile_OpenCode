/**
 * The files that people gave with an answer, as an agent reads them (#1656). A field of the format `file` holds only the number of the file. When
 * the input of an agent has such a field, the text of the file stands below the input in the first message, marked as data.
 */
import type { DataSchema, ObjectData } from '@nexgile/agent-spec/schema'
import type { Json, RunEvent, RunScope } from '../contracts/index.ts'
import { type AboutFile, type Part, type Unreadable, WHY_UNREADABLE } from '../documents/index.ts'
import type { SourceText } from './prompt.ts'

/** What a package can count on: a letter, a contract, a long email with all that was quoted in it. */
export const MOST_OF_A_FILE = 40_000
/** Of all files of one step together. */
export const MOST_OF_ALL_FILES = 100_000
/** The others are named and not opened. */
export const MOST_FILES = 10

export interface InputFile {
  /** `letter`, or `papers.2` for the second one of a list. In a conversation, the message with which it came: this one, or one before it. */
  field: string | { message: 'this' | 'earlier' }
  id: string
}

/** Where it stands, for the model and for a person who reads why it was held. */
export const placeOf = ({ field }: Pick<InputFile, 'field'>): string => (typeof field === 'string' ? `in "${field}"` : field.message === 'this' ? 'with this message' : 'with an earlier message')

/** What a program has recognised in the pictures of a file. */
export interface Recognised {
  /** Pages that an agent gets as a text, and their words. */
  pages: number
  words: number
  unsure: number
  /** Pages on which something stands that nobody could read. */
  unread: number
}

/** The pages of a file that are pictures, when the area lets a model see them. */
export interface PicturesOfFile {
  /** The numbers of the pages: 1 for a photo. */
  pages: readonly number[]
  /** Those of them on which nobody could read what stands there. */
  unread: readonly number[]
}

/** `about`: what is in it and what is missing, where every kind of file is read (FIL-3). */
export type FileOfCase = { name: string; about?: AboutFile; recognised?: Recognised; pictures?: PicturesOfFile } & ({ kind: 'text'; parts: readonly Part[]; notes: readonly string[] } | { kind: 'no_text'; why: Unreadable | 'lost' })

export interface CaseFiles {
  /**
   * The text of a file that a person gave with an answer. Null: nobody gave this case such a file.
   *
   * - Repeat: the same text. A file never changes; a word that was read from a picture does, when a person corrects it.
   * - Restart: it is read again.
   * - Cancel: rejects with the reason of `signal`.
   */
  read(scope: Pick<RunScope, 'areaId' | 'caseId'>, id: string, signal?: AbortSignal): Promise<FileOfCase | null>
}

/** What the record says when an agent has got a file: how much is in it and how much is missing, and no word of it. */
export const readEvent = (file: string, { about, recognised, ...read }: FileOfCase): Extract<RunEvent, { type: 'file.read' }> => ({
  type: 'file.read',
  v: 2,
  file,
  why: read.kind === 'text' ? null : read.why,
  holds: Object.entries(about?.holds ?? {}).map(([what, count]) => ({ what, count })),
  noticed: about?.noticed ?? [],
  recognised: recognised ?? null,
})

/** The files that this input names, each once. */
export function filesOf(takes: ObjectData | undefined, input: Json): InputFile[] {
  const files = new Map<string, InputFile>()
  const walk = (schema: DataSchema, value: Json | undefined, way: readonly string[]): void => {
    if (value === undefined || value === null) return
    if (schema.type === 'string') {
      if (schema.format === 'file' && typeof value === 'string' && value !== '' && !files.has(value)) files.set(value, { field: way.join('.'), id: value })
    } else if (schema.type === 'array') {
      if (Array.isArray(value)) value.forEach((one, index) => walk(schema.items, one, [...way, String(index + 1)]))
    } else if (schema.type === 'object' && typeof value === 'object' && !Array.isArray(value)) {
      for (const [name, field] of Object.entries(schema.properties)) if (Object.hasOwn(value, name)) walk(field, value[name], [...way, name])
    }
  }
  if (takes !== undefined) walk(takes, input, [])
  return [...files.values()]
}

/** What the agent reads about a file, in at most `most` characters of its text. It hears when there is more, and when there is nothing to read. */
export function textOfFile(of: InputFile, file: FileOfCase | null, most: number): SourceText {
  if (file === null) return { source: `the file ${placeOf(of)}`, text: typeof of.field === 'string' ? '[This case has no such file, so nobody can read it here. The field holds something else than a file that a person gave with an answer.]' : '[This file is not here any more.]' }
  const source = `the file "${file.name}" ${placeOf(of)}`
  if (file.kind === 'no_text') return { source, text: `[No text of this file is here. ${file.why === 'lost' ? 'It is lost.' : WHY_UNREADABLE[file.why]} When you need it, say so. Do not guess what stands in it.]` }
  const texts: string[] = file.notes.map((note) => `[${note}]`)
  let left = most
  let place = ''
  for (const [index, part] of file.parts.entries()) {
    const text = part.place !== '' && part.place !== place ? `[${part.place}]\n${part.text}` : part.text
    if (text.length > left) {
      const missing = file.parts.length - index
      texts.push(`[The file goes on here. The last ${missing} of its ${file.parts.length} parts are left out, because it is too long. Say so when you need them.]`)
      break
    }
    left -= text.length
    place = part.place
    texts.push(text)
  }
  return { source, text: texts.join('\n\n') }
}
