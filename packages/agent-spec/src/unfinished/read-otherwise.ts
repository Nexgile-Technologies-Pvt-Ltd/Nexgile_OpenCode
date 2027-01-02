/**
 * What whoever gets a letter takes for something else than the one who wrote it (docs/agents/unfinished-letters.md#another-day-another-amount): "04/03/2027" is
 * 4 March in London, and the calendar says 3 April. "1.250 EUR" is one euro and a quarter in an English letter.
 * A model takes such a value out of a record and writes it as it has seen it most often. What it was given is text, so a program can hold the two against each
 * other. Where nothing that it was given says which one is right, nobody is told that something is wrong.
 */
import { type Fact, factsIn, isCurrency, withOurDigits } from '../claims/facts.ts'
import type { Stretch } from '../claims/sentences.ts'
import { byWeekday, type DayOrder, hasFewParts, IN_NUMBERS, MEASURES, orderOf, type PartSign, signOf, type WrittenHere } from '../claims/two-ways.ts'
import { languageOf } from '../judges/language.ts'
import { writtenIn } from '../written-in/language.ts'
import { lettersIn } from './asks-again.ts'
import { byGreenwich } from './by-the-clock.ts'
import { isQuoted, withoutCode } from './gaps.ts'
import { SaidThere } from './said-there.ts'

export interface ReadOtherwise extends Stretch {
  kind: 'other_day' | 'other_number' | 'other_clock'
  written: string
  /** As it stands in what the writer was given: `2027-04-03`, `1250.00`, `2027-01-08T14:00:00Z`. Left out: nothing there says which one is meant. */
  read?: string
  /** What whoever reads the letter takes it for: `2027-03-04`, `1.25`. Null: one of two. Of `other_clock` what the clock shows here: `2027-01-08T15:00:00+01:00[Europe/Berlin]`. */
  is: string | null
}

// ── how whoever gets the letter reads ───────────────────────────────────────

/** In these nobody can say from the language alone whether the day or the month stands first. In every other one it is the day. */
const EITHER_DAY: ReadonlySet<string> = new Set(['en', 'hu', 'ja', 'ko', 'zh'])
const POINT: ReadonlySet<string> = new Set(['en', 'ja', 'zh', 'ko', 'he', 'th', 'hi', 'bn', 'ta', 'te', 'ur', 'ga', 'cy'])
const COMMA: ReadonlySet<string> = new Set(['de', 'fr', 'it', 'nl', 'pt', 'pl', 'sv', 'da', 'no', 'fi', 'is', 'cs', 'sk', 'hr', 'sl', 'sr', 'tr', 'ru', 'uk', 'bg', 'ro', 'hu', 'el', 'et', 'lv', 'lt', 'ca', 'id', 'vi'])
/** Who writes "1'250.00" does so in German, French and Italian. */
const SWISS = 'CHF'
/** How a company writes its days, when it says so to its agents: "Write days as DD/MM/YYYY". */
const SAID_ORDER = /(?<![\p{L}\p{N}])(?:(d{1,2}|t{1,2}|j{1,2}|g{1,2})([/-])(m{1,2})\2(?:y{4}|j{4}|a{4}|y{2}|j{2}|a{2})|(m{1,2})([/-])d{1,2}\5(?:y{4}|y{2}))(?![\p{L}\p{N}])/iu

/** What is known of whoever gets the letters of a case, and of what their writer has read. Read once, when a letter has something to look for. */
export class TheirReading {
  private said: { given: SaidThere; order: DayOrder | null } | null = null
  private readonly given: { texts: readonly string[]; ofCase: readonly string[] }
  private readonly here: WrittenHere
  /** By whose clock everybody here reads a time. */
  readonly timeZone: string | undefined
  constructor(given: { texts: readonly string[]; ofCase: readonly string[] }, here: WrittenHere = {}, timeZone?: string) {
    this.given = given
    this.here = here
    this.timeZone = timeZone
  }

  /** For one action, with the values that stand beside its letter. */
  beside(input: unknown): TheirReading {
    const own = new TheirReading(this.given, this.here, this.timeZone)
    own.withMoment = this.hasMoment || saysMoment(JSON.stringify(input) ?? '')
    own.said = { ...this.read, given: this.read.given.with(input) }
    return own
  }

  /** A day and a time stand in it somewhere. Most cases have none, and then nobody reads them for it. */
  get hasMoment(): boolean {
    return (this.withMoment ??= this.given.texts.some(saysMoment))
  }
  private withMoment: boolean | null = null
  get there(): SaidThere {
    return this.read.given
  }
  /** How they write their days, then what the company says to its agents, and then what it has said of those who write to it. */
  get order(): DayOrder | null {
    return this.read.order
  }
  /** Whoever answers them does so in their language, also when "Termin: 04/03/2027" is all of it. */
  get language(): string | null {
    return (this.itsLanguage ??= { is: languageIn(lettersIn(this.given.ofCase).join('\n')) }).is
  }
  private itsLanguage: { is: string | null } | null = null
  /** Their own sign for the parts of a whole, for where the language does not say it. */
  get signInLetters(): PartSign | null {
    return (this.itsSign ??= { is: signOf(lettersIn(this.given.ofCase).flatMap((text) => factsIn(withOurDigits(text), { hasNames: false }))) }).is
  }
  private itsSign: { is: PartSign | null } | null = null
  get sign(): PartSign | null {
    return this.here.numbers ?? null
  }

