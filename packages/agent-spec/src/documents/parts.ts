/** A text is cut into parts, each with the place where it stands, and the parts that fit a question best are chosen from several documents. */
import { Turns } from './turns.ts'
import type { Converted, FileText, NotRead } from './blocks.ts'
import { eachStruck, written, writtenLength } from './struck.ts'
import { Finder, wordsOf } from './words.ts'

/** About 300 words: enough to be understood alone, and small enough that ten of them can be read. */
const PART_CHARACTERS = 1_600
const MOST_PLACE = 200
/** Parts of one document. A text of 2,000 pages has less than half of that, one of very many small chapters can have more. */
export const MOST_PARTS = 10_000

export interface Part {
  /** "Returns > Exceptions", "Page 4" or "Line 12", as the document allows. */
  place: string
  /** What the document quotes from elsewhere begins its lines with "> ", as in an email. */
  text: string
}

/** A file whose text is cut already: this is what leaves the process that reads it. */
export type ReadFile = { kind: 'text'; parts: Part[]; notes: string[] } | NotRead

export function cut(read: Converted): ReadFile {
  if (read.kind === 'unreadable') return read
  const parts = partsOf(read, MOST_PARTS + 1)
  if (parts.length <= MOST_PARTS) return { kind: 'text', parts, notes: read.notes }
  return { kind: 'text', parts: parts.slice(0, MOST_PARTS), notes: [...read.notes, `The document has very many chapters or pages. Only its first ${MOST_PARTS.toLocaleString('en-US')} parts were read.`] }
}

/** `most`: with more parts than this, the end of the text is not looked at. */
export function partsOf({ blocks, head, tables = [] }: Pick<FileText, 'blocks' | 'head' | 'tables'>, most = Infinity): Part[] {
  const parts: Part[] = []
  const headings: Array<{ level: number; text: string }> = []
  let text = ''
  let place = ''
  const flush = () => {
    if (text !== '') parts.push({ place, text: head === undefined ? text : `${head}\n${text}` })
    text = ''
  }
  for (const block of blocks) {
    if (parts.length >= most) return parts
    if (block.level !== undefined) {
      flush()
      while (headings.length > 0 && headings.at(-1)!.level >= block.level) headings.pop()
      headings.push({ level: block.level, text: written(block.text).slice(0, MOST_PLACE).replaceAll('\n', ' ') })
      continue
    }
    const here = placeOf(headings, block.page, block.line)
    // two pages or two chapters never share a part; lines of one text do, and the first one names it
    const isApart = block.page !== undefined || headings.length > 0 ? here !== place : false
    if (isApart || text.length + writtenLength(block.text) > PART_CHARACTERS) flush()
    for (const words of piecesOf(block.text)) {
      const piece = block.isQuoted ? words.replace(/^(?!> )/gm, '> ') : words
      if (text !== '' && text.length + piece.length > PART_CHARACTERS) flush()
      if (text === '') {
        place = here
        // a part that begins inside of a table says first what the columns are
        const columns = block.table === undefined || block.isHead ? '' : written(tables[block.table] ?? '')
        if (columns !== '') text = block.isQuoted ? columns.replace(/^/gm, '> ') : columns
      }
      text += text === '' ? piece : `\n${piece}`
    }
  }
  flush()
  // headings without a word below them are all that there is
  if (parts.length === 0 && headings.length > 0) return [{ place: '', text: blocks.map((block) => written(block.text)).join('\n').slice(0, PART_CHARACTERS) }]
  return parts
}

function placeOf(headings: ReadonlyArray<{ text: string }>, page: number | undefined, line: number | undefined): string {
  if (page !== undefined) return `Page ${page}`
  if (headings.length > 0) return headings.map(({ text }) => text).join(' > ').slice(0, MOST_PLACE).toWellFormed()
  return line === undefined ? '' : `Line ${line}`
}

