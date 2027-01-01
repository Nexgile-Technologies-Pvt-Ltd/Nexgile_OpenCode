/**
 * What code makes of an answer of the model: each quote is looked up in the document, and what has none there is thrown away and counted.
 *
 * Nothing in an answer is trusted. A field with another form than the schema asks for is as good as missing, and a word such as
 * "approved" has no field at all.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { textProblem } from '@nexgile/agent-spec/schema'
import { withoutStrange } from '@nexgile/agent-spec/signs'
import { speaksToModel } from '../orders.ts'
import { amountsIn } from './amounts.ts'
import type { ReadDocument } from './document.ts'
import type { DocumentPart } from './model.ts'
import { ASK_KINDS, COMPARISONS, GIVES_KINDS } from './model.ts'
import { signsOf, signsOfDocument, type QuoteBook } from './quotes.ts'
import { checkReading, namesRole, roleName, wordsOf, type Comparison, type Known, type Misread, type Reading, type SaidReading, type SaidValue, type Statement } from './reading.ts'
import type { OpenPoint } from '../entry/open.ts'
import { daysIn, unclearIn } from './words.ts'

/** A rule that was found, with its sentences in the documents. */
export interface FoundRule {
  title: string
  /** At least one. The first is the main one. */
  statements: Statement[]
  /** What can be computed, or null when a person has to decide. */
  reading: Reading | null
  /** What a model read, and why code does not use it. */
  misread: Misread | null
  /** The words of a sentence that leave open what holds. */
  unclear: string | null
  /** The role that decides, in the words of the document. */
  role: string | null
  from: string | null
  until: string | null
  /** A sentence that speaks to a model instead of a person. */
  orders: boolean
  points: OpenPoint[]
  model: string
}

export interface FoundThing { title: string; statement: Statement; fields: Known[]; model: string }
export interface FoundRole { title: string; statement: Statement; standIn: string | null }
export interface FoundDates { statement: Statement; from: string | null; until: string | null }

/** What was thrown away. */
export interface ThrownAway {
  /** Rules and things whose quote is not in the document. */
  notInDocument: number
  /** Quotes that are not there, beside others of the same rule that are. */
  quotes: number
  /** They have not the form that was asked for: no title, no quote. */
  unusable: number
  /** Readings that do not fit their sentence. The sentence stayed, and a person decides. */
  misread: number
  examples: string[]
}
export const nothingThrown = (): ThrownAway => ({ notInDocument: 0, quotes: 0, unusable: 0, misread: 0, examples: [] })

export interface CheckedAnswer {
  rules: FoundRule[]
  things: FoundThing[]
  roles: FoundRole[]
  dates: FoundDates[]
}

type Fields = Record<string, unknown>
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)
const listOf = (value: unknown): Fields[] => (Array.isArray(value) ? value.filter(isFields) : [])
const textOf = (value: unknown): string | null => (typeof value === 'string' && withoutStrange(value).trim()) || null
const oneOf = <Of extends string>(all: readonly Of[], value: unknown): Of | null => all.find((one) => one === value) ?? null

/** A title that a file may hold, or null. A number in it has to be in the sentences, "5,000" for "5k" too, because people read the title first. */
function titleOf(value: unknown, sentences: string, language: ReadDocument['language']): string | null {
  const words = textOf(value)?.replace(/\s+/g, ' ')
  if (!words || [...words].length > 200 || textProblem(words, 'one') !== null || speaksToModel(words, 'document')) return null
  const signs = signsOf(sentences)
  const values = new Set(amountsIn(sentences, language).map(({ value: one }) => one))
  return (words.match(/\d[\d.,]*/g) ?? []).every((number) => signs.includes(signsOf(number.replace(/(?<![.,])[.,]+$/, ''))) || amountsIn(number, language).some(({ value: one }) => values.has(one))) ? words : null
}