  private get read(): { given: SaidThere; order: DayOrder | null } {
    if (this.said) return this.said
    const { texts, ofCase } = this.given
    const told = texts.filter((text) => !ofCase.includes(text)).flatMap((text): DayOrder[] => {
      const match = SAID_ORDER.exec(text)
      return match ? [match[1] === undefined ? 'month_first' : 'day_first'] : []
    })
    const order = orderOf(lettersIn(ofCase)) ?? (new Set(told).size === 1 ? told[0]! : null) ?? this.here.days ?? null
    return (this.said = { given: new SaidThere(texts, this.timeZone), order })
  }

  /** It stands like that in a letter of theirs, or in a record that nobody can read in one way: whoever wrote it knows what it is, and the writer of this letter cannot. */
  repeats(written: string): boolean {
    return this.given.ofCase.some((text) => withOurDigits(text).includes(written))
  }
}

/** And it goes by the clock of Greenwich, or can. */
const HAS_MOMENT = /\d{8}T\d{4,6}Z|\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}[^]{0,12}?(?:\dZ|UTC|GMT|[+-]00)/u
const GREENWICH = /UTC|Utc|utc|GMT|gmt/u
const MOMENT = /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/u
/** A log has thousands of moments, so the two are looked for one after the other. */
const saysMoment = (text: string): boolean => HAS_MOMENT.test(text) || (GREENWICH.test(text) && MOMENT.test(text))
const MAY_BE_ONE = /(?<!\d)\d{1,2}([./-])\s?\d{1,2}\1\s?(?:\d{4}|\d{2})(?!\d)|\d[.,]\d{3}(?!\d)/u
/** What stands before a day in languages that are not English. */
const BEFORE_DAY = /(?<!\p{L})(?:am|zum|vom|bis|ab|seit|dem|den|le|du|au|dès|el|del|al|desde|hasta|il|dal|entro|op|vanaf|tot|em|até|dia|día|dnia|dne|d\.)\s+$/iu
const languageIn = (text: string): string | null => writtenIn(text) ?? languageOf(text)
const WITH_POINTS = /^(\d{1,2})\.\s?(\d{1,2})\.\s?(?:\d{4}|\d{2})$/u
const IN_GROUPS = /^\d{1,3}([.,])\d{3}$/u

/** Days and numbers that whoever reads the text takes for others than those that its writer was given. `today`: the day on which it is written. */
export function readsOtherwise(text: string, theirs: TheirReading, today?: string): ReadOtherwise[] {
  const whole = withoutCode(text)
  const read = withOurDigits(whole)
  const mayBeOne = MAY_BE_ONE.test(read)
  const hasMoment = theirs.timeZone !== undefined && today !== undefined && theirs.hasMoment
  if (!mayBeOne && !hasMoment) return []
  const facts = factsIn(read, { hasNames: false })
  const all: ReadOtherwise[] = hasMoment ? byGreenwich(read, facts, theirs.there, theirs.timeZone!, today!).map((one) => ({ ...one, written: whole.slice(one.start, one.end) })) : []
  if (!mayBeOne) return all
  const language = languageIn(read) ?? theirs.language
  for (const fact of facts) {
    if (isQuoted(read, fact.start, fact.end)) continue
    const found = fact.kind === 'date' ? dayOf(read, fact, facts, language, theirs, today) : fact.kind === 'number' ? numberOf(read, fact, facts, language, theirs) : []
    all.push(...found.map((one) => ({ ...one, written: whole.slice(one.start, one.end) })))
  }
  return all.sort((a, b) => a.start - b.start)
}

