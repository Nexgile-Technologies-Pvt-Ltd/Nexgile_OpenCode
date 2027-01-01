/** A text is cut into parts, each with the place where it stands, and the parts that fit a question best are chosen from several documents. */
import { startOf } from '../cut/index.ts'
import { Turns } from './turns.ts'
import type { Block, Converted, FileText, NotRead, Scans } from './blocks.ts'
import { cutText, fitted, shortened } from './fit.ts'
import { written, writtenLength } from './struck.ts'
import { COUNTED, MOST_HEAD, TableHead, type TablePart } from './table-parts.ts'
import { Finder, wordsOf } from './words.ts'

/** About 300 words: enough to be understood alone, and small enough that ten of them can be read. */
export const PART_CHARACTERS = 1_600

/** How a text is cut. What a table has at its head comes on top of the length. */
export interface Cutting {
  /** Letters of a part, at the most. */
  length: number
  /** So many letters of the end of a part stand once more at the beginning of the next one, from the beginning of a sentence or a word on. */
  shared: number
}
const USUAL: Cutting = { length: PART_CHARACTERS, shared: 0 }
const MOST_PLACE = 200
/** Whole sentences can be headings, such as the questions of a form. Of a longer one the place has the beginning, and all of it stands in the text. */
const MOST_HEADING = 120
/** With fewer letters nobody knows what a heading said, so the uppermost ones are left out. */
const LEAST_HEADING = 16
/** Parts of one document. A text of 2,000 pages has less than half of that, one of very many small chapters can have more. */
export const MOST_PARTS = 10_000

export interface Part {
  /** "Returns > Exceptions", "Page 4" or "Line 12", as the document allows. */
  place: string
  /** What the document quotes from elsewhere begins its lines with "> ", as in an email. */
  text: string
}

/** A file whose text is cut already: this is what leaves the process that reads it. */
export type ReadFile = { kind: 'text'; parts: Part[]; notes: string[]; scans?: Scans } | NotRead

export function cut(read: Converted, cutting: Cutting = USUAL): ReadFile {
  if (read.kind === 'unreadable') return read
  const parts = partsOf(read, MOST_PARTS + 1, cutting)
  const scans = read.scans && { scans: read.scans }
  if (parts.length <= MOST_PARTS) return { kind: 'text', parts, ...scans, notes: read.notes }
  return { kind: 'text', parts: parts.slice(0, MOST_PARTS), ...scans, notes: [...read.notes, `The document has very many chapters or pages. Only its first ${MOST_PARTS.toLocaleString('en-US')} parts were read.`] }
}