const firstWords = (sentence: string): string => { const words = sentence.replace(/^\||\|$/g, '').replace(/(?:(?<!\s)\s+)?\|\s*/g, ', ').trim(); return [...words].length <= 90 ? words.replace(/(?<![.;,])[.;,]+$/, '') : `${[...words].slice(0, 88).join('').replace(/\s+\S*$/, '')} …` }

function valueOf(value: unknown, kinds: readonly SaidValue['kind'][]): SaidValue | null {
  if (!isFields(value)) return null
  const kind = oneOf(kinds, value.kind)
  const name = textOf(value.name) ?? textOf(value.title)
  if (kind === null || name === null) return null
  const title = textOf(value.title)?.replace(/\s+/g, ' ') ?? name
  return { name, title: [...title].length > 120 || textProblem(title, 'one') !== null || speaksToModel(title, 'document') ? name : title, kind, unit: textOf(value.unit) }
}

/** A comparison, also as small models write it: `=`, or `"is": "yes"` for a question with yes or no. */
const OTHERWISE_WRITTEN: Readonly<Record<string, Comparison>> = { '=': 'is', '==': 'is', '!=': 'is_not', '>': 'more', '>=': 'at_least', '<': 'less', '<=': 'at_most' }
function comparisonOf(is: unknown, values: readonly string[]): Comparison | null {
  const word = typeof is === 'boolean' ? (is ? 'yes' : 'no') : typeof is === 'string' ? is.trim().toLowerCase() : ''
  if ((word === 'yes' || word === 'no') && values.length === 1 && values[0]!.toLowerCase() === word) return 'is'
  return oneOf(COMPARISONS, word) ?? OTHERWISE_WRITTEN[word] ?? null
}

function readingOf(said: Fields, places: ReadonlyMap<number, number>): SaidReading {
  const word = (value: unknown): string | null => (typeof value === 'boolean' ? (value ? 'yes' : 'no') : typeof value === 'number' ? String(value) : textOf(value))
  const rows = listOf(said.rows).map((row) => ({
    when: listOf(row.when).map((one) => {
      const values = (Array.isArray(one.values) ? one.values : [one.values]).flatMap((each) => word(each) ?? [])
      return { ask: textOf(one.ask) ?? '', is: comparisonOf(one.is, values), values }
    }),
    gives: word(row.gives),
    quote: places.get(Number(row.quote)) ?? 0,
  }))
  const whole = rows.every((row) => row.gives !== null && row.when.every(({ ask, is }) => ask !== '' && is !== null))
  return { asks: listOf(said.asks).flatMap((one) => { const value = valueOf(one, ASK_KINDS); return value ? [value as SaidReading['asks'][number]] : [] }), gives: valueOf(said.gives, GIVES_KINDS), rows: whole ? (rows as SaidReading['rows']) : [], otherwise: word(said.otherwise) }
}