/** What a block says. One that is longer than a part is cut at the ends of lines and sentences, or anywhere when there are none. */
function piecesOf(text: string): string[] {
  if (writtenLength(text) <= PART_CHARACTERS) return [written(text)]
  const pieces: string[] = []
  let rest = text
  while (rest.length > PART_CHARACTERS || writtenLength(rest) > PART_CHARACTERS) {
    const marks = writtenLength(rest.slice(0, PART_CHARACTERS)) - PART_CHARACTERS
    const most = Math.max(PART_CHARACTERS / 2, PART_CHARACTERS - Math.max(0, marks))
    const first = rest.slice(0, most)
    const ends = [...first.matchAll(/(?:\n|[.!?](?=\uE001?\s)|[。！？؟])\uE001?/g)].map(({ 0: { length }, index }) => index + length)
    const space = first.lastIndexOf(' ')
    let end = ends.findLast((at) => at > most / 3) ?? (space > most / 3 ? space : most)
    // the two halves of one sign stay together
    if (/[\uD800-\uDBFF]/.test(rest[end - 1]!)) end--
    pieces.push(rest.slice(0, end).trim())
    rest = rest.slice(end).trim()
  }
  return eachStruck(rest === '' ? pieces : [...pieces, rest]).map(written)
}

export interface Chosen<T> extends Part {
  of: T
}

/** What a heading or a title counts, beside a word in the text. */
const IN_PLACE = 0.6
const IN_TITLE = 0.3

export interface Choice<T> {
  chosen: Chosen<T>[]
  /** Whether others fit the question, too. */
  more: boolean
}

interface Scored {
  part: Part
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
class Best {
  readonly all: Scored[] = []
  private readonly most: number
  constructor(most: number) {
    this.most = most
  }

  add(one: Scored): void {
    if (this.all.length === this.most && !isBefore(one, this.all.at(-1)!)) return
    this.all.splice(this.all.findLastIndex((other) => !isBefore(one, other)) + 1, 0, one)
    if (this.all.length > this.most) this.all.pop()
  }
}

/**
 * The parts that fit the question best, the best first. A word counts more when few parts have it. `documents` stand in the order of the
 * search: of a document in which no word of the question is found, its beginning comes, because the search knows more words than this does.
 *
 * `isFromEach`: each document gives its best part before one gives a second one. The documents can be large and the question long, so
 * whatever else the program does goes on meanwhile.
 */
export async function chooseParts<T extends { title: string }>(question: string, documents: ReadonlyArray<{ of: T; parts: readonly Part[] }>, most: number, { isFromEach = false, signal }: { isFromEach?: boolean; signal?: AbortSignal } = {}): Promise<Choice<T>> {
  const turns = new Turns(signal)
  const finder = new Finder(wordsOf(question))
  const having = new Float64Array(finder.size)
  const all: Scored[] = []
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

  const usual = words / Math.max(1, all.length)
  const weights = Array.from(having, (count) => Math.log(1 + (all.length - count + 0.5) / (count + 0.5)))
  const best = new Best(most)
  /** The best one of each document. */
  const firsts = new Map<number, Scored>()
  let fitting = 0
  const take = (one: Scored): void => {
    fitting++
    best.add(one)
    const first = firsts.get(one.rank)
    if (!first || isBefore(one, first)) firsts.set(one.rank, one)
  }
  for (const one of all) {
    if (turns.isOver) await turns.rest()
    // a word that comes ten times does not count ten times, and a long part has more words by itself
    one.score = one.found.reduce((sum, [word, count]) => sum + weights[word]! * ((count * 2.2) / (count + 1.2 * (0.25 + (0.75 * one.length) / Math.max(1, usual)))), 0)
    if (one.score > 0) take(one)
  }
  for (const [rank, { parts }] of documents.entries()) if (!firsts.has(rank) && parts.length > 0) take({ part: parts[0]!, rank, at: 0, length: 0, found: [], score: 0 })

  const wanted = isFromEach ? [...new Set([...[...firsts.values()].sort((a, b) => (isBefore(a, b) ? -1 : 1)), ...best.all])].slice(0, most).sort((a, b) => (isBefore(a, b) ? -1 : 1)) : best.all
  return { chosen: wanted.map(({ part, rank }) => ({ of: documents[rank]!.of, ...part })), more: fitting > most }
}
