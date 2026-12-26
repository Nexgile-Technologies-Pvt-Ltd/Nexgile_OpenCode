/** A text is cut into parts, each with the place where it stands, and the parts that fit a question best are chosen from several documents. */
import type { FileText } from './blocks.ts'
import { eachStruck, written, writtenLength } from './struck.ts'
import { likeness, wordsOf } from './words.ts'

/** About 300 words: enough to be understood alone, and small enough that ten of them can be read. */
const PART_CHARACTERS = 1_600
const MOST_PLACE = 200

export interface Part {
  /** "Returns > Exceptions", "Page 4" or "Line 12", as the document allows. */
  place: string
  /** What the document quotes from elsewhere begins its lines with "> ", as in an email. */
  text: string
}

export function partsOf({ blocks, head, tables = [] }: Pick<FileText, 'blocks' | 'head' | 'tables'>): Part[] {
  const parts: Part[] = []
  const headings: Array<{ level: number; text: string }> = []
  let text = ''
  let place = ''
  const flush = () => {
    if (text !== '') parts.push({ place, text: head === undefined ? text : `${head}\n${text}` })
    text = ''
  }
  for (const block of blocks) {
    if (block.level !== undefined) {
      flush()
      while (headings.length > 0 && headings.at(-1)!.level >= block.level) headings.pop()
      headings.push({ level: block.level, text: written(block.text).replaceAll('\n', ' ') })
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
  while (writtenLength(rest) > PART_CHARACTERS) {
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

/**
 * The parts that fit the question best, the best first. A word counts more when few parts have it. `documents` stand in the order of the
 * search: of a document in which no word of the question is found, its beginning comes, because the search knows more words than this does.
 */
export function chooseParts<T extends { title: string }>(question: string, documents: ReadonlyArray<{ of: T; parts: readonly Part[] }>, most: number): { chosen: Chosen<T>[]; more: boolean } {
  const asked = [...new Set(wordsOf(question))]
  const all = documents.flatMap(({ of, parts }, rank) => parts.map((part, at) => {
    const [text, place, title] = [part.text, part.place, of.title].map(wordsOf) as [string[], string[], string[]]
    return { of, part, rank, at, length: text.length, found: asked.map((word) => countIn(word, text) + IN_PLACE * Math.min(1, countIn(word, place)) + IN_TITLE * Math.min(1, countIn(word, title))) }
  }))
  const usual = all.reduce((sum, { length }) => sum + length, 0) / Math.max(1, all.length)
  const weights = asked.map((_, i) => {
    const having = all.filter(({ found }) => found[i]! > 0).length
    return Math.log(1 + (all.length - having + 0.5) / (having + 0.5))
  })
  const scored = all.map((one) => ({
    ...one,
    // a word that comes ten times does not count ten times, and a long part has more words by itself
    score: one.found.reduce((sum, count, i) => sum + weights[i]! * ((count * 2.2) / (count + 1.2 * (0.25 + (0.75 * one.length) / Math.max(1, usual)))), 0),
  }))
  const hasWords = new Set(scored.filter(({ score }) => score > 0).map(({ rank }) => rank))
  const fitting = scored.filter(({ score, rank, at }) => score > 0 || (at === 0 && !hasWords.has(rank)))
  fitting.sort((a, b) => b.score - a.score || a.rank - b.rank || a.at - b.at)
  return { chosen: fitting.slice(0, most).map(({ of, part }) => ({ of, ...part })), more: fitting.length > most }
}

/** How often the word, or another form of it, is among these. */
const countIn = (word: string, words: readonly string[]): number => words.reduce((sum, one) => sum + likeness(word, one), 0)