/** `most`: with more parts than this, the end of the text is not looked at. */
export function partsOf({ blocks, head, tables = [] }: Pick<FileText, 'blocks' | 'head' | 'tables'>, most = Infinity, { length, shared }: Cutting = USUAL): Part[] {
  const parts: Part[] = []
  /** The headings above the block. `isSaid`: a part has it in its place. */
  const headings: Array<{ level: number; text: string; isSaid: boolean }> = []
  let chapter = ''
  const room = length - shared
  let text = ''
  let place = ''
  /** The open part has nothing but headings without a text below them. */
  let isNames = false
  /** The end of the part before, which this one begins with. */
  let before = ''
  /** Letters that the open part may have. */
  let limit = room
  const flush = () => {
    if (text !== '') parts.push({ place, text: [...(head === undefined ? [] : [head]), ...(before === '' ? [] : [before]), text].join('\n') })
    ;[text, before, isNames, limit] = ['', shared === 0 ? '' : endOf(text, shared), false, room]
  }
  const heads: TableHead[] = []
  const headOf = (table: number): TableHead => (heads[table] ??= new TableHead(tables[table] ?? '', Math.min(length, MOST_HEAD)))
  /** Rows, or pieces of one, that have names of their own above them. */
  const addRows = (here: string, { head: names, text: rows }: TablePart) => {
    place = here
    text = names === '' ? rows : `${names}\n${rows}`
    flush()
    before = ''
  }
  /** Leaves the chapters from this level on. One that nothing was said in stands in no place, so its heading is a text of the chapter above it. */
  const leave = (level: number) => {
    while (headings.length > 0 && headings.at(-1)!.level >= level) {
      const { text: name, isSaid } = headings.pop()!
      if (isSaid || name === '') continue
      const here = placeOfHeadings(headings)
      if (!isNames || here !== place || text.length + name.length >= room) flush()
      ;[place, before, isNames] = [here, '', true]
      text += text === '' ? startOf(name, room) : `\n${name}`
      for (const heading of headings) heading.isSaid = true
    }
  }
  for (let at = 0; at < blocks.length; at++) {
    const block = blocks[at]!
    if (parts.length >= most) return parts
    if (block.level !== undefined) {
      if (!isNames) flush()
      before = ''
      leave(block.level)
      const name = written(block.text).replaceAll('\n', ' ')
      headings.push({ level: block.level, text: startOf(name, MOST_PLACE), isSaid: false })
      chapter = placeOfHeadings(headings)
      if (name.length <= MOST_HEADING) continue
    }
    const isInChapter = headings.length > 0
    if (isNames) flush()
    if (isInChapter) for (const heading of headings) heading.isSaid = true
    const placeOf = ({ page, line }: Block): string => (page !== undefined ? `Page ${page}` : isInChapter ? chapter : line === undefined ? '' : `Line ${line}`)
    const here = placeOf(block)
    if (isRow(block) && headOf(block.table).isWide) {
      const rows = [block]
      for (let next = blocks[at + 1]; next && isRow(next) && next.table === block.table && next.page === block.page; next = blocks[at + 1]) {
        rows.push(next)
        at++
      }
      flush()
      for (const { row, part } of headOf(block.table).across(rows.map(({ text: words }) => words), room)) {
        if (part) addRows(placeOf(rows[row]!), part)
        else for (const piece of cutText(rows[row]!.text, room)) addRows(placeOf(rows[row]!), { head: '', text: piece })
        if (parts.length >= most) return parts
      }
      continue
    }
    const pieces = isRow(block) && writtenLength(block.text) > room ? headOf(block.table).row(block.text, room) : null
    if (pieces) {
      flush()
      for (const piece of pieces) addRows(here, piece)
      continue
    }
    // two pages or two chapters never share a part; lines of one text do, and the first one names it
    const isApart = block.page !== undefined || isInChapter ? here !== place : false
    if (isApart || text.length + writtenLength(block.text) > limit) flush()
    // what two chapters or two pages say has nothing to do with each other, and the rows of a table do not stand behind a sentence
    if (isApart || block.table !== undefined || block.isQuoted) before = ''
    for (const words of cutText(block.text, room)) {
      const piece = block.isQuoted ? words.replace(/^(?!> )/gm, '> ') : words
      if (text !== '' && text.length + piece.length > limit) flush()
      if (block.table !== undefined || block.isQuoted) before = ''
      if (text === '') {
        place = here
        // a part that begins inside of a table says first what the columns are
        const columns = block.table === undefined || block.isHead ? '' : headOf(block.table).all
        if (columns !== '') text = block.isQuoted ? columns.replace(/^/gm, '> ') : columns
        limit = room + Math.max(0, columns.length - COUNTED)
      }
      text += text === '' ? piece : `\n${piece}`
    }
  }
  if (!isNames) flush()
  leave(0)
  flush()
  return parts
}

/** A row whose columns have names. */
const isRow = (block: Block): block is Block & { table: number } => block.table !== undefined && block.isHead !== true && block.isQuoted !== true && block.level === undefined

/** Where a text below these headings stands. The lowest heading says most, so the ones above it are shortened first. */
export function placeOfHeadings(headings: ReadonlyArray<{ text: string }>): string {
  const names = headings.map(({ text }) => shortened(text, MOST_HEADING))
  if (lengthOf(names) <= MOST_PLACE) return names.join(BELOW).toWellFormed()
  const last = names.pop()!
  const roomOf = (count: number): number => MOST_PLACE - last.length - count * BELOW.length
  while (roomOf(names.length) < names.reduce((sum, name) => sum + Math.min(name.length, LEAST_HEADING), 0)) names.shift()
  return [...fitted(names, roomOf(names.length)), last].join(BELOW).toWellFormed()
}
const BELOW = ' > '
const lengthOf = (names: readonly string[]): number => names.reduce((sum, name) => sum + name.length, (names.length - 1) * BELOW.length)

/** The last letters of a part, from the beginning of a sentence on, or else of a word. */
function endOf(text: string, letters: number): string {
  if (text.length <= letters) return text
  const end = text.slice(-letters)
  // what stands before the first letter says whether it is the beginning of a word
  const start = /[.!?。！？؟]\s+(?=\S)|\n(?=\S)/.exec(end) ?? (/\s/.test(text[text.length - letters - 1]!) ? null : /\s+(?=\S)/.exec(end))
  return (start ? end.slice(start.index + start[0].length) : end).replace(/^[\uDC00-\uDFFF]/, '')
}

/** With whatever else stands beside the text of a part, such as its number. */
export type Chosen<T, P extends Part = Part> = P & { of: T }

/** What a heading or a title counts, beside a word in the text. */
const IN_PLACE = 0.6
const IN_TITLE = 0.3

export interface Choice<T, P extends Part = Part> {
  chosen: Chosen<T, P>[]
  /** Whether others fit the question, too. */
  more: boolean
}

interface Scored<P extends Part = Part> {
  part: P
  /** The place of its document in the order of the search, and its own in the document. */
  rank: number
  at: number
  /** Its words. */
  length: number
  /** How often each word of the question was found, by its number. What was not found is not here. */
  found: Array<[word: number, much: number]>
  score: number
}

