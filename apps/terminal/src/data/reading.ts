/**
 * The words of a question for a token that asks numbers and nothing else (USE-9): no model reads them. A number is called by its title, its id or another word that people of the
 * company say for it, a split and a time as they stand in the lists below, in English or in German. What is not understood whole is refused with what there is: nothing is guessed.
 */
import type { CompanyMapNumberOffer, CompanyMapNumberUnit } from '@nexgile/platform-client/schemas/company-map-numbers'

export interface Asked {
  number: CompanyMapNumberOffer
  /** The first and the last day. Null: everything that there is. */
  days: { from: string; to: string } | null
  by: string[]
}
/** Why the words are no question to one of the numbers. */
export type NotRead =
  /** None of them is called so. */
  | { why: 'number'; words: string }
  /** It calls more than one. */
  | { why: 'several'; titles: string[] }
  /** `rest`: words beside the name that say neither a time nor a split. `private`: each line would stand for one thing or one person. */
  | { why: 'rest' | 'split' | 'private'; words: string; number: CompanyMapNumberOffer }
  | { why: 'no_days'; number: CompanyMapNumberOffer; because: string }
  /** More than one time, or one that there is not. */
  | { why: 'times' }

/** For comparing: without case, signs between words and double spaces. Letters stay as they are. */
export const folded = (text: string): string => tidy(text.normalize('NFC').toLowerCase().replace(/[“”„"'‘’`?!;:()]/g, ' ').replace(/(?<!\d)\.(?=\s|$)/g, ' '))
const tidy = (text: string): string => text.replace(/\s*,\s*/g, ', ').replace(/\s+/g, ' ').replace(/^[, ]+|[, ]+$/g, '')

const MONTHS: readonly string[][] = [
  ['january', 'januar', 'jänner', 'jan'], ['february', 'februar', 'feb'], ['march', 'märz', 'maerz', 'mar'], ['april', 'apr'], ['may', 'mai'], ['june', 'juni', 'jun'],
  ['july', 'juli', 'jul'], ['august', 'aug'], ['september', 'sept', 'sep'], ['october', 'oktober', 'oct', 'okt'], ['november', 'nov'], ['december', 'dezember', 'dec', 'dez'],
]
const UNITS: Readonly<Record<CompanyMapNumberUnit, readonly string[]>> = {
  day: ['day', 'days', 'tag', 'tage', 'tagen'], week: ['week', 'weeks', 'woche', 'wochen'], month: ['month', 'months', 'monat', 'monate', 'monaten'],
  quarter: ['quarter', 'quarters', 'quartal', 'quartale', 'quartalen'], year: ['year', 'years', 'jahr', 'jahre', 'jahren'],
}
const any = (words: readonly string[]): string => words.toSorted((a, b) => b.length - a.length).join('|')
const MONTH = any(MONTHS.flat())
const monthAt = (word: string): number => MONTHS.findIndex((names) => names.includes(word))
const LAST = 'last|previous|past|letzte[nrsm]?|vorige[nrsm]?|vergangene[nrsm]?'
const THIS = 'this|current|diese[nrsm]?|laufende[nrsm]?|aktuelle[nrsm]?'
const UNIT = any(Object.values(UNITS).flat())

type Day = [year: number, month: number, day: number]
interface Span { from: Day; to: Day }
const text = ([year, month, day]: Day): string => `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
const moved = ([year, month, day]: Day, { months = 0, days = 0 }): Day => {
  const at = new Date(Date.UTC(year, month - 1 + months, day + days))
  return [at.getUTCFullYear(), at.getUTCMonth() + 1, at.getUTCDate()]
}
const isDay = (day: Day): boolean => text(moved(day, {})) === text(day)
const unitOf = (word: string): CompanyMapNumberUnit => (Object.keys(UNITS) as CompanyMapNumberUnit[]).find((unit) => UNITS[unit].includes(word))!

/** The day, week, month, quarter or year that `at` lies in. */
function spanOf(unit: CompanyMapNumberUnit, at: Day): Span {
  const [year, month] = at
  if (unit === 'day') return { from: at, to: at }
  if (unit === 'week') { const from = moved(at, { days: -((new Date(Date.UTC(year, month - 1, at[2])).getUTCDay() + 6) % 7) }); return { from, to: moved(from, { days: 6 }) } }
  const [first, months] = unit === 'month' ? [month, 1] : unit === 'quarter' ? [Math.floor((month - 1) / 3) * 3 + 1, 3] : [1, 12]
  const from: Day = [year, first, 1]
  return { from, to: moved(from, { months, days: -1 }) }
}
const before = (unit: CompanyMapNumberUnit, { from }: Span): Span => spanOf(unit, moved(from, { days: -1 }))
/** The week with this number: the first of a year is the one with its first Thursday. */
function weekOf(number: number, year: number): Span | null {
  const first = spanOf('week', [year, 1, 4]).from
  const week = spanOf('week', moved(first, { days: (number - 1) * 7 }))
  return number >= 1 && moved(week.from, { days: 3 })[0] === year ? week : null
}

/** What one time is called. Without its year it is the latest one that has begun. */
const TIMES: ReadonlyArray<{ of: string; read(groups: Array<string | undefined>, today: Day): Span | null }> = [
  { of: String.raw`(\d{4})-(\d{2})-(\d{2})`, read: ([y, m, d]) => { const day: Day = [Number(y), Number(m), Number(d)]; return isDay(day) ? { from: day, to: day } : null } },
  { of: String.raw`(\d{1,2})\.(\d{1,2})\.(\d{4})`, read: ([d, m, y]) => { const day: Day = [Number(y), Number(m), Number(d)]; return isDay(day) ? { from: day, to: day } : null } },
  { of: String.raw`(\d{4})-(0[1-9]|1[0-2])`, read: ([y, m]) => spanOf('month', [Number(y), Number(m), 1]) },
  { of: String.raw`(\d{4})[- ]?q([1-4])`, read: ([y, q]) => spanOf('quarter', [Number(y), Number(q) * 3, 1]) },
  { of: String.raw`(?:q([1-4])|([1-4])(?:st|nd|rd|th|\.)? (?:quarter|quartal)|(?:quarter|quartal) ([1-4]))(?: (?:of |in )?(\d{4}))?`, read: ([a, b, c, y], today) => yearOf(y, today, (year) => spanOf('quarter', [year, Number(a ?? b ?? c) * 3, 1])) },
  { of: String.raw`(?:week|kw|kalenderwoche|woche) (\d{1,2})(?: (?:of |in )?(\d{4}))?`, read: ([w, y], today) => yearOf(y, today, (year) => weekOf(Number(w), year)) },
  { of: String.raw`(${MONTH})(?: (?:of )?(\d{4}))?`, read: ([m, y], today) => yearOf(y, today, (year) => spanOf('month', [year, monthAt(m!) + 1, 1])) },
  { of: String.raw`(?:year |jahr |jahre )?(\d{4})`, read: ([y]) => spanOf('year', [Number(y), 1, 1]) },
  { of: 'today|heute', read: (_, today) => spanOf('day', today) },
  { of: 'yesterday|gestern', read: (_, today) => spanOf('day', moved(today, { days: -1 })) },
  { of: String.raw`(?:${LAST}) (${UNIT})`, read: ([unit], today) => before(unitOf(unit!), spanOf(unitOf(unit!), today)) },
  { of: String.raw`(?:${THIS}) (${UNIT})`, read: ([unit], today) => spanOf(unitOf(unit!), today) },
]
function yearOf(written: string | undefined, today: Day, make: (year: number) => Span | null): Span | null {
  if (written !== undefined) return make(Number(written))
  const now = make(today[0])
  return now && text(now.from) <= text(today) ? now : make(today[0] - 1)
}

const IN = String.raw`(?:(?:of|in|for|on|during|within|im|am|vom|von|für|fuer|des|der|dem|den|the|whole|ganzen) )*`
const ONE = TIMES.map(({ of }) => `(?:${of})`).join('|')
/** Whole words alone: `may` in `mayor` is no month. */
const whole = (inner: string, flags = 'u'): RegExp => new RegExp(String.raw`(?<![\p{L}\p{N}.-])(?:${inner})(?![\p{L}\p{N}-]|\.\p{N})`, flags)
const RANGE = whole(`(?:between|from|vom|von|zwischen|${IN})? ?(${ONE}) (?:to|until|till|through|and|und|bis(?: zum)?|-|–) (${ONE})`)
const SINCE = whole(`(?:since|seit)(?: dem)? (${ONE})`)
const TIME = whole(`${IN}(${ONE})`)

const BEFORE_RANGE = new RegExp(`^(?:(?:between|from|zwischen) )?${IN}`, 'u')

function spanIn(words: string, today: Day): Span | null {
  for (const { of, read } of TIMES) {
    const found = new RegExp(`^(?:${of})$`, 'u').exec(words)
    if (found) return read(found.slice(1), today)
  }
  return null
}

/** Takes the time out of the words. `several`: there are two of them. */
function timeOf(words: string, today: Day): { rest: string; span: Span | null } | 'several' | 'none' {
  const take = (pattern: RegExp, make: (found: string[]) => Span | null) => {
    const found = pattern.exec(words)
    // the pattern of one time has groups of its own, so what was found is read again by itself
    return found ? { rest: tidy(`${words.slice(0, found.index)} ${words.slice(found.index + found[0].length)}`), span: make(found as unknown as string[]) } : null
  }
  const between = take(RANGE, ([all]) => {
    for (const middle of [...all!.matchAll(/ (to|until|till|through|and|und|bis(?: zum)?|-|–) /g)]) {
      const said = all!.slice(0, middle.index)
      const from = spanIn(said.replace(BEFORE_RANGE, ''), today)
      const last = all!.slice(middle.index + middle[0].length)
      const to = spanIn(last, today)
      if (!from || !to) continue
      // "November and December" is both of them, "October and December" is not what lies between
      if (/^(?:and|und)$/.test(middle[1]!) && !/^(?:between|zwischen)/.test(said) && text(moved(from.to, { days: 1 })) !== text(to.from)) return null
      if (text(from.from) <= text(to.to)) return { from: from.from, to: to.to }
      // "November to January": the one without a year is the one before. With both years it is a mistake
      const again = /\d{4}/.test(said) ? null : spanIn(said.replace(BEFORE_RANGE, ''), to.to)
      return again && text(again.from) <= text(to.to) ? { from: again.from, to: to.to } : null
    }
    return null
  })
  const since = between ?? take(SINCE, ([all]) => { const from = spanIn(all!.replace(/^(?:since|seit)(?: dem)? /, ''), today); return from && { from: from.from, to: today } })
  const found = since ?? take(TIME, ([all]) => spanIn(all!.replace(new RegExp(`^${IN}`, 'u'), ''), today))
  if (!found) return { rest: words, span: null }
  if (!found.span) return 'none'
  return TIME.test(found.rest) ? 'several' : found
}

/** What people write around a number. */
const AROUND = new Set('please bitte show zeig zeige give gib tell sag me mir us uns what was how wie much many viel viele hoch is are were ist sind war waren the our der die das den dem unser unsere unseren total there it es gab gibt did do we wir have had haben hatten of in for on im am von für und and'.split(' '))
const SPLIT = /^(?:by|per|for each|split by|broken down by|nach|je|pro|für jede[nrsm]?|aufgeteilt nach) (.+)$/u
const around = (words: string): string => { const all = words.split(' '); while (all.length > 0 && AROUND.has(all[0]!.replace(',', ''))) all.shift(); return tidy(all.join(' ')) }

const namesOf = ({ id, title, also = [] }: CompanyMapNumberOffer): string[] => [title, id, id.replaceAll('_', ' '), ...also].map(folded).filter(Boolean)
/** `Country (Customer)`: also by `country`, as long as no other field is called so. */
function splitNamed(words: string, { splits }: CompanyMapNumberOffer): CompanyMapNumberOffer['splits'][number] | null {
  const field = (by: string): string => by.slice(by.indexOf('.') + 1).toLowerCase()
  const exact = splits.filter(({ by, title }) => by.toLowerCase() === words || folded(title) === words)
  const short = splits.filter(({ by, title }) => [folded(title.replace(/ \([^()]*\)$/, '')), field(by), field(by).replaceAll('_', ' '), by.toLowerCase().replace(/[._]/g, ' ')].includes(words))
  return exact.length === 1 ? exact[0]! : exact.length === 0 && short.length === 1 ? short[0]! : null
}

interface Named { number: CompanyMapNumberOffer; at: number; end: number }
/** Where the numbers are called in the words. A name inside a longer one is not meant: "Turnover of 2026" is no turnover. */
function namedIn(words: string, numbers: readonly CompanyMapNumberOffer[]): Named[] {
  const all = numbers.flatMap((number) => namesOf(number).flatMap((name): Named[] => [...words.matchAll(whole(name.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&'), 'gu'))].map(({ index }) => ({ number, at: index, end: index + name.length }))))
  return all.filter((one) => !all.some((other) => other.at <= one.at && other.end >= one.end && other.end - other.at > one.end - one.at))
}

/** `today`: as it is where the question is asked. */
export function readWords(question: string, numbers: readonly CompanyMapNumberOffer[], today: string): Asked | NotRead {
  const words = folded(question)
  const day = today.split('-').map(Number) as Day
  const named = namedIn(words, numbers)
  if (named.length === 0) return { why: 'number', words: around(timeLess(words, day)) }
  const read = named.map((one) => ({ one, said: readRest(tidy(`${words.slice(0, one.at)} ${words.slice(one.end)}`), one.number, day) }))
  const good = new Map(read.flatMap(({ one, said }) => ('why' in said ? [] : [[one.number.id, said] as const])))
  if (good.size === 1) return [...good.values()][0]!
  const titles = [...new Set((good.size > 1 ? [...good.values()].map(({ number }) => number) : named.map(({ number }) => number)).map(({ title }) => title))]
  return titles.length > 1 ? { why: 'several', titles } : read[0]!.said
}
const timeLess = (words: string, today: Day): string => { const time = timeOf(words, today); return typeof time === 'string' ? words : time.rest }

/** What stands beside the name of the number: a time and the splits, and nothing that is not understood. */
function readRest(words: string, number: CompanyMapNumberOffer, today: Day): Asked | NotRead {
  const time = timeOf(words, today)
  if (typeof time === 'string') return { why: 'times' }
  const rest = around(time.rest)
  const split = SPLIT.exec(rest)
  if (rest !== '' && !split) return { why: 'rest', words: rest, number }
  const by: string[] = []
  for (const one of split ? split[1]!.split(/,? (?:and|und|by|per|je|pro|nach) (?:by |per |je |pro |nach )?|, | ?\+ ?/u).map((part) => tidy(part.replace(/^(?:each|jede[nrsm]?) /u, ''))) : []) {
    const unit = (Object.keys(UNITS) as CompanyMapNumberUnit[]).find((name) => UNITS[name].includes(one))
    const field = unit ? null : splitNamed(one, number)
    if (!unit && !field) return { why: 'split', words: one, number }
    if (field?.isPrivate) return { why: 'private', words: one, number }
    const name = unit ?? field!.by
    if (!by.includes(name)) by.push(name)
  }
  if (number.noDays !== null && (time.span !== null || by.some((one) => !one.includes('.')))) return { why: 'no_days', number, because: number.noDays }
  return { number, days: time.span && { from: text(time.span.from), to: text(time.span.to) }, by }
}
