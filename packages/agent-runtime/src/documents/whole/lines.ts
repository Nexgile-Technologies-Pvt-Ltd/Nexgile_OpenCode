/**
 * The lines of a file as a person reads them (FIL-4): for a look at a file whose pages nobody draws, and to compare two versions of one. A heading is a
 * line, a paragraph is one, and each row of a table is one with its cells. It runs only in the process of `child.ts`.
 */
import type { Unreadable } from '@nexgile/agent-spec/documents'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import type { FileBytes } from '@nexgile/file-readers/bytes'
import type { ReadableContentType } from '@nexgile/file-readers/file-types'
import { FileLocked } from '@nexgile/file-readers/locked'
import { openFile } from '@nexgile/file-readers/read-file'
import { eachRowOfText, eachRowOfWorkbook, type SheetRow, TooManyTexts } from '@nexgile/file-readers/table-rows'
import { linesIn, openText } from '@nexgile/file-readers/text-pieces'
import { withoutUnseen } from '@nexgile/file-readers/unseen-words'
import { WholeText } from '@nexgile/file-readers/whole'
import { openWorkbook } from '@nexgile/file-readers/xlsx-workbook'
import { countPdf } from '../pdf.ts'
import { hasSigns, plainText } from './plain-text.ts'
import { shownOf } from './table-begin.ts'

export interface LinesOrder {
  /** So many at most. */
  lines: number
  /** So many characters of all of them. */
  letters: number
}
/** `isWhole`: whether the file has no more of them. */
export type LinesOfFile = { ok: true; lines: string[]; isWhole: boolean } | { ok: false; why: Unreadable }

/** Between the cells of a row. */
const BESIDE = ' | '
const NOT_CALCULATED = '='

export async function readLines(file: FileBytes, type: ReadableContentType, most: LinesOrder): Promise<LinesOfFile> {
  const taken = new Taken(most)
  try {
    if (type === TYPES.text || type === TYPES.markdown) taken.all(linesIn(openText(file).pieces()), /^\uFEFF/)
    else if (type === TYPES.csv) eachRowOfText(file, (row) => taken.add(lineOf(row)))
    else if (type === TYPES.pdf) taken.all(await linesOfPdf(file))
    else if (type === TYPES.xlsx) linesOfWorkbook(file, taken)
    else taken.all(linesOfPages(await markdownOf(file, type), hasSigns(type)))
  } catch (error) {
    if (error instanceof FileLocked) return { ok: false, why: 'password' }
    if (error instanceof TooManyTexts) return { ok: false, why: 'too_much' }
    return { ok: false, why: 'damaged' }
  }
  return { ok: true, lines: taken.lines, isWhole: taken.isWhole }
}

class Taken {
  readonly lines: string[] = []
  isWhole = true
  private letters = 0
  constructor(private readonly most: LinesOrder) {}

  /** A line without anything says nothing about the file, and would count as a difference. */
  add(line: string): void {
    const text = line.trimEnd()
    if (text === '' || !this.isWhole) return
    this.letters += text.length
    if (this.lines.length >= this.most.lines || this.letters > this.most.letters) this.isWhole = false
    else this.lines.push(text)
  }
  /** `before`: a sign in front of the first one that is no part of it. */
  all(lines: Iterable<string>, before?: RegExp): void {
    let isFirst = true
    for (const line of lines) {
      this.add(isFirst && before ? line.replace(before, '') : line)
      isFirst = false
      if (!this.isWhole) return
    }
  }
}

const lineOf = ({ cells }: SheetRow): string => {
  const last = Math.max(-1, ...cells.keys())
  return Array.from({ length: last + 1 }, (_, column) => (shownOf(cells.get(column)) ?? NOT_CALCULATED).replace(/(?<!\s)\s*\n\s*/g, ' ')).join(BESIDE)
}

function linesOfWorkbook(bytes: FileBytes, taken: Taken): void {
  const sheets = openWorkbook(bytes).sheets.filter(({ hidden }) => !hidden)
  for (const [index, { name }] of sheets.entries()) {
    if (sheets.length > 1) taken.add(`${name}:`)
    eachRowOfWorkbook(bytes, index + 1, (row) => taken.add(lineOf(row)))
  }
}

async function markdownOf(bytes: FileBytes, type: string): Promise<string> {
  const whole = new WholeText()
  for await (const part of (await openFile(bytes, type, { attachments: { typeOf: () => 'file', max: 0 }, isMine: true })).parts(1)) {
    if (part === null) throw new Error('a part cannot be read')
    whole.add(part)
  }
  return withoutUnseen(whole.markdown).text
}

/** A model reads that these words do not count any more. A person sees a line through them. */
const STRUCK = /~~(?=\S)([^\n]*?\S)~~ \(removed\)/g
const BETWEEN_ROWS = /^\|(?:\s*:?-{3,}:?\s*\|)+$/
function* linesOfPages(markdown: string, hasOwnSigns: boolean): Generator<string> {
  for (const line of (hasOwnSigns ? plainText(markdown).replace(STRUCK, '$1 (struck through)') : markdown).split('\n')) {
    if (BETWEEN_ROWS.test(line)) continue
    if (/^\|.*\|$/.test(line)) yield line.slice(1, -1).split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll('\\|', '|')).join(BESIDE)
    else yield hasOwnSigns ? line.replace(/^#{1,6} /, '').replace(/^(\s*)\*\s+/, '$1• ').replace(/^(\s*\d+\.)\s+/, '$1 ') : line
  }
}

async function linesOfPdf(file: FileBytes): Promise<string[]> {
  const { read } = await countPdf(file)
  return read.kind === 'text' ? read.blocks.flatMap(({ text }) => text.split('\n')) : []
}
