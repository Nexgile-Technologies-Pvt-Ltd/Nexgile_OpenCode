/** What a file becomes before anybody chooses from it: its text in the order of reading, with what says where each piece stands. */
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

/**
 * - `password`: it opens only with one, or with rights that a server of the company gives
 * - `scan`: pictures of pages, without a text
 * - `empty`: there is no text in it at all
 * - `damaged`: it is not what its name says, or a part of it is missing
 * - `old_word`: a Word file of the time before 2007 (`.doc`)
 * - `other_kind`: no text is read from this kind of file here
 * - `too_much`: reading it took too long or too much memory
 */
export const UNREADABLE = ['password', 'scan', 'empty', 'damaged', 'old_word', 'other_kind', 'too_much'] as const
export type Unreadable = (typeof UNREADABLE)[number]

/** For an agent, and for whoever reads what it was told. */
export const WHY_UNREADABLE: Readonly<Record<Unreadable, string>> = {
  password: 'It opens only with a password, or with rights that a server of the company gives.',
  scan: 'It holds pictures of pages, and no text.',
  empty: 'There is no text in it.',
  damaged: 'The file is damaged, or it is not what its name says.',
  old_word: 'It is a Word file of the time before 2007 (".doc"). Somebody has to save it as ".docx" first.',
  other_kind: 'No text is read from this kind of file. PDF, Word, web pages and plain text are read.',
  too_much: 'It is too large or too complicated to be read in time.',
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
}
export interface NotRead {
  kind: 'unreadable'
  why: Unreadable
}
export type Converted = FileText | NotRead

export const unreadable = (why: Unreadable): NotRead => ({ kind: 'unreadable', why })

/** More text than this is not kept: about 2,000 pages. */
export const MOST_CHARACTERS = 6_000_000

/** What stands again at the beginning of each part of a table. */
const MOST_HEAD = 400

/** Collects the text, and stops when it is enough. */
export class Blocks {
  readonly all: Block[] = []
  /** The first rows of each table, by its number. */
  private readonly tables: string[] = []
  private characters = 0
  isFull = false

  add(block: Block): void {
    const text = block.text.replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').trim()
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
  result(notes: string[] = []): Converted {
    if (this.all.length === 0) return unreadable('empty')
    return { kind: 'text', blocks: this.all, ...(this.tables.some((head) => head !== '') ? { tables: this.tables } : {}), notes: this.isFull ? [...notes, 'The document is very long. Only its first 6 million characters were read.'] : notes }
  }
}
