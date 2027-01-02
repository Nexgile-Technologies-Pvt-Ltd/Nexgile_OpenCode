/**
 * The files that people gave with an answer, as an agent reads them (#1656). A field of the format `file` holds only the number of the file. When
 * the input of an agent has such a field, the text of the file stands below the input in the first message, marked as data.
 */
import type { RowsRead } from '@nexgile/agent-spec/data-step'
import type { DataSchema, ObjectData } from '@nexgile/agent-spec/schema'
import type { Actor, BesidePages, ContentKind, Json, RunEvent, RunScope, OpenedMark } from '../contracts/index.ts'
import type { ReadsGivenTables } from '../own-tables/index.ts'
import { type AboutFile, type Part, type RowsOrder, type Unreadable, WHY_UNREADABLE } from '../documents/index.ts'
import { shorten } from './data-text.ts'
import { beginningsIn, type DocumentOfFile } from './documents-of-file.ts'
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

/** Below the message with which it came, a file is one of that message, also in every question after it. */
export const withItsMessage = (file: InputFile): InputFile => (typeof file.field === 'string' ? file : { ...file, field: { message: 'this' } })
/** The same for a text that was read as one of an earlier message. */
export const textWithItsMessage = (read: SourceText): SourceText => ({ ...read, source: read.source.replace(/with an earlier message$/, placeOf({ field: { message: 'this' } })) })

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
  /** In an archive, or on an email or a PDF: what each of them is, such as `photos/1.jpg`. */
  names?: readonly string[]
}

/** Why nobody gets the bytes of a file. The last two: it lies in another system, and somebody has changed it there, or the system does not give it any more (STP-7). */
export type NotHere = 'lost' | /** A step has opened it with a key, and agents may not read it. */ 'opened' | 'changed_there' | 'not_given'
const WHY_NOT_HERE: Readonly<Record<NotHere, string>> = {
  lost: 'It is lost.',
  opened: 'It came encrypted, and a step of the workflow has opened it for the work alone: no agent may read it.',
  changed_there: 'It lies in another system, and somebody has changed it there since it was handed in, so it is not the file that was meant. Somebody has to hand it in again.',
  not_given: 'It lies in another system, which does not give it any more. Somebody has to look at it there.',
}
const whyNot = (why: Unreadable | NotHere): string => (why in WHY_NOT_HERE ? WHY_NOT_HERE[why as NotHere] : WHY_UNREADABLE[why as Unreadable])

/** `about`: what is in it and what is missing, where every kind of file is read (FIL-3). */
export type FileOfCase = { name: string; about?: AboutFile; recognised?: Recognised; pictures?: PicturesOfFile } & ({ kind: 'text'; parts: readonly Part[]; notes: readonly string[]; /** Of an archive or an email with files: how many parts belong to which file, in their order. */ files?: ReadonlyArray<{ name: string; parts: number }>; /** Of the scan of a pile: where each paper begins and ends, and which of its pages are not there. */ documents?: readonly DocumentOfFile[] } | { kind: 'no_text'; why: Unreadable | NotHere })

/** `givenTables`: those in the CSV, Excel and JSON files that a person has added, for an agent that is asked about them (DAT-6). */
/** `opened`: a step has opened the file with a key of the area, so what stands in it is hidden in the run. */
export type RowsOfCase = RowsRead & { opened?: OpenedMark }

/** What came of a password. `until`: too many were wrong, and nobody tries one before. `no_file`: this case has no such file. The others are those of `../locked-files`. */
export type PasswordTried = { is: 'open' | 'wrong' | 'rights' | 'other_way' | 'elsewhere' | 'damaged' | 'too_much' | 'lost' | 'not_now' | 'refused' | 'no_file' } | { is: 'too_many'; until: string }

export interface CaseFiles extends Partial<ReadsGivenTables> {
  /**
   * The text of a file that a person gave with an answer. Null: nobody gave this case such a file.
   *
   * - Repeat: the same text. A file never changes; a word that was read from a picture does, when a person corrects it.
   * - Restart: it is read again.
   * - Cancel: rejects with the reason of `signal`.
   *
   * One that a step has opened with a key is not read, unless agents may read all of it. `forWork`: not for an agent, but for a step or a check of the Runtime itself.
   */
  read(scope: Pick<RunScope, 'areaId' | 'caseId'>, id: string, signal?: AbortSignal, forWork?: 'for work'): Promise<FileOfCase | null>

