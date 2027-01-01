/**
 * What code makes of an answer about a paper: each quote is looked up in the paper, word by word, and what does not stand there is thrown away and counted.
 *
 * Nothing in an answer is trusted. A name has to be made of words of the paper, another word for it has to stand beside the sentence, and a sentence that speaks to a program instead of a person
 * is no meaning. A quote has to stand in one paragraph or in one cell of a table: two lines that only make a sentence when somebody joins them are none.
 */
import { textProblem } from '@nexgile/agent-spec/schema'
import { withoutStrange } from '@nexgile/agent-spec/signs'
import type { ReadDocument } from '../from-documents/document.ts'
import type { DocumentPart } from '../from-documents/model.ts'
import { inOneLine, type QuoteBook, signsOf } from '../from-documents/quotes.ts'
import { daysIn } from '../from-documents/words.ts'
import { speaksToModel } from '../orders.ts'
import { ABOUT, type About } from './question.ts'
import { isMadeOf, nameKey, standsIn } from './stems.ts'

/** A sentence of a paper, in its words. */
export interface PaperSentence {
  text: string
  /** Where it stands in the text of the paper. */
  from: number
  to: number
  /** For a person: "page 12", or the headings above it. */
  place: string
}
/** What a paper settles, with the sentences that say so. */
export interface Meaning {
  /** As the paper calls it. */
  word: string
  about: About
  /** At least one. The first settles it, the others narrow it. */
  sentences: PaperSentence[]
  also: string[]
  tables: string[]
}
/** What was thrown away. */
export interface NotTaken {
  /** Meanings whose sentence does not stand in the paper. */
  notThere: number
  /** Words of two places that only make a sentence when somebody joins them. */
  joined: number
  /** Sentences that tell a program what to do. */
  orders: number
  /** Names, other words and tables that the paper does not have. */
  names: number
  /** Without the form that was asked for. */
  unusable: number
}
export const nothingNotTaken = (): NotTaken => ({ notThere: 0, joined: 0, orders: 0, names: 0, unusable: 0 })

export interface PaperReading {
  meanings: Meaning[]
  /** From when on the paper holds, as it says itself. */
  holdsFrom: string | null
  /** The sentence that says who is in charge. */
  inCharge: PaperSentence | null
  notTaken: NotTaken
}

type Fields = Record<string, unknown>
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)
const listOf = (value: unknown): Fields[] => (Array.isArray(value) ? value.filter(isFields) : [])
const wordsOf = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap((one) => wordOf(one) ?? []) : [])
const LONGEST_NAME = 120
function wordOf(value: unknown): string | null {
  const words = typeof value === 'string' ? withoutStrange(value).replace(/\s+/g, ' ').trim() : ''
  return words === '' || [...words].length > LONGEST_NAME || textProblem(words, 'one') !== null || speaksToModel(words, 'document') ? null : words
}
/** Sentences of one meaning, and other words and tables of it. */
const MOST_SENTENCES = 6
const MOST_WORDS = 12
const LONGEST_SENTENCE = 2_000
const LONGEST_CELL = 900

/** The cell of a row in which these words stand. A whole row that was copied is its longest cell. */
function cellOf(row: string, exact: string): string | null {
  const cells = row.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map(inOneLine).filter((cell) => cell !== '')
  const wanted = signsOf(exact)
  const own = cells.find((cell) => signsOf(cell).includes(wanted)) ?? cells.filter((cell) => wanted.includes(signsOf(cell))).sort((a, b) => b.length - a.length)[0]
  return own === undefined ? null : [...own].length <= LONGEST_CELL ? own : inOneLine(exact)
}

/** Looks up what a model says that it has read. */
export function sentenceAt(book: QuoteBook, quote: unknown, block: unknown): PaperSentence | 'notThere' | 'joined' | 'orders' | 'unusable' {
  if (typeof quote !== 'string') return 'unusable'
  const found = book.find(quote, Number.isInteger(block) ? (block as number) : undefined)
  if (typeof found === 'string') return 'notThere'
  const { block: own, from, to, place } = found
  if (own.kind === 'heading') return 'unusable'
  if (to > own.to) return 'joined'
  const text = own.kind === 'row' ? cellOf(book.document.text.slice(own.from, own.to), found.exact) : found.before ? `${found.before} ${found.sentence}` : found.sentence
  if (text === null) return 'joined'
  if (speaksToModel(text, 'document')) return 'orders'
  if (textProblem(text, 'one') !== null || [...text].length > LONGEST_SENTENCE) return 'unusable'
  return { text, from, to, place }
}

/** The paragraph and the headings in which a sentence stands: where the names of a meaning come from. */
function around({ document }: QuoteBook, { from, to }: PaperSentence): string {
  const blocks = document.blocks.filter((block) => block.from < to && block.to > from)
  return [...blocks.flatMap(({ headings }) => headings), ...blocks.map(({ text }) => text)].join(' ')
}
const first = (word: string) => word.charAt(0).toLocaleUpperCase('en') + word.slice(1)