const isBefore = (a: Scored, b: Scored): boolean => (b.score - a.score || a.rank - b.rank || a.at - b.at) < 0

/** The best ones, the best first. A search can find a hundred thousand parts, and an answer has room for some of them. */
class Best<P extends Part> {
  readonly all: Scored<P>[] = []
  private readonly most: number
  constructor(most: number) {
    this.most = most
  }

  add(one: Scored<P>): void {
    if (this.all.length === this.most && !isBefore(one, this.all.at(-1)!)) return
    this.all.splice(this.all.findLastIndex((other) => !isBefore(one, other)) + 1, 0, one)
    if (this.all.length > this.most) this.all.pop()
  }
}

/** What is known of all texts, when only some of their parts are there to choose from: an index has found them. */
export interface Among {
  /** How many parts there are, and how many words in all of them together. */
  parts: number
  words: number
  /** In how many of them each word of the question is, by its place among its different words. A lower number than what is counted here is not taken. */
  having?: readonly number[]
}

/**
 * The parts that fit the question best, the best first. A word counts more when few parts have it. `documents` stand in the order of the
 * search: of a document in which no word of the question is found, its beginning comes, because the search knows more words than this does.
 *
 * `isFromEach`: each document gives its best part before one gives a second one. The documents can be large and the question long, so
 * whatever else the program does goes on meanwhile.
 *
 * `among`: these are only the parts in which an index found a word of the question. They get the order that they would have among all of them, and
 * one without a word of the question is not there.
 *
 * `weighs`: how much each document counts, from 0 to 1, such as by its age (`weightAt`).
 */
export async function chooseParts<T extends { title: string }, P extends Part = Part>(question: string, documents: ReadonlyArray<{ of: T; parts: readonly P[] }>, most: number, { isFromEach = false, among, weighs, signal }: { isFromEach?: boolean; among?: Among; weighs?: (of: T) => number; signal?: AbortSignal } = {}): Promise<Choice<T, P>> {
  const turns = new Turns(signal)
  const finder = new Finder(wordsOf(question))
  const having = new Float64Array(finder.size)
  const all: Scored<P>[] = []
  let words = 0
  for (const [rank, { of, parts }] of documents.entries()) {
    const title = finder.countIn(wordsOf(of.title))
    let [place, inPlace] = ['', finder.countIn([])]
    for (const [at, part] of parts.entries()) {
      if (turns.isOver) await turns.rest()
      if (part.place !== place) [place, inPlace] = [part.place, finder.countIn(wordsOf(part.place))]
      const own = wordsOf(part.text)
      const text = finder.countIn(own)
      const found = [...new Set([...text.keys(), ...inPlace.keys(), ...title.keys()])].sort((a, b) => a - b)
        .map((word): [number, number] => [word, (text.get(word) ?? 0) + IN_PLACE * Math.min(1, inPlace.get(word) ?? 0) + IN_TITLE * Math.min(1, title.get(word) ?? 0)])
      for (const [word] of found) having[word]!++
      words += own.length
      all.push({ part, rank, at, length: own.length, found, score: 0 })
    }
  }

  const total = Math.max(all.length, among?.parts ?? 0)
  const usual = (among?.words ?? words) / Math.max(1, total)
  const weights = Array.from(having, (count, word) => Math.max(count, Math.min(total, among?.having?.[word] ?? 0))).map((count) => Math.log(1 + (total - count + 0.5) / (count + 0.5)))
  const best = new Best<P>(most)
  /** The best one of each document. */
  const firsts = new Map<number, Scored<P>>()
  let fitting = 0
  const take = (one: Scored<P>): void => {
    fitting++
    best.add(one)
    const first = firsts.get(one.rank)
    if (!first || isBefore(one, first)) firsts.set(one.rank, one)
  }
  const counts = documents.map(({ of }) => weighs?.(of) ?? 1)
  for (const one of all) {
    if (turns.isOver) await turns.rest()
    // a word that comes ten times does not count ten times, and a long part has more words by itself
    one.score = one.found.reduce((sum, [word, count]) => sum + weights[word]! * ((count * 2.2) / (count + 1.2 * (0.25 + (0.75 * one.length) / Math.max(1, usual)))), 0) * counts[one.rank]!
    if (one.score > 0) take(one)
  }
  if (!among) for (const [rank, { parts }] of documents.entries()) if (!firsts.has(rank) && parts.length > 0) take({ part: parts[0]!, rank, at: 0, length: 0, found: [], score: 0 })

  const wanted = isFromEach ? [...new Set([...[...firsts.values()].sort((a, b) => (isBefore(a, b) ? -1 : 1)), ...best.all])].slice(0, most).sort((a, b) => (isBefore(a, b) ? -1 : 1)) : best.all
  return { chosen: wanted.map(({ part, rank }) => ({ of: documents[rank]!.of, ...part })), more: fitting > most }
}