  /**
   * The same for a step of a run that can wait: when many pages of the file are pictures that nobody has read yet, the number of a wait instead, and the
   * run gets `pagesSignal` when they are read. `stepKey`: whoever asks once more under the same one waits under the same number. Absent: nobody waits.
   * When the file opens only with a password, and somebody is asked for it, the number of the question: the run gets `questionSignal`, and reads the file then. `asksNobody`: whoever reads it
   * hears that it needs one, and can have read it somewhere.
   */
  readOrWait?(scope: RunScope, id: string, stepKey: string, signal?: AbortSignal, asksNobody?: boolean): Promise<{ file: FileOfCase | null } | { waitsForPages: string } | { waitsForPassword: string }>

  /**
   * Of files that a step reads in another way: the number of the question for which the run waits, when one of them opens only with a password and somebody is asked for it. Null: none of
   * them waits for anybody. Absent: nobody is asked.
   */
  askForPassword?(scope: RunScope, ids: readonly string[]): Promise<string | null>

  /**
   * Opens a file that needs a password with the one that an agent has read, such as in a second email (docs/agents/locked-files.md). Absent: no agent can. The password is kept nowhere.
   *
   * - Repeat: one that is open stays open. A wrong one counts again, and after five of them nobody tries one for a while.
   * - Restart: it is tried again.
   * - Cancel: it runs to its end.
   */
  openWith?(scope: RunScope, id: string, password: string, by: { step: string; actor: Actor }): Promise<PasswordTried>

  /**
   * The rows of a table in such a file as data, for a step that takes them (FIL-3), or why there are none. Null: nobody gave this case such a file.
   *
   * - Repeat: the same rows. A file never changes.
   * - Restart: it is read again.
   * - Cancel: rejects with the reason of `signal`.
   */
  rows(scope: Pick<RunScope, 'areaId' | 'caseId'>, id: string, order: RowsOrder, signal?: AbortSignal): Promise<RowsOfCase | null>

  /**
   * What goes along in such a file and stands on none of its pages, for whoever sends it to somebody outside (#2215): no agent reads it, and no picture in it is
   * read. Nobody gave this case such a file, or nobody can open it: nothing is known of it, and the list is empty.
   */
  besidePages?(scope: Pick<RunScope, 'areaId' | 'caseId'>, id: string, signal?: AbortSignal): Promise<BesidePages[]>

  /**
   * Hears which kinds of personal data the checks of the content have found in a file that an agent read: kinds, and never a value. The list of all files shows them (FIL-7).
   *
   * - Repeat: nothing changes.
   * - Restart: the step that read the file tells it again.
   */
  noteFound?(scope: Pick<RunScope, 'areaId'>, id: string, kinds: readonly ContentKind[]): Promise<void>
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

/** Each file is told of once, and one that was locked when somebody looked first a second time when it is open. */
export const readKey = (id: string, file: FileOfCase): string => `file.read:${id}${isLockedFile(file) ? '/locked' : ''}`
/** It opens only with a password, and nobody has typed it in yet. */
export const isLockedFile = (file: FileOfCase | null): boolean => file?.kind === 'no_text' && file.why === 'password'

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
  if (file === null) return { source: `the file ${placeOf(of)}`, text: typeof of.field === 'string' ? '[This case has no such file, so nobody can read it here. The field holds something else than a file that a person gave with an answer.]' : '[This file is not here any more.]', unread: true }
  const source = `the file "${file.name}" ${placeOf(of)}`
  if (file.kind === 'no_text') return { source, text: noText(file), unread: true, ...(isLockedFile(file) && { locked: true }) }
  const texts: string[] = file.notes.map((note) => `[${note}]`)
  const parts = withPlaces(file.parts, beginningsIn(file))
  let from = 0
  const files = (file.files ?? [{ name: '', parts: parts.length }]).map(({ name, parts: count }) => ({ name, texts: parts.slice(from, (from += count)) }))
  const shares = sharesOf(files.map(({ texts }) => lengthOf(texts)), most, file.files ? MOST_OF_A_FILE : most)
  for (const [index, { name, texts: own }] of files.entries()) {
    let left = shares[index]!
    const end = own.findIndex((text) => (left -= text.length) < 0)
    texts.push(...(end < 0 ? own : own.slice(0, end)))
    if (end >= 0) texts.push(`[The file ${name === '' ? '' : `"${name}" `}goes on here. The last ${own.length - end} of its ${own.length} parts are left out, because it is too long. Say so when you need them.]`)
  }
  return { source, text: texts.join('\n\n') }
}

