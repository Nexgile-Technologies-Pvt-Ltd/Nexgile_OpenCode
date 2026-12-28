/** The files that the input of a workflow names: where they stand, and whether each of them may stand there. */
import { takesType, wordsOfTypes } from '@nexgile/agent-spec/file-kinds'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { Json } from '../contracts/index.ts'
import type { FileRow } from '../store/index.ts'
import { USUAL_MOST_OF_A_FILE } from './rules.ts'

export const FILE_ID = /^file-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/** A place of an input in which a file stands. */
export interface FilePlace {
  path: (string | number)[]
  /** What stands there: the number of a file, when it is right. */
  id: Json
  /** Of the field, as the package has them. */
  types: string[] | undefined
  maxBytes: number
}

/** `invoice`, or `papers.2` for the second one of a list, as an agent reads it. */
export const fieldOf = ({ path }: Pick<FilePlace, 'path'>): string => path.map((part) => (typeof part === 'number' ? part + 1 : part)).join('.')

export function filePlaces(schema: DataSchema, value: Json | undefined, path: FilePlace['path'] = []): FilePlace[] {
  if (value === undefined || value === null) return []
  if (schema.type === 'string') return schema.format === 'file' ? [{ path, id: value, types: schema.types, maxBytes: schema.max_bytes ?? USUAL_MOST_OF_A_FILE }] : []
  if (schema.type === 'array') return Array.isArray(value) ? value.flatMap((one, index) => filePlaces(schema.items, one, [...path, index])) : []
  if (schema.type !== 'object' || typeof value !== 'object' || Array.isArray(value)) return []
  return Object.entries(schema.properties).flatMap(([name, field]) => (Object.hasOwn(value, name) ? filePlaces(field, value[name], [...path, name]) : []))
}

/** The numbers of files that stand anywhere in a value whose shape nobody knows yet, in their order. */
export function fileIdsIn(value: unknown): string[] {
  const found = new Set<string>()
  // a list of work in place of a call in a call: whoever sends the value chooses how deep it is
  const left = [value]
  while (left.length > 0) {
    const one = left.pop()
    if (typeof one === 'string') {
      if (FILE_ID.test(one)) found.add(one)
    } else if (typeof one === 'object' && one !== null) left.push(...Object.values(one).toReversed())
  }
  return [...found]
}

/** The words are part of the API, so they never change. */
export type FileFieldCode =
  /** This caller gave no such file, or its time is over. */
  | 'file_unknown'
  /** Not all of it is here yet. */
  | 'file_not_whole'
  /** The look into it found something: a virus, another file than the one that was meant, two kinds at once. */
  | 'file_refused'
  /** Another run has begun with it. */
  | 'file_used'
  | 'file_kind'
  | 'file_too_large'

export interface FileFieldProblem {
  path: FilePlace['path']
  code: FileFieldCode
  message: string
}

const mostOf = (bytes: number): string => (bytes % (1024 * 1024) === 0 ? `${bytes / 1024 / 1024} MB` : `${bytes} bytes`)
const kindsIn = (types: readonly string[]): string => wordsOfTypes(types).map((word) => (typeof word === 'string' ? word : word.type)).join(', ')

const WHY_REFUSED: Record<NonNullable<FileRow['why']>, (finding: string) => string> = {
  virus: (finding) => `The program that looks for viruses found "${finding}" in this file. Nobody gets it.`,
  two_kinds: () => 'This file is two kinds of file at once: one program reads it as this and another one as that. Save it anew, and send that one.',
  changed: () => 'This is not the file that was meant: its digest is another one. Send it again.',
  not_looked_at: () => 'Nobody could look for viruses in this file, and this area takes none without. Send it again in a few minutes.',
  not_taken: (finding) => `The program that looks for viruses does not take this file. ${finding}`,
  lost: () => 'What arrived of this file is gone. Send it again.',
}
export const whyRefused = ({ why, finding }: Pick<FileRow, 'why' | 'finding'>): string => WHY_REFUSED[why!](finding ?? '')

/** What is wrong with the files of an input. One that nobody has looked at is not wrong: `isWaiting` says so. */
export function fileProblems(places: readonly FilePlace[], files: ReadonlyMap<string, FileRow>): FileFieldProblem[] {
  return places.flatMap(({ path, id, types, maxBytes }): FileFieldProblem[] => {
    const say = (code: FileFieldCode, message: string) => [{ path, code, message }]
    const file = typeof id === 'string' ? files.get(id) : undefined
    if (!file) return say('file_unknown', 'You gave no such file here, or its time is over. Send the file first, and then name its number.')
    if (file.state === 'coming') return say('file_not_whole', `Only ${file.received} of the ${file.size} bytes of this file are here. Send the rest first.`)
    if (file.state === 'refused') return say('file_refused', whyRefused(file))
    if (file.runId !== null) return say('file_used', 'A run has begun with this file, and it belongs to its case now. Send the file again for another run.')
    if (file.size > maxBytes) return say('file_too_large', `This file is larger than ${mostOf(maxBytes)}.`)
    if (file.state === 'ready' && !takesType(types, file.type)) return say('file_kind', types ? `By its content, this file is "${file.type}". Only these are taken here: ${kindsIn(types)}.` : 'This file holds a program, and none is taken here.')
    return []
  })
}

export const isWaiting = (places: readonly FilePlace[], files: ReadonlyMap<string, FileRow>): boolean => places.some(({ id }) => files.get(String(id))?.state === 'waiting')
