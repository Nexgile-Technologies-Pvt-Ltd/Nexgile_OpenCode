/**
 * The folder in which the programs of an agent work (SBX-3). It lives as long as the step: what the step works on, the files that its input
 * names, the whole answers of its reads, and whatever its programs have written so far. A box keeps nothing, so each program gets the files
 * anew. A saved step holds only their names and where their bytes are.
 */
import { formOf } from '../documents/index.ts'
import { whyNoName } from '../box/names.ts'
import type { Json } from '../contracts/index.ts'

export type FolderPlace =
  /** What the step works on, with the signs that the model reads. */
  | { kind: 'input'; value: Json }
  /** A file of the case, given or made. */
  | { kind: 'case'; id: string }
  /** The answer of a read, by the number of its observation. */
  | { kind: 'answer'; id: string }
  /** Written by an earlier program of the step and no file of the case: it stands in what is kept of that program. */
  | { kind: 'program'; id: string }

export interface FolderFile {
  name: string
  bytes: number
  digest: string
  from: FolderPlace
}

export const INPUT_NAME = 'input.json'
/** Files in it are only for the next programs of the step, whatever they are. */
export const ONLY_FOR_PROGRAMS = 'tmp/'
const MOST_NAME = 120

/** The bytes in which an input or an answer lies in the folder. */
export const bytesOfValue = (value: Json): Uint8Array => new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value))
export const endingOf = (value: Json): 'txt' | 'json' => (typeof value === 'string' ? 'txt' : 'json')

/**
 * The name of a file of the case in the folder: its own one, where a program can use it. `isTold`: somebody has made it up and only its text is
 * there, so a program that opens a workbook would find none.
 */
export function nameInFolder(given: string, taken: ReadonlySet<string>, isTold = false): string {
  const isText = ['text', 'markdown', 'html', 'table'].includes(formOf(given) ?? '')
  const plain = given.replaceAll(/[/\\]/g, ' ') + (isTold && !isText && !/\.(?:json|xml|eml)$/i.test(given) ? '.txt' : '')
  const ending = /\.[a-z0-9]{1,10}$/i.exec(plain)?.[0] ?? ''
  const stem = cut(plain.slice(0, plain.length - ending.length), MOST_NAME - ending.length)
  const wanted = whyNoName(stem + ending) === null ? stem + ending : `file${ending}`
  for (let times = 1; ; times++) {
    const name = times === 1 ? wanted : `${wanted.slice(0, wanted.length - ending.length)}-${times}${ending}`
    if (!taken.has(name)) return name
  }
}

/** At most so many bytes of its beginning, and no half letter. */
function cut(text: string, most: number): string {
  let short = ''
  let bytes = 0
  for (const letter of text) {
    bytes += Buffer.byteLength(letter)
    if (bytes > most) return short.trimEnd()
    short += letter
  }
  return short
}

/** The folder after a program: what it has written stands in the place of what had the same name. */
export function withFiles(folder: readonly FolderFile[], files: readonly FolderFile[]): FolderFile[] {
  const now = new Map(folder.map((file) => [file.name, file]))
  for (const file of files) now.set(file.name, file)
  return [...now.values()]
}