/**
 * What an agent with a workbench reads about a file that it works on there: an archive with hundreds of files would fill each of its requests, and it unpacks
 * it anyway. Null: the text of this one stands in the message as usual.
 */
export function onBench(of: InputFile, file: FileOfCase | null): SourceText | null {
  // what lies there is locked too, and it hears how it can be opened
  if (file === null || isLockedFile(file)) return null
  const source = `the file "${file.name}" ${placeOf(of)}`
  if (file.kind === 'no_text') return file.why === 'lost' ? null : { source, text: '[Its text is not here. The file itself lies in the folder /work/given of your workbench.]', unread: true }
  // an email or a PDF with files says something itself, and that stands before them under no name
  if (file.files === undefined || file.files[0]?.name === '') return null
  return { source, text: `[An archive with ${file.about?.holds.files ?? file.files.length} files. It lies in the folder /work/given of your workbench: unpack it there.]`, unread: true }
}

const noText = ({ why }: Extract<FileOfCase, { kind: 'no_text' }>): string => `[No text of this file is here. ${whyNot(why)} When you need it, say so. Do not guess what stands in it.]`

/** Where a page or a chapter begins, its name stands above it. `beginnings`: what else is said there. */
function withPlaces(parts: readonly Part[], beginnings: ReadonlyMap<string, string>): string[] {
  let last = ''
  return parts.map(({ place, text }) => {
    const begins = beginnings.get(place)
    const said = place !== '' && place !== last ? `[${place}${begins === undefined ? '' : ` · ${begins}`}]\n${text}` : text
    last = place
    return said
  })
}

/** What an agent reads that opens a file while it works, from this part on, in about `most` characters. Null: the file ends before it. */
export function textFrom(file: FileOfCase, from: number, most: number): SourceText | null {
  const source = `the file "${file.name}"`
  if (file.kind === 'no_text') return from === 1 ? { source, text: noText(file) } : null
  const all = file.parts.length
  if (from > Math.max(all, 1)) return null
  const texts = withPlaces(file.parts.slice(from - 1), beginningsIn(file))
  let left = most
  // one part is always there, or nobody would come to the next one
  const end = texts.findIndex((text, index) => (left -= text.length) < 0 && index > 0)
  const shown = end < 0 ? texts : texts.slice(0, end)
  if (shown[0] !== undefined) shown[0] = shorten(shown[0], '', most).text
  const next = from + shown.length
  return {
    source,
    text: [
      ...(from === 1 ? file.notes.map((note) => `[${note}]`) : []), ...shown,
      ...(next > all ? [] : [`[The file goes on here: these were the parts ${from} to ${next - 1} of ${all}. Open it again with "from": ${next} to read on.]`]),
    ].join('\n\n'),
  }
}

const lengthOf = (texts: readonly string[]): number => texts.reduce((sum, { length }) => sum + length, 0)

/** So many characters each file in an archive gets: what a short one does not need goes to the long ones, in equal shares. No one gets more than `each`. */
function sharesOf(lengths: readonly number[], most: number, each: number): number[] {
  const shares = lengths.map(() => 0)
  let left = most
  const byLength = lengths.map((length, index) => ({ length: Math.min(length, each), index })).sort((a, b) => a.length - b.length)
  for (const [done, { length, index }] of byLength.entries()) {
    shares[index] = Math.min(length, Math.floor(left / (byLength.length - done)))
    left -= shares[index]!
  }
  return shares
}

/** So much of a file goes to the agent, when so much is left for all of them. Each file in an archive counts as one that was handed in alone. */
export const mostOf = (file: FileOfCase | null, left: number): number => (file?.kind === 'text' && file.files ? left : Math.min(MOST_OF_A_FILE, left))
