/** The files that an area reads: those of before, or every kind where `files` is among its features (FIL-3). For whoever needs the text alone. */
import { type Cutting, noteOfScans, type ReadFile, type Unreadable, unreadable } from '@nexgile/agent-spec/documents'
import { kindOfBytes, TYPES } from '@nexgile/agent-spec/file-kinds'
import { formOf, type Form } from '../convert.ts'
import type { DocumentReader } from '../reader.ts'
import { readerTypeOf } from './kinds.ts'
import { nameOfPage } from './papers.ts'
import { sentenceOf } from './said.ts'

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

/** Pages that are pictures are named in the notes. */
export async function readAny(reader: Pick<DocumentReader, 'read' | 'readWhole'>, file: NamedFile & { bytes: Uint8Array }, everyKind: boolean, signal?: AbortSignal, cutting?: Cutting): Promise<ReadFile> {
  const { name, bytes } = file
  if (!everyKind) {
    const why = cannotRead(file, false)
    return why === null ? reader.read((file.type && FORM_BY_TYPE[file.type]) || formOf(name)!, bytes, signal, cutting) : unreadable(why)
  }
  const type = readerTypeOf({ name, type: file.type ?? (await kindOfBytes(bytes, name)).type })
  if (type === null) return unreadable('other_file')
  const { scans, about: _, files: __, papers = [], ...read } = await reader.readWhole(type, bytes, signal, cutting)
  if (read.kind !== 'text') return read
  const pictures = papers.flatMap((paper) => paper.scans.map((page) => nameOfPage(paper, page)))
  if (read.parts.length === 0 && pictures.length > 0) return unreadable('scan')
  const notes = [...(scans ? [noteOfScans(scans)] : []), ...(pictures.length > 0 ? [sentenceOf({ code: 'pictures', count: pictures.length, places: pictures })] : [])]
  return { ...read, notes: [...notes, ...read.notes] }
}
