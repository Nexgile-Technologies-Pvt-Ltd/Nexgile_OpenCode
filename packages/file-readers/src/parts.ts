/** What a reader gives of a file that it reads part by part (DRD-12): a page of a PDF, a chapter of a long Word file, a piece of a long text. */
import type { Holds, ReadingNote } from './notes.ts'
import type { FilePicture } from './pictures.ts'

export interface ReadPart {
  markdown: string
  notes: ReadingNote[]
  /** The pictures in this part, numbered from 1, at their places in its text. */
  pictures: FilePicture[]
  /** Letters and digits of the file's own text (`contentCharacters`). */
  characters: number
  holds?: Holds
  /** Of the hidden sheets of a workbook, by their names, those with nothing that a person cannot see elsewhere: empty ones, and the choices of a list. */
  seenAnyway?: string[]
  /** A page of a PDF that is a picture of text (DRD-5). */
  scanned?: boolean
  /** The text with what `markdown` leaves out, for whoever looks for personal data only (`Converted.whole`). */
  whole?: string
}

/** A file that a reader has open: how many parts it has, and each of them from number `from` on; null for one that cannot be read. */
export interface OpenFile {
  total: number
  parts(from: number): AsyncIterable<ReadPart | null>
}