/** Reads one answer. `book` is the document of the part. */
export function checkAnswer(answer: Fields, { document }: DocumentPart, book: QuoteBook, model: string, thrown: ThrownAway): CheckedAnswer {
  const example = (words: string) => { if (thrown.examples.length < 20) thrown.examples.push(`${document.name}: ${startOf(words.replace(/\s+/g, ' '), 200)}`) }
  /** The sentence of a quote, or null when it is not in the document. */
  const lookUp = (value: Fields): Statement | null => {
    const found = book.find(textOf(value.quote) ?? '', Number.isInteger(value.block) ? (value.block as number) : undefined)
    if (typeof found !== 'string') return { document, found }
    example(textOf(value.quote) ?? 'no quote')
    return null
  }
  const dayOf = (value: unknown, sentences: string): string | null => { const day = textOf(value); return day !== null && daysIn(sentences).has(day) ? day : null }

  const rules = listOf(answer.rules).flatMap((said): FoundRule[] => {
    const quotes = listOf(said.quotes)
    if (quotes.length === 0) { thrown.unusable++; example(`a rule without a quote: ${textOf(said.title) ?? 'no title'}`); return [] }
    const statements: Statement[] = []
    /** The place of a quote in the answer and the place of its sentence here: two quotes of one sentence are one. */
    const places = new Map<number, number>()
    quotes.forEach((quote, index) => {
      const statement = lookUp(quote)
      if (!statement) return
      const same = statements.findIndex(({ found }) => found.from === statement.found.from && found.to === statement.found.to)
      places.set(index, same === -1 ? statements.push(statement) - 1 : same)
    })
    if (statements.length === 0) { thrown.notInDocument++; return [] }
    thrown.quotes += quotes.length - places.size
    const sentences = statements.map(wordsOf)
    const all = sentences.join('\n')
    const unclear = sentences.map(unclearIn).find((words) => words !== null) ?? said.unclear
    const words = typeof unclear === 'string' ? unclear : (Array.isArray(unclear) ? unclear : []).find((one): one is string => typeof one === 'string' && one.trim().length > 2 && signsOf(all).includes(signsOf(one))) ?? null
    const orders = sentences.some((sentence) => speaksToModel(sentence, 'document'))
    const role = textOf(said.decides)
    const result = checkReading(readingOf(said, places), statements)
    const misread = result && 'misread' in result ? result.misread : null
    if (misread) { thrown.misread++; example(`${misread.text} (${sentences[0]!})`) }
    const usable = result && 'reading' in result && words === null && !orders
    return [{
      // An agent reads titles too, so the words of such a sentence stand in its source only
      title: orders ? `A sentence that speaks to a model (${statements[0]!.found.place})` : (titleOf(said.title, all, document.language) ?? firstWords(statements[0]!.found.sentence)),
      statements,
      reading: usable ? result.reading : null,
      misread,
      unclear: words,
      role: role !== null && [...role].length <= 120 && namesRole(signsOfDocument(document), role) ? roleName(role) : null,
      from: dayOf(said.from, all),
      until: dayOf(said.until, all),
      orders,
      points: usable ? result.points : [],
      model,
    }]
  })

  /** Things, roles and dates have one quote each. */
  const single = <Of>(value: unknown, make: (said: Fields, statement: Statement) => Of | null): Of[] => listOf(value).flatMap((said) => {
    const statement = lookUp(said)
    if (!statement) { thrown.notInDocument++; return [] }
    const made = make(said, statement)
    if (made === null) thrown.unusable++
    return made === null ? [] : [made]
  })
  const inside = (words: string | null, { document: of }: Statement): string | null => (words !== null && signsOf(words).length > 2 && [...words].length <= 120 && signsOfDocument(of).includes(signsOf(words)) ? words.replace(/\s+/g, ' ') : null)
  const dates = single(answer.dates, (said, statement): FoundDates | null => {
    const [from, until] = [dayOf(said.from, statement.found.exact), dayOf(said.until, statement.found.exact)]
    return from === null && until === null ? null : { statement, from, until }
  })
  /** "Valid from 1 June 2026" is no rule of its own: each rule of the document gets this day, and shows the sentence. */
  const isDay = ({ reading, misread, role, orders, statements }: FoundRule): boolean =>
    reading === null && misread === null && role === null && !orders && statements.every(({ found }) => dates.some(({ statement }) => statement.found.from === found.from && statement.found.to === found.to))
  return {
    rules: rules.filter((rule) => !isDay(rule)),
    things: single(answer.objects, (said, statement) => {
      const title = titleOf(said.title, statement.found.sentence, document.language)
      const names = new Set<string>()
      const fields = listOf(said.fields).flatMap((one) => { const value = valueOf(one, ASK_KINDS); return value && !names.has(value.name) ? (names.add(value.name), [value]) : [] })
      return title === null || fields.length === 0 || speaksToModel(statement.found.sentence, 'document') ? null : { title, statement, fields, model }
    }),
    roles: single(answer.roles, (said, statement) => {
      const title = inside(textOf(said.title), statement)
      if (title === null) return null
      const standIn = inside(textOf(said.stand_in), statement)
      return { title: roleName(title), statement, standIn: standIn !== null && signsOf(statement.found.sentence).includes(signsOf(standIn)) ? roleName(standIn) : null }
    }),
    dates,
  }
}
