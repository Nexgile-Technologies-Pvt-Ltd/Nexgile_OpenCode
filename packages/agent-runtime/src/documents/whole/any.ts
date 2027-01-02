/** The files that an area reads: those of before, or every kind where `files` is among its features (FIL-3). For whoever needs the text alone. */
import { type Cutting, noteOfScans, type ReadFile, type Unreadable, unreadable } from '@nexgile/agent-spec/documents'
import { kindOfBytes, kindOfFile, TYPES } from '@nexgile/agent-spec/file-kinds'
import { type GivenBytes, isAskedFor } from '../../own-process/index.ts'
import { formOf, type Form } from '../convert.ts'
import type { DocumentReader } from '../reader.ts'
import { readerTypeOf } from './kinds.ts'
import { nameOfPage } from './papers.ts'
import type { OwnDays } from './own-days.ts'
import type { WholeFile } from './read-whole.ts'
import { LEFT_OUT, type NoteCode, sentenceOf } from './said.ts'

/** What a look into the file says, and what browsers say about one whose name has no ending, or an unknown one. */
export const FORM_BY_TYPE: Readonly<Record<string, Form>> = { [TYPES.pdf]: 'pdf', [TYPES.docx]: 'docx', [TYPES.html]: 'html', [TYPES.markdown]: 'markdown', [TYPES.csv]: 'table', [TYPES.text]: 'text' }

/** `type`: what a look into the bytes has found. Left out when nobody has looked. */
export interface NamedFile {
  name: string
  type?: string
}

const isOldWord = ({ name, type }: NamedFile): boolean => type === TYPES.doc || /\.(?:doc|dot)$/i.test(name)

/** Why such a file is not read here, before anybody fetches it. Null: it is read. */
export function cannotRead({ name, type }: NamedFile, everyKind: boolean): Unreadable | null {
  if (everyKind) return readerTypeOf({ name, type: type ?? TYPES.unknown }) === null ? 'other_file' : null
  if (((type && FORM_BY_TYPE[type]) || formOf(name)) !== null) return null
  return isOldWord({ name, ...(type !== undefined && { type }) }) ? 'old_word' : 'other_kind'
}

/** With what the readers noticed, in codes for the pages of people. Without them: the file was read as before there were any. */
export type AnyFile = ReadFile & { noticed?: Array<{ code: NoteCode; count: number }>; days?: OwnDays }
/** The first note of an archive, and of an email or a PDF with files (`read-inside.ts`). */
const SAYS_WHAT = /^(?:This is an archive with|With the email came|Attached to this PDF (?:is|are)) \d/
/** Whether something of the file is not in the text that an agent gets. */
export const isInPart = ({ notes, noticed }: { notes: readonly string[]; noticed?: ReadonlyArray<{ code: NoteCode }> | undefined }): boolean =>
  // what has no code of its own is about an end that was cut off, unless it says what the file is
  noticed === undefined ? notes.length > 0 : notes.filter((note) => !SAYS_WHAT.test(note)).length > noticed.length || noticed.some(({ code }) => LEFT_OUT.includes(code))

/** Of a file of which only the text is read: its pages that are pictures are named in the notes. */
export function withoutPictures(whole: WholeFile): AnyFile {
  const { scans, about, beside: _, files: __, papers = [], ...read } = whole
  if (read.kind !== 'text') return read
  const pictures = papers.flatMap((paper) => paper.scans.map((page) => nameOfPage(paper, page)))
  if (read.parts.length === 0 && pictures.length > 0) return unreadable('scan')
  const notes = [...(scans ? [noteOfScans(scans)] : []), ...(pictures.length > 0 ? [sentenceOf({ code: 'pictures', count: pictures.length, places: pictures })] : [])]
  return { ...read, notes: [...notes, ...read.notes], noticed: [...(scans ? [{ code: 'pictures' as const, count: scans.pages.length }] : []), ...(pictures.length > 0 ? [{ code: 'pictures' as const, count: pictures.length }] : []), ...about.noticed] }
}

/** Pages that are pictures are named in the notes. */
export async function readAny(reader: Pick<DocumentReader, 'read' | 'readWhole'>, file: NamedFile & { bytes: GivenBytes }, everyKind: boolean, signal?: AbortSignal, cutting?: Cutting): Promise<AnyFile> {
  const { name, bytes } = file
  if (!everyKind) {
    const why = cannotRead(file, false)
    return why === null ? reader.read((file.type && FORM_BY_TYPE[file.type]) || formOf(name)!, bytes, signal, cutting) : unreadable(why)
  }
  const type = readerTypeOf({ name, type: file.type ?? (await (isAskedFor(bytes) ? kindOfFile(bytes, name) : kindOfBytes(bytes, name))).type })
  if (type === null) return unreadable('other_file')
  return withoutPictures(await reader.readWhole(type, bytes, signal, cutting))
}