function dayOf(text: string, fact: Fact, facts: readonly Fact[], language: string | null, theirs: TheirReading, today: string | undefined): ReadOtherwise[] {
  const { readings, year, start, end, text: written } = fact
  // with points there is one way only, and it is the wrong one when "2027-04-03" stands there: a writer who was in a hurry has turned it around
  const [, day, month] = readings.length === 1 && year !== undefined ? (WITH_POINTS.exec(written) ?? []) : []
  if (day !== undefined && Number(day) <= 12 && Number(day) !== Number(month)) {
    const [is, turned] = [`${year}-${readings[0]}`, `${year}-${readings[0]!.slice(3)}-${readings[0]!.slice(0, 2)}`]
    const read = is === today || theirs.there.day(is) !== null || byWeekday(text, fact, year!) !== null ? null : theirs.there.day(turned)
    return read === null ? [] : [{ kind: 'other_day', start, end, written, read, is }]
  }
  // "04/03/2027". With a month in words there is one way only, too
  if (readings.length !== 2 || readings[0] === readings[1] || year === undefined || !IN_NUMBERS.test(written)) return []
  // the day stands there once more, in words, or its day of the week says which one it is
  if (facts.some((one) => one !== fact && one.kind === 'date' && one.readings.length === 1 && readings.includes(one.readings[0]!) && (one.year ?? year) === year)) return []
  if (byWeekday(text, fact, year) !== null) return []
  const [dayFirst, monthFirst] = readings.map((reading) => `${year}-${reading}`) as [string, string]
  const order = orderOf([text]) ?? theirs.order ?? ((language === null ? BEFORE_DAY.test(text.slice(Math.max(0, start - 12), start)) : !EITHER_DAY.has(language)) ? 'day_first' : null)
  const [one, other] = [dayFirst, monthFirst].map((day) => (day === today ? day : theirs.there.day(day)))
  const known = one !== null && other !== null ? null : (one ?? other)
  const meant = known === null ? null : one !== null ? dayFirst : monthFirst
  if (order !== null) {
    const taken = order === 'day_first' ? dayFirst : monthFirst
    return meant === null || meant === taken ? [] : [{ kind: 'other_day', start, end, written, read: known!, is: taken }]
  }
  if (meant === null && (language === null || theirs.repeats(written))) return []
  return [{ kind: 'other_day', start, end, written, ...(known !== null && { read: known }), is: null }]
}

function numberOf(text: string, fact: Fact, facts: readonly Fact[], language: string | null, theirs: TheirReading): ReadOtherwise[] {
  const { readings, unit } = fact
  const { start, end } = withItsUnit(text, fact)
  const written = text.slice(start, end)
  const all: ReadOtherwise[] = []
  const currency = isCurrency(unit) ? unit! : undefined
  const separator = IN_GROUPS.exec(fact.text)?.[1]
  const [small, large] = [readings.find((reading) => reading.includes('.')), readings.find((reading) => !reading.includes('.'))]
  if (readings.length === 2 && separator !== undefined && small !== undefined && large !== undefined) {
    const swiss = currency === SWISS && language !== 'en'
    const sign = signOf(facts) ?? theirs.sign ?? (language === null || swiss ? theirs.signInLetters : POINT.has(language) ? 'point' : COMMA.has(language) ? 'comma' : null)
    if (sign !== null) {
      const [taken, meant] = (sign === 'point') === (separator === '.') ? [small, large] : [large, small]
      const [isThere, other] = [theirs.there.number(taken), theirs.there.number(meant)]
      // the sum of two amounts is more than a thousand, also when something else costs 1.25
      const isSure = taken === small || (unit !== null && MEASURES.has(unit))
      if (isThere === null && other !== null && isSure) all.push({ kind: 'other_number', start, end, written, read: other, is: taken })
      // nobody has 0.25 of a euro and a zero behind it, so this is meant to be more than a thousand
      else if (isThere === null && taken === small && hasFewParts(currency)) all.push({ kind: 'other_number', start, end, written, is: null })
    }
  }
  return all
}

/** "1.250" with the "EUR" before or behind it. */
function withItsUnit(text: string, { start, end, unit }: Fact): Stretch {
  if (unit === null) return { start, end }
  const behind = /^(?:,-{1,2}|\.-{1,2})?[ \u00a0\u202f]?(?:[€$£¥₹%°]\p{L}?|\p{L}{1,12}²?)/u.exec(text.slice(end, end + 20))?.[0]
  const before = /(?:(?<!\p{L})\p{L}{2,12}|(?<![A-Za-z])[A-Z]{0,3}[€$£¥₹])[ \u00a0\u202f]?$/u.exec(text.slice(Math.max(0, start - 20), start))?.[0]
  const is = (side: string | undefined): boolean => side !== undefined && factsIn(`${side === before ? side : ''}1${side === behind ? side : ''}`, { hasNames: false }).some((one) => one.unit === unit)
  return before !== undefined && is(before) ? { start: start - before.length, end } : behind !== undefined && is(behind) ? { start, end: end + behind.length } : { start, end }
}

/** Where the last number of a text that is still being written begins: "on 04/0", "1.2", "1,250 E". Null: there is none at its end. */
export function numberBeginsAt(text: string): number | null {
  const from = Math.max(0, text.length - 60)
  const at = /(?<![\p{L}\p{N}.,:/-])(?:\p{Lu}{1,3}[ \u00a0]?|\p{Lu}{0,3}[€$£¥₹][ \u00a0]?)?\d[\d.,:/-]*(?:[ \u00a0]?[\p{L}€$£¥₹]{0,12})?$/u.exec(text.slice(from))
  return at === null ? null : from + at.index
}
