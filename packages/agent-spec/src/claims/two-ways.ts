/**
 * "03/04/2027" is 3 April in London and 4 March in Chicago, and "1.234 kg" is more than a ton in Berlin and a little more than a kilogram in Dublin.
 * Whoever takes such a value out of a text has chosen one of two. This finds out which values were chosen like that, and whether anything says
 * which one is meant: another place that writes it in full, the day of the week beside it, the other days and numbers of the same text, or what the
 * company knows of those who write to it.
 */
import { type Fact, factsIn } from './facts.ts'
import { isWeekday, weekdayAt } from './said-in-words.ts'
import { languageOf } from '../judges/language.ts'

/** A value that somebody took over: a day as `2027-04-03`, a number as `1234` or `1.234`. */
export interface TakenValue {
  path: string
  kind: 'day' | 'number'
  value: string
  /** It only takes whole numbers. */
  isWhole?: boolean
  /** Of an amount of money. */
  currency?: string
}

export type DayOrder = 'day_first' | 'month_first'
/** The sign before the parts of a whole: "1.234,50" has a comma. */
export type PartSign = 'comma' | 'point'
/** How those write who write to an area, when somebody has said it. */
export interface WrittenHere {
  days?: DayOrder
  numbers?: PartSign
}

export interface ReadTwoWays {
  path: string
  kind: TakenValue['kind'] | 'moment'
  /** As it stands in the text. */
  written: string
  took: string
  /** Of a moment the same as `took` when the text says "my time", and nobody knows where that is. */
  other: string
  /**
   * What says that the other one is meant. `text`: the text itself, with `by`, such as "28/03/2027" or "Monday 03/04/2027". `area`: what the company
   * has said about how people write here. `language`: the day comes first in the language of the text, `by`, such as "fr". `nothing`: nothing says anything.
   */
  tells: 'text' | 'area' | 'language' | 'nothing'
  by?: string
  /** `written` is a word such as "tomorrow", and the text is from this day. Then `other` is counted from there, and `took` from a later day. */
  writtenOn?: string
  /** Of a moment: by which clock `took` and `other` are written, such as `Europe/Berlin`. */
  timeZone?: string
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/u
const NUMBER = /^(\d{1,6})(?:\.(\d{1,3}))?$/u
const SEVERAL_DIGITS = /(?![0-9])\p{Nd}/u
/** Of these, 1,234 is a number that somebody weighs or measures. Of pieces or people there is no 1.234. */
export const MEASURES: ReadonlySet<string> = new Set(['kg', 'g', 't', 'mg', 'km', 'm', 'cm', 'mm', 'm²', 'l', 'ml', 'cl', 'kWh', 'W', 'V', '°C', 'inch', 'foot', 'mile', 'MB', 'GB', 'TB', '%', 'hour', 'day', 'week', 'month', 'year', 'minute', 'second'])
/** Their money has three digits behind the sign. */
const THREE_DIGITS = new Set(['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND'])
const isCurrency = (unit: string | null): unit is string => unit !== null && /^[A-Z]{3}$/u.test(unit)
/** EUR 1.234 is more than a thousand: nobody has 0.234 of a euro. */
export const hasFewParts = (currency: string | undefined): boolean => currency !== undefined && !THREE_DIGITS.has(currency)

interface Candidate extends TakenValue {
  /** As a fact has it: `04-03`, `1234`. */
  reading: string
  otherReading: string
  other: string
  year?: string
  /** Whether it can stand in this text in a way that can be both. */
  pattern: RegExp
}

const plainNumber = (value: string): string => (value.includes('.') ? value.replace(/0+$/u, '').replace(/\.$/u, '') : value)

/** Null: nobody can write this value so that it is another one too. */
function candidateOf(taken: TakenValue): Candidate | null {
  if (taken.kind === 'day') {
    const [, year, month, day] = DAY.exec(taken.value) ?? []
    if (year === undefined || Number(day) > 12 || day === month) return null
    const [a, b] = [`0?${Number(day)}`, `0?${Number(month)}`]
    return { ...taken, reading: `${month}-${day}`, otherReading: `${day}-${month}`, other: `${year}-${day}-${month}`, year, pattern: new RegExp(`(?<!\\d)(?:${a}[/-]\\s?${b}|${b}[/-]\\s?${a})(?!\\d)`, 'u') }
  }
  const [, whole, part = ''] = NUMBER.exec(plainNumber(taken.value)) ?? []
  if (whole === undefined || whole.startsWith('0')) return null
  // nobody writes three zeros behind a sign, so "5.000" are five thousand
  const isLarge = part === '' && whole.length > 3
  if (isLarge ? whole.endsWith('000') || hasFewParts(taken.currency) : part === '' || whole.length > 3) return null
  const [head, tail] = isLarge ? [whole.slice(0, -3), whole.slice(-3)] : [whole, part.padEnd(3, '0')]
  const [large, small] = [head + tail, plainNumber(`${head}.${tail}`)]
  return { ...taken, reading: isLarge ? large : small, otherReading: isLarge ? small : large, other: isLarge ? small : large, pattern: new RegExp(`(?<![\\d.,])${head}[.,]${tail}(?![\\d]|[.,]\\d)`, 'u') }
}

// ── what a text says about how it is written ────────────────────────────────

/** In English both are usual, and there nobody writes a day in strokes with its year at the end: in every other language that we know the day comes first. */
const NOT_DAY_FIRST = new Set(['en', 'hu', 'ja', 'ko', 'zh'])
/** "am 3/4" is no sentence: its language is a guess. */
const WORDS_OF_A_SENTENCE = 4
function isSentence(text: string): boolean {
  const words = text.matchAll(/\p{L}{2,}/gu)
  return Array.from({ length: WORDS_OF_A_SENTENCE }, () => words.next().done).every((isOver) => !isOver)
}
/** The language of a text in which the day comes first, or null where its language does not say it. */
function dayFirstLanguage(text: string): string | null {
  const language = isSentence(text) ? languageOf(text) : null
  return language === null || NOT_DAY_FIRST.has(language) ? null : language
}
/** A day in strokes or in lines with its year behind it, or without one. */
export const IN_NUMBERS = /^(\d{1,2})([/-])\s?(\d{1,2})(?:\2\s?(?:\d{4}|\d{2}))?$/u
/** "by 3/4": without a year it is a day only behind such a word. */
const SHORT = /(?<=(?<!\p{L})(?:on|by|before|after|until|till|from|since|due|for|dated|starting|am|bis|zum|vom|ab|seit|vor|nach|le|du|au|dès|avant|el|al|desde|hasta|antes del|il|dal|entro il|op|vanaf|em|até|[\p{L}]{1,7}(?:day|tag)|mittwoch|(?:lun|mar|mercre|jeu|vendre|same)di|dimanche)[.,:]?\s)(\d{1,2})\/(\d{1,2})(?![\p{N}/%"”]|[.,]\d|\s?(?:of|der|des|inch|cup|mile)(?!\p{L}))/giu
const isIn = (most: number, text: string): boolean => Number(text) >= 1 && Number(text) <= most

/** All days and numbers of a text, also the days without a year. */
function factsOf(text: string): Fact[] {
  const facts = factsIn(text, { hasNames: false })
  for (const { 0: written, 1: a = '', 2: b = '', index } of text.matchAll(SHORT)) {
    const readings = [[a, b], [b, a]].flatMap(([day = '', month = '']) => (isIn(31, day) && isIn(12, month) ? [`${month.padStart(2, '0')}-${day.padStart(2, '0')}`] : []))
    if (readings.length > 0 && a !== b) facts.push({ kind: 'date', text: written, start: index, end: index + written.length, readings, unit: null })
  }
  return facts
}

interface Says<T> {
  is: T
  by: string
}

/** All of these say the same, or nothing is said. */
function only<T>(all: ReadonlyArray<Says<T>>): Says<T> | null {
  const first = all[0]
  return first !== undefined && all.every(({ is }) => is === first.is) ? first : null
}

/** "28/03/2027": here the day stands first. */
function ordersIn(text: string, facts: readonly Fact[]): Array<Says<DayOrder>> {
  return facts.flatMap((fact): Array<Says<DayOrder>> => {
    const [, a, , b] = fact.kind === 'date' ? (IN_NUMBERS.exec(fact.text) ?? []) : []
    if (a === undefined || b === undefined || Number(a) === Number(b)) return []
    if (fact.readings.length === 1) return [{ is: Number(a) > 12 ? 'day_first' : 'month_first', by: fact.text }]
    // and a day of the week says it for the whole text too
    const meant = byWeekday(text, fact, fact.year)
    return meant === null ? [] : [{ is: meant.is === `${b.padStart(2, '0')}-${a.padStart(2, '0')}` ? 'day_first' : 'month_first', by: meant.by }]
  })
}

/** "Saturday, 03/04/2027" is one of both only. */
export function byWeekday(text: string, fact: Fact, year: string | undefined): Says<string> | null {
  const at = year === undefined ? null : weekdayAt(text, fact)
  const right = at === null ? [] : fact.readings.filter((reading) => isWeekday(year!, reading, at.day))
  return right.length === 1 ? { is: right[0]!, by: text.slice(at!.start, at!.end).replace(/\s+/gu, ' ') } : null
}

/** What the other days of a text say about how its days are written, and its other numbers about its numbers. Null: nothing, or both. */
export const orderOf = (texts: readonly string[]): DayOrder | null => only(texts.flatMap((text) => ordersIn(text, factsIn(text, { hasNames: false }))))?.is ?? null
export const signOf = (facts: readonly Fact[]): PartSign | null => only(signsIn(facts))?.is ?? null

/** "12,50" and "1.234,50": here a comma stands before the parts. */
function signsIn(facts: readonly Fact[]): Array<Says<PartSign>> {
  const named = (sign: string): PartSign => (sign === ',' ? 'comma' : 'point')
  return facts.flatMap((fact): Array<Says<PartSign>> => {
    const digits = fact.kind === 'number' ? (/\d+(?:[.,]\d+)+/u.exec(fact.text)?.[0] ?? '') : ''
    const signs = digits.match(/[.,]/gu) ?? []
    const last = signs.at(-1)
    if (last === undefined || fact.readings.length !== 1) return []
    // one and the same sign several times, or before three zeros, stands between groups
    const isGroup = signs.length > 1 ? new Set(signs).size === 1 : digits.endsWith(`${last}000`) && !digits.startsWith('0')
    return [{ is: isGroup ? (last === ',' ? 'point' : 'comma') : named(last), by: fact.text }]
  })
}

// ── the values ──────────────────────────────────────────────────────────────

const isOfYear = (fact: Fact, year: string | undefined): boolean => fact.year === undefined || fact.year === year
/** It stands there so that nobody can take it for the other one: "3 April", "2027-04-03", "20270403", "1234". */
const isSame = (fact: Fact, { kind, value, reading, year }: Candidate): boolean =>
  fact.readings.length === 1 && (kind === 'number' ? fact.kind === 'number' && fact.readings[0] === reading : fact.kind === 'date' ? fact.readings[0] === reading && isOfYear(fact, year) : fact.readings[0] === value.replaceAll('-', ''))
const isBoth = (fact: Fact, { kind, reading, otherReading, year }: Candidate): boolean =>
  fact.readings.length === 2 && fact.readings.includes(reading) && fact.readings.includes(otherReading) && (kind === 'day' ? fact.kind === 'date' && isOfYear(fact, year) : fact.kind === 'number')

/** What is counted says it too: EUR 1.234 are more than a thousand, and so are 1.234 pieces. The other way round it says nothing: a litre can cost EUR 1.234. */
const isLargeByUnit = ({ unit }: Fact, { kind, isWhole, reading }: Candidate): boolean =>
  kind === 'number' && !reading.includes('.') && (isCurrency(unit) ? !THREE_DIGITS.has(unit) : unit === 'piece' || (isWhole === true && !(unit !== null && MEASURES.has(unit))))

/** Whether there are two ways to write this value. Only then it is worth it to fetch the texts of the case. */
export const canBeTwo = (taken: TakenValue): boolean => candidateOf(taken) !== null

/**
 * Those of `values` that somebody took from a day or a number that can be two, and of which nothing says that it is the one that was taken. `texts`: all
 * that was said in the case, each text by itself, since each has a writer of its own.
 */
export function readTwoWays(values: readonly TakenValue[], texts: readonly string[], here: WrittenHere = {}): ReadTwoWays[] {
  const candidates = values.map(candidateOf).filter((one) => one !== null)
  const asked = candidates.filter(({ pattern }) => texts.some((text) => pattern.test(text) || SEVERAL_DIGITS.test(text)))
  if (asked.length === 0) return []
  const read = texts.map((text) => ({ text, facts: factsOf(text) }))
  return asked.flatMap((one): ReadTwoWays[] => {
    let found: Pick<ReadTwoWays, 'written' | 'tells' | 'by'> | null = null
    for (const { text, facts } of read) {
      if (facts.some((fact) => isSame(fact, one))) return []
      const places = facts.filter((fact) => isBoth(fact, one))
      if (places.length === 0) continue
      const order = one.kind === 'day' ? only(ordersIn(text, facts)) : null
      const sign = one.kind === 'number' ? only(signsIn(facts)) : null
      const language = one.kind === 'day' ? dayFirstLanguage(text) : null
      for (const fact of places) {
        if (isLargeByUnit(fact, one)) return []
        const all = one.kind === 'day' ? dayMeant(text, fact, one.year, order, here.days, language) : numberMeant(fact, sign, here.numbers)
        // a French letter to an area where the month comes first: what the one says, the other one denies
        const against = all.find(({ is }) => is !== one.reading)
        if (all.length > 0 && !against) return []
        // what the text says is worth more than what usually holds here, and both more than nothing
        if (found === null || rank(against?.tells) > rank(found.tells)) found = { written: fact.text, tells: against?.tells ?? 'nothing', ...(against?.by !== undefined && { by: against.by }) }
      }
    }
    return found === null ? [] : [{ path: one.path, kind: one.kind, took: one.value, other: one.other, ...found }]
  })
}

const MAY_BE_TWO = /(?<!\d)\d{1,2}[/-]\s?\d{1,2}(?!\d)|\d[.,]\d{3}(?!\d)/u
/**
 * The same for a source that an answer names: which of its days and numbers that can be two are one only, by what else this writer has written. `texts`: all
 * of theirs. The reading that is meant, or null where nothing says it.
 */
export function meantIn(texts: readonly string[]): (text: string, fact: Fact) => string | null {
  if (!texts.some((text) => MAY_BE_TWO.test(text))) return () => null
  const read = texts.map((text) => ({ text, facts: factsIn(text, { hasNames: false }) }))
  const [order, sign] = [only(read.flatMap(({ text, facts }) => ordersIn(text, facts))), only(read.flatMap(({ facts }) => signsIn(facts)))]
  const language = dayFirstLanguage(texts.join('\n'))
  return (text, fact) => {
    if (fact.readings.length !== 2) return null
    if (fact.kind === 'date') return IN_NUMBERS.test(fact.text) ? (dayMeant(text, fact, fact.year, order, undefined, language)[0]?.is ?? null) : null
    return fact.kind === 'number' && /\d[.,]\d{3}(?!\d)/u.test(fact.text) ? (numberMeant(fact, sign, undefined)[0]?.is ?? null) : null
  }
}

const rank = (tells: ReadTwoWays['tells'] = 'nothing'): number => ['nothing', 'language', 'area', 'text'].indexOf(tells)

interface Meant {
  is: string
  tells: 'text' | 'area' | 'language'
  by?: string
}

/** All that says which one is meant. What the text itself says stands alone; the area and the language can say one thing each. */
function dayMeant(text: string, fact: Fact, year: string | undefined, order: Says<DayOrder> | null, here: DayOrder | undefined, language: string | null): Meant[] {
  const weekday = byWeekday(text, fact, year)
  if (weekday) return [{ ...weekday, tells: 'text' }]
  // the one with its day first stands at the front
  const of = (is: DayOrder): string => fact.readings[is === 'day_first' ? 0 : 1]!
  if (order) return [{ is: of(order.is), tells: 'text', by: order.by }]
  return [...(here === undefined ? [] : [{ is: of(here), tells: 'area' as const }]), ...(language === null ? [] : [{ is: of('day_first'), tells: 'language' as const, by: language }])]
}

function numberMeant(fact: Fact, sign: Says<PartSign> | null, here: PartSign | undefined): Meant[] {
  const is = sign?.is ?? here
  if (is === undefined) return []
  const isPart = /[.,](?=\d{3}(?!\d))/u.exec(fact.text)?.[0] === (is === 'comma' ? ',' : '.')
  const [small, large] = [fact.readings.find((reading) => reading.includes('.')), fact.readings.find((reading) => !reading.includes('.'))]
  const meant = isPart ? small : large
  return meant === undefined ? [] : [{ is: meant, tells: sign ? 'text' : 'area', ...(sign && { by: sign.by }) }]
}
