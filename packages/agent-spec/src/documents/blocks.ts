/** What a file becomes before anybody chooses from it: its text in the order of reading, with what says where each piece stands. */
import { fences } from './fences.ts'
import { written, writtenLength } from './struck.ts'

export interface Block {
  /** What is struck out in it stands between two signs (`struck.ts`). */
  text: string
  /** A heading: 1 is the highest. */
  level?: number
  /** Where it begins, in a file that has pages. */
  page?: number
  /** Where it begins, in a file that has only lines. */
  line?: number
  /** The document quotes it from elsewhere: what it says is not what this document says. */
  isQuoted?: boolean
  /** The row of a table: its number in `tables`. */
  table?: number
  /** It is one of the rows that `tables` has for this table. */
  isHead?: boolean
}

/** Pages that are pictures of a text, which this reader does not read. A program that recognises text can. */
export interface Scans {
  pages: number[]
  /** So many pages has the document. */
  of: number
}

/**
 * - `password`: it opens only with one, or with rights that a server of the company gives
 * - `scan`: pictures of pages, without a text
 * - `empty`: there is no text in it at all
 * - `damaged`: it is not what its name says, or a part of it is missing
 * - `old_word`: a Word file of the time before 2007 (`.doc`), and nothing here opens it
 * - `old_office`: the same for the other files of old offices
 * - `other_kind`: no text is read from this kind of file here
 * - `other_file`: the same, where Excel, PowerPoint, emails and more are read (FIL-3)
 * - `too_much`: reading it took too long or too much memory
 * - `archive_size`: an archive with too many files, or one that becomes too large when it is unpacked
 * - `archive_depth`: an archive in an archive in an archive
 * - `archive_names`: an archive in which a file wants to lie outside of the folder into which somebody unpacks it
 * - `unclear`: a picture in which a program finds nothing that it can read for sure
 */
export const UNREADABLE = ['password', 'scan', 'empty', 'damaged', 'old_word', 'old_office', 'other_kind', 'other_file', 'too_much', 'archive_size', 'archive_depth', 'archive_names', 'unclear'] as const
export type Unreadable = (typeof UNREADABLE)[number]

/** For an agent, and for whoever reads what it was told. */
export const WHY_UNREADABLE: Readonly<Record<Unreadable, string>> = {
  password: 'It opens only with a password, or with rights that a server of the company gives.',
  scan: 'It holds pictures of pages, and no text.',
  empty: 'There is no text in it.',
  damaged: 'The file is damaged, or it is not what its name says.',
  old_word: 'It is a Word file of the time before 2007 (".doc"). Somebody has to save it as ".docx" first.',
  old_office: 'It is a file of an old office program, such as ".xls" or ".ppt", and nothing here opens it. Somebody has to save it as ".xlsx", ".pptx", ".docx" or PDF first.',
  other_kind: 'No text is read from this kind of file. PDF, Word, web pages and plain text are read.',
  other_file: 'No text is read from this kind of file. PDF, Word, Excel, PowerPoint, emails, web pages, drawings of processes, plain text, pictures and zip files with them are read.',
  too_much: 'It is too large or too complicated to be read in time.',
  archive_size: 'It is an archive that holds more than 10,000 files, or more than 500 MB when it is unpacked. Such a file can be made to do harm, so nothing of it was read.',
  archive_depth: 'It is an archive in which an archive lies that holds another archive. Such a file can be made to do harm, so nothing of it was read. Somebody has to send the files without so many archives.',
  archive_names: 'It is an archive with a file that wants to be put outside of its own folder. Such a file can be made to do harm, so nothing of it was read.',
  unclear: 'It is a picture in which a program finds no text that it can read for sure: a photo of something else, handwriting, or a dark or blurred picture. A person has to look.',
}

export interface FileText {
  kind: 'text'
  blocks: Block[]
  /** The first line of a file that is a table, without which no other line can be understood. */
  head?: string
  /** The same for each table in the document: its first rows. Empty: there is nothing to repeat. */
  tables?: string[]
  /** What of the file is not in the blocks, in plain words. */
  notes: string[]
  scans?: Scans
}
export interface NotRead {
  kind: 'unreadable'
  why: Unreadable
  scans?: Scans
}
export type Converted = FileText | NotRead

export const unreadable = (why: Unreadable): NotRead => ({ kind: 'unreadable', why })

/** For whoever hears of a document of which nobody reads these pages. */
export const noteOfScans = ({ pages, of }: Scans): string => `${pagesOf(pages)} of ${of} ${pages.length === 1 ? 'is a picture' : 'are pictures'} without a text. What stands there is not known.`

/** "The pages 1, 2, 7 to 40", and not more than ten of such pieces: a long scan has a thousand pages. */
export function pagesOf(numbers: readonly number[]): string {
  if (numbers.length === 1) return `Page ${numbers[0]}`
  const pieces: Array<[first: number, last: number]> = []
  for (const number of numbers) {
    const last = pieces.at(-1)
    if (last && last[1] === number - 1) last[1] = number
    else pieces.push([number, number])
  }
  const some = pieces.slice(0, 10)
  const more = numbers.length - some.reduce((sum, [first, last]) => sum + last - first + 1, 0)
  return `The pages ${some.map(([first, last]) => (first === last ? first : last === first + 1 ? `${first}, ${last}` : `${first} to ${last}`)).join(', ')}${more > 0 ? ` and ${more.toLocaleString('en-US')} more` : ''}`
}

/** More text than this is not kept: about 2,000 pages. */
export const MOST_CHARACTERS = 6_000_000

/** What stands again at the beginning of each part of a table. */
const MOST_HEAD = 400

const tidy = (text: string): string => text.replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').trim()

/** Code keeps the spaces of its lines: without them a YAML file or a Python program says something else. Those of the whole block, as in a list, go. */
function withCode(text: string): string {
  const kindOf = fences()
  let before = 0
  return text.split('\n').flatMap((line) => {
    const kind = kindOf(line)
    if (kind === 'fence') before = line.length - line.trimStart().length
    if (kind !== 'code') return tidy(line) === '' ? [] : [tidy(line)]
    const own = line.length - line.trimStart().length
    return [line.slice(Math.min(before, own)).trimEnd()]
  }).join('\n')
}

/** Collects the text, and stops when it is enough. */
export class Blocks {
  readonly all: Block[] = []
  /** The first rows of each table, by its number. */
  private readonly tables: string[] = []
  private characters = 0
  isFull = false

  /** `hasCode`: a block of code of a Markdown text is in it. */
  add(block: Block, hasCode = false): void {
    const text = hasCode ? withCode(block.text) : tidy(block.text)
    if (this.isFull || written(text) === '') return
    const free = MOST_CHARACTERS - this.characters
    this.characters += text.length
    this.isFull = text.length > free
    this.all.push({ ...block, text: this.isFull ? text.slice(0, free).toWellFormed() : text })
  }

  /** The number of a table that begins. */
  addTable(): number {
    return this.tables.push('') - 1
  }

  /** The first rows of a table, unless they are as long as a text. */
  setHead(table: number, head: string): void {
    if (writtenLength(head) <= MOST_HEAD) this.tables[table] = head
  }

  /** `notes`: what else is to be said about it. */
  result(notes: string[] = [], scans?: Scans): Converted {
    if (this.all.length === 0) return unreadable('empty')
    return { kind: 'text', blocks: this.all, ...(this.tables.some((head) => head !== '') ? { tables: this.tables } : {}), ...(scans && { scans }), notes: this.isFull ? [...notes, 'The document is very long. Only its first 6 million characters were read.'] : notes }
  }
}
