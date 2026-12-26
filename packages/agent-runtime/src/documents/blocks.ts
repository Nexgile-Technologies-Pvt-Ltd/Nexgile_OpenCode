/** What a file becomes before anybody chooses from it: its text in the order of reading, with what says where each piece stands. */

export interface Block {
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
export type Converted = FileText | { kind: 'unreadable'; why: Unreadable }

export const unreadable = (why: Unreadable): Converted => ({ kind: 'unreadable', why })

/** More text than this is not kept: about 2,000 pages. */
export const MOST_CHARACTERS = 6_000_000

/** What stands again at the beginning of each part of a table. */
const MOST_HEAD = 400

/** Two signs without a meaning of their own, in the text of a reader only: what stands between them is struck out. */
const [STRUCK, STRUCK_END] = ['\uE000', '\uE001']
/** A person sees the line through the words; without it they would hold. */
export const struck = (text: string): string => STRUCK + text + STRUCK_END

/** For a text that was cut: what is struck out in it stays so. */
export const halfStruck = (text: string): string => (text.lastIndexOf(STRUCK) > text.lastIndexOf(STRUCK_END) ? text + STRUCK_END : text)

const written = (text: string): string => text
  .replace(/\uE001(\s*)\uE000/g, '$1')
  .replace(/\uE000(\s*)([^\uE001]*?)(\s*)\uE001/g, (_, before: string, words: string, after: string) => (words === '' ? before + after : `${before}[struck out: ${words}]${after}`))
  .replace(/[\uE000\uE001]/g, '')

/** Collects the text, and stops when it is enough. */
export class Blocks {
  readonly all: Block[] = []
  /** The first rows of each table, by its number. */
  private readonly tables: string[] = []
  private characters = 0
  isFull = false

  add(block: Block): void {
    const text = written(block.text).replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').trim()
    if (text === '' || this.isFull) return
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
    if (head.length <= MOST_HEAD) this.tables[table] = head
  }

  /** `notes`: what else is to be said about it. */
  result(notes: string[] = []): Converted {
    if (this.all.length === 0) return unreadable('empty')
    const tables = this.tables.map((head) => written(head).replace(/[^\S\n]+/g, ' '))
    return { kind: 'text', blocks: this.all, ...(tables.some((head) => head !== '') ? { tables } : {}), notes: this.isFull ? [...notes, 'The document is very long. Only its first 6 million characters were read.'] : notes }
  }
}
