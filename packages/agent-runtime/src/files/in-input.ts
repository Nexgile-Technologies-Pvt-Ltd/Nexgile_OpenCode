/** The files that the input of a workflow names: where they stand, and whether each of them may stand there. */
import { takesType, wordsOfTypes } from '@nexgile/agent-spec/file-kinds'
import type { DataSchema, ReadingLevel } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject, LinkedWhy } from '../contracts/index.ts'
import type { FileRow } from '../store/index.ts'
import { type FileSizes, mostFor, mostForLink, USUAL_FILE_SIZES } from './rules.ts'

export const FILE_ID = /^file-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/** A place of an input in which a file stands. */
export interface FilePlace {
  path: (string | number)[]
  /** What stands there: the number of a file, when it is right. */
  id: Json
  /** Of the field, as the package has them. */
  types: string[] | undefined
  /** Null: the package names no limit (`mostFor`). */
  maxBytes: number | null
  /** How much is read on its pages that are pictures. Left out: the package says nothing about it. */
  reading?: ReadingLevel | undefined
}

/** `invoice`, or `papers.2` for the second one of a list, as an agent reads it. */
export const fieldOf = ({ path }: Pick<FilePlace, 'path'>): string => path.map((part) => (typeof part === 'number' ? part + 1 : part)).join('.')

export function filePlaces(schema: DataSchema, value: Json | undefined, path: FilePlace['path'] = []): FilePlace[] {
  if (value === undefined || value === null) return []
  if (schema.type === 'string') return schema.format === 'file' ? [{ path, id: value, types: schema.types, maxBytes: schema.max_bytes ?? null, ...(schema.reading && { reading: schema.reading }) }] : []
  if (schema.type === 'array') return Array.isArray(value) ? value.flatMap((one, index) => filePlaces(schema.items, one, [...path, index])) : []
  if (schema.type !== 'object' || typeof value !== 'object' || Array.isArray(value)) return []
  return Object.entries(schema.properties).flatMap(([name, field]) => (Object.hasOwn(value, name) ? filePlaces(field, value[name], [...path, name]) : []))
}

/** A file that came beside the input, and the field that it is for: `invoice`, `sender.letter`, or `papers`, which can come several times. */
export interface FileBeside {
  field: string
  id: string
}

/** The input with these files in their fields. The second one for a list stands behind the first. */
export function withFilesBeside(schema: DataSchema, input: JsonObject, files: readonly FileBeside[]): { input: JsonObject; problems: FileFieldProblem[] } {
  const filled = structuredClone(input)
  const problems = files.flatMap(({ field, id }): FileFieldProblem[] => {
    const path = field.split('.')
    const problem = putFile(schema, filled, path, id)
    return problem ? [{ path, ...problem }] : []
  })
  return { input: filled, problems }
}

type Holder = Record<string, Json>

function putFile(schema: DataSchema, input: JsonObject, path: readonly string[], id: string): Pick<FileFieldProblem, 'code' | 'message'> | null {
  let [shape, at]: [DataSchema, Holder] = [schema, input as Holder]
  for (const [index, name] of path.entries()) {
    const field = shape.type === 'object' && Object.hasOwn(shape.properties, name) ? shape.properties[name]! : null
    if (field === null) return NO_SUCH_FIELD
    const isLast = index === path.length - 1
    const isList = field.type === 'array' && field.items.type === 'string' && field.items.format === 'file'
    if (isLast && isList) {
      const list = (at[name] ??= [])
      if (!Array.isArray(list)) return NO_SUCH_FIELD
      list.push(id)
      return null
    }
    if (isLast) {
      if (field.type !== 'string' || field.format !== 'file') return NO_SUCH_FIELD
      if (at[name] !== undefined && at[name] !== null) return { code: 'file_twice', message: 'This field takes one file, and there are two for it.' }
      at[name] = id
      return null
    }
    const next = (at[name] ??= {})
    if (typeof next !== 'object' || next === null || Array.isArray(next)) return NO_SUCH_FIELD
    ;[shape, at] = [field, next as Holder]
  }
  return NO_SUCH_FIELD
}
const NO_SUCH_FIELD = { code: 'file_wrong', message: 'The workflow has no field of this name that takes a file.' } as const

/** The files that stand anywhere in a value whose shape nobody knows yet, by their numbers and in their order, and where each stands first: `papers/0`. */
export function filesStandingIn(value: unknown): Map<string, string> {
  const found = new Map<string, string>()
  // a list of work in place of a call in a call: whoever sends the value chooses how deep it is
  const left: Array<[at: string, value: unknown]> = [['', value]]
  while (left.length > 0) {
    const [at, one] = left.pop()!
    if (typeof one === 'string') {
      if (FILE_ID.test(one) && !found.has(one)) found.set(one, at)
    } else if (typeof one === 'object' && one !== null) left.push(...Object.entries(one).map(([name, inside]): [string, unknown] => [at === '' ? name : `${at}/${name}`, inside]).toReversed())
  }
  return found
}

export const fileIdsIn = (value: unknown): string[] => [...filesStandingIn(value).keys()]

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
  /** All files of this start together are more than the area takes at once. */
  | 'files_too_large'
  | 'file_empty'
  /** What stands in the place of the file is none, and no way to one. */
  | 'file_wrong'
  /** Two files came for a field that takes one. */
  | 'file_twice'
  /** Of an event: the area does not fetch files from this address. */
  | 'file_not_allowed'
  /** Of an event: the system at this address did not give the file. */
  | 'file_not_fetched'
  /** One event brings too many files, or too many lie here that no run has begun with. */
  | 'too_many_files'
  /** The files of the area take all the room that its settings give them. */
  | 'area_full'
  /** The storage of the whole Runtime is full, where it has a limit. */
  | 'runtime_full'
  | LinkProblem