/** One answer. `part`: the piece that the model got. */
export function checkMeanings(json: Fields, { blocks }: Pick<DocumentPart, 'blocks'>, book: QuoteBook): PaperReading {
  const notTaken = nothingNotTaken()
  const shown = new Set(blocks.map(({ id }) => id))
  const look = (one: Fields): PaperSentence | null => {
    const found = sentenceAt(book, one.quote, shown.has(one.block as number) ? one.block : undefined)
    if (typeof found !== 'string') return found
    notTaken[found]++
    return null
  }
  const meanings = listOf(json.meanings).flatMap((said): Meaning[] => {
    const quotes = listOf(said.quotes)
    // the sentence that settles it is the meaning. Without it the others say nothing
    const settles = quotes[0] ? look(quotes[0]) : null
    if (!quotes[0]) notTaken.unusable++
    if (!settles) return []
    const sentences = [settles]
    for (const other of quotes.slice(1, MOST_SENTENCES).flatMap((one) => look(one) ?? [])) if (!sentences.some(({ from, to }) => other.from < to && from < other.to)) sentences.push(other)
    const near = sentences.map((one) => around(book, one)).join(' ')
    const isNamed = (word: string): boolean => { const stands = standsIn(near, word); if (!stands) notTaken.names++; return stands }
    const said_ = wordOf(said.word)
    const own = said_ !== null && isMadeOf(said_, near) ? said_ : null
    if (own === null) notTaken.names++
    const word = own ?? headingOf(book.document, settles) ?? null
    if (word === null) return []
    const names = new Set([nameKey(word)])
    const also = wordsOf(said.also).slice(0, MOST_WORDS).filter((one) => isNamed(one) && !names.has(nameKey(one)) && names.add(nameKey(one)))
    return [{ word: first(word), about: ABOUT.find((one) => one === said.about) ?? 'word', sentences, also, tables: [...new Set(wordsOf(said.tables).slice(0, MOST_WORDS).filter(isNamed))] }]
  })
  const [dated] = listOf(json.dates).flatMap((one) => { const sentence = look(one); return sentence && typeof one.from === 'string' && daysIn(around(book, sentence)).has(one.from) ? [one.from] : [] })
  const [inCharge] = listOf(json.in_charge).flatMap((one) => { const sentence = look(one); const who = wordOf(one.who); return sentence && who !== null && standsIn(sentence.text, who) ? [sentence] : [] })
  return { meanings, holdsFrom: dated ?? null, inCharge: inCharge ?? null, notTaken }
}

/** What stands above a sentence, for a meaning whose name nobody could use. */
function headingOf(document: ReadDocument, { from, to }: PaperSentence): string | null {
  const heading = document.blocks.find((block) => block.from < to && block.to > from)?.headings.at(-1)
  return heading ? wordOf(heading.replace(/^[\d.)\s]+/, '')) : null
}

/** All answers about one paper, in the order of its text. What two pieces show both is there once. */
export function joinReadings(readings: readonly PaperReading[]): PaperReading {
  const all = new Map<string, Meaning>()
  const notTaken = nothingNotTaken()
  for (const { meanings, notTaken: own } of readings) {
    for (const name of Object.keys(own) as (keyof NotTaken)[]) notTaken[name] += own[name]
    for (const meaning of meanings) {
      const key = `${meaning.sentences[0]!.from} ${nameKey(meaning.word)}`
      const before = all.get(key)
      if (!before) { all.set(key, meaning); continue }
      for (const sentence of meaning.sentences) if (!before.sentences.some(({ from, to }) => sentence.from < to && from < sentence.to)) before.sentences.push(sentence)
      before.also.push(...meaning.also.filter((one) => !before.also.some((other) => nameKey(other) === nameKey(one))))
      before.tables.push(...meaning.tables.filter((one) => !before.tables.includes(one)))
    }
  }
  return {
    meanings: [...all.values()].sort((a, b) => a.sentences[0]!.from - b.sentences[0]!.from), notTaken,
    holdsFrom: readings.find(({ holdsFrom }) => holdsFrom !== null)?.holdsFrom ?? null, inCharge: readings.find(({ inCharge }) => inCharge !== null)?.inCharge ?? null,
  }
}

const HOLDS = /(?:valid|effective|holds?|in force|applies|as of|version of|last changed|updated|gültig|gilt|ab dem|stand(?: vom)?|fassung vom|geändert am|ważn\p{L}*|obowiązuje)(?:\s+(?:from|since|as|of|on|ab|seit|vom|am|od|dnia|the))*[\s:,(]*([^\n|·;]{6,40})/giu
/** From when on a paper holds, when it says so in its first lines. A program reads it, so it costs nothing and nobody makes it up. */
export function holdsFromOf({ blocks }: ReadDocument): string | null {
  for (const { text } of blocks.slice(0, 8)) for (const [, after] of text.matchAll(HOLDS)) { const [day] = daysIn(after!); if (day !== undefined && after!.search(/\d/) < 12) return day }
  return null
}