/** What is wrong with a link to a file (STP-7). */
export type LinkProblem =
  /** The area takes no links from a place with this name. */
  | 'place_unknown'
  /** The system gives no such file, or none that can be read from there. */
  | 'link_refused'
  /** The system gives no answer now. */
  | 'link_away'
  /** The area looks for viruses in every file, and nobody looks for them in one that stays there. */
  | 'link_not_looked_at'

export interface FileFieldProblem {
  path: FilePlace['path']
  code: FileFieldCode
  message: string
}

export const mostOf = (bytes: number): string => (bytes % (1024 * 1024) === 0 ? `${bytes / 1024 / 1024} MB` : `${bytes} bytes`)
export const kindsIn = (types: readonly string[]): string => wordsOfTypes(types).map((word) => (typeof word === 'string' ? word : word.type)).join(', ')

/** Of a file that came as a link. */
const WHY_NOT_GIVEN: Record<LinkedWhy, string> = {
  not_there: 'The file is not there any more, or the account of the connection does not see it.',
  not_below: 'The file lies outside of the place that an administrator has named.',
  wrong_place: 'The place that an administrator has named is not right.',
  not_a_file: 'There is no file under this link, but a folder, a shortcut or a page.',
  not_one: 'Two files have this name there. Give the whole address of the one that you mean.',
  only_whole: 'Its system gives the file only as a whole.',
  no_version: 'Its system does not say which version of the file it gives, so nobody would notice a change.',
  virus: 'Its system has found a virus in the file. Nobody gets it.',
  changed: 'Somebody has changed the file since it was handed in.',
  not_allowed: 'The account of the connection may not read this file.',
  no_sign_in: 'The connection, or the person, has to sign in anew before this file can be read.',
  away: 'The system in which this file lies gives no answer.',
}
const WHY_REFUSED: Record<NonNullable<FileRow['why']>, (finding: string) => string> = {
  virus: (finding) => `The program that looks for viruses found "${finding}" in this file. Nobody gets it.`,
  two_kinds: () => 'This file is two kinds of file at once: one program reads it as this and another one as that. Save it anew, and send that one.',
  changed: () => 'This is not the file that was meant: somebody has changed it, or its digest is another one. Send it again.',
  not_looked_at: () => 'Nobody could look for viruses in this file, and this area takes none without. Send it again in a few minutes.',
  not_taken: (finding) => `The program that looks for viruses does not take this file. ${finding}`,
  lost: () => 'What arrived of this file is gone. Send it again.',
  only_whole: () => 'The system in which this file lies gives it only as a whole, and it is too large for that here.',
  not_given: (finding) => WHY_NOT_GIVEN[finding as LinkedWhy] ?? WHY_NOT_GIVEN.not_there,
  too_large: () => 'Nobody can read a file of this kind that is so large, not even in parts.',
  does_not_fit: () => 'What came does not fit the shape that the package says, so no file was written. People can look at it, and nothing gets it.',
}
export const whyRefused = ({ why, finding }: Pick<FileRow, 'why' | 'finding'>): string => WHY_REFUSED[why!](finding ?? '')

/** What is wrong with the files of an input. One that nobody has looked at is not wrong: `isWaiting` says so. `sizes`: what the area takes, whatever a field says. */
export function fileProblems(places: readonly FilePlace[], files: ReadonlyMap<string, FileRow>, sizes: FileSizes = USUAL_FILE_SIZES): FileFieldProblem[] {
  const problems = places.flatMap(({ path, id, types, maxBytes }): FileFieldProblem[] => {
    const say = (code: FileFieldCode, message: string) => [{ path, code, message }]
    const file = typeof id === 'string' ? files.get(id) : undefined
    if (!file) return say('file_unknown', 'You gave no such file here, or its time is over. Send the file first, and then name its number.')
    if (file.state === 'coming') return say('file_not_whole', `Only ${file.received} of the ${file.size} bytes of this file are here. Send the rest first.`)
    if (file.state === 'refused') return say('file_refused', whyRefused(file))
    if (file.runId !== null) return say('file_used', 'A run has begun with this file, and it belongs to its case now. Send the file again for another run.')
    const most = file.link?.stays ? mostForLink(maxBytes) : mostFor(maxBytes, sizes.file)
    if (file.size > most) return say('file_too_large', `This file is larger than ${mostOf(most)}.`)
    if (file.state === 'ready' && !takesType(types, file.type)) return say('file_kind', types ? `By its content, this file is "${file.type}". Only these are taken here: ${kindsIn(types)}.` : 'This file holds a program, and none is taken here.')
    return []
  })
  const tooMuch = problems.length > 0 ? null : tooLargeTogether(places, (id) => (files.get(id)?.link?.stays ? 0 : files.get(id)?.size), sizes)
  return tooMuch ? [tooMuch] : problems
}

/** What is wrong with all files of one start together, at the first one that is too many. The same file in two fields counts once. */
export function tooLargeTogether(places: readonly Pick<FilePlace, 'path' | 'id'>[], sizeOf: (id: string) => number | undefined, { start }: Pick<FileSizes, 'start'>): FileFieldProblem | null {
  if (start === null) return null
  let sum = 0
  const known = new Set<Json>()
  for (const { path, id } of places) {
    if (typeof id !== 'string' || known.has(id)) continue
    known.add(id)
    sum += sizeOf(id) ?? 0
    if (sum > start) return { path, code: 'files_too_large', message: `With this file, the files of this start have more than ${mostOf(start)} together, and that is the most.` }
  }
  return null
}

export const isWaiting = (places: readonly FilePlace[], files: ReadonlyMap<string, FileRow>): boolean => places.some(({ id }) => files.get(String(id))?.state === 'waiting')
