/**
 * What a program can hold against a source without knowing what a sentence means (SAF-5): numbers, days, times, numbers of orders and accounts,
 * addresses and names. However one is written, it has the same readings: "EUR 1,500.00", "1.500 €" and `1500.00`, "4 May 1980" and `1980-05-04`.
 */
import { LANGUAGE_NAMES, namesOf } from '../expr/languages.ts'

export type FactKind = 'number' | 'date' | 'time' | 'code' | 'address' | 'name'
export interface Fact {
  kind: FactKind
  /** As it stands there. */
  text: string
  start: number
  end: number
  /** All that it can mean: "1.500" is 1500 to some and 1.5 to others. */
  readings: string[]
  /** "+49 431 123" can also be several numbers, one behind the other. */
  groups?: string[]
  /** A phone number as people of the country write it. */
  inland?: string[]
  /** What a number counts or measures: `EUR`, `%`, `day`. Null: nobody says it. */
  unit: string | null
  /** "It costs 22.06." can also be a day. */
  or?: Pick<Fact, 'kind' | 'readings' | 'unit'>
  /** A word such as "two", which can also be a count that the writer has made. */
  isWord?: true
  /** The year of a day. A source can say the day without it. */
  year?: string
}

const YEAR_LEAST = 1000

// --- Units ----------------------------------------------------------------------------------------------------------------------------------

const UNIT_WORDS: ReadonlyArray<readonly [string, string]> = [
  ['EUR', '€ eur euro euros'], ['USD', '$ usd us$ dollar dollars dólares dollari'], ['GBP', '£ gbp pound pounds pfund'], ['CHF', 'chf sfr franken francs'], ['JPY', '¥ jpy yen 円'], ['PLN', 'pln zł złotych złoty'], ['INR', '₹ inr rupees'],
  ['SEK', 'sek kronor'], ['NOK', 'nok kroner'], ['DKK', 'dkk'], ['CZK', 'czk kč'], ['CNY', 'cny rmb 元'], ['cent', 'cent cents ct'],
  ['%', '% percent pct prozent pourcent porcento percento procent'],
  ['minute', 'min minute minutes minuten minuto minutos minuti minuut'], ['hour', 'h hr hrs hour hours stunde stunden std heure heures hora horas ora ore uur uren'],
  ['day', 'd day days tag tage tagen tages tägig tägige tägigen tägiges jour jours día días dia dias giorno giorni dag dagen dage dni 日 天 werktag werktage werktagen werktags arbeitstag arbeitstage arbeitstagen arbeitstages kalendertag kalendertage kalendertagen banktage banktagen werkdagen'],
  ['week', 'week weeks woche wochen wöchig wöchige wöchigen semaine semaines semana semanas settimana settimane weken'],
  ['month', 'month months monat monate monaten monats monatig monatige monatigen mois mes meses mese mesi maand maanden'],
  ['year', 'year years jahr jahre jahren jahres jährig jährige jährigen an ans année années año años anno anni jaar'],
  ['second', 's sec secs second seconds sekunde sekunden seconde secondes segundo segundos secondi'],
  ['kg', 'kg kilo kilos kilogram kilograms kilogramm'], ['g', 'g gram grams gramm'], ['t', 't tonne tonnes tonnen tons'], ['mg', 'mg'],
  ['km', 'km kilometer kilometers kilometre kilometres kilometern'], ['m', 'm meter meters metre metres metern'], ['cm', 'cm'], ['mm', 'mm'], ['m²', 'm² qm sqm'],
  ['l', 'l liter liters litre litres litern'], ['ml', 'ml'], ['kWh', 'kwh'], ['W', 'w watt'], ['V', 'v volt'], ['°C', '°c'],
  ['MB', 'mb'], ['GB', 'gb'], ['piece', 'pieces piece pcs stück stk pièces piezas pezzi stuks'],
]
const UNITS = new Map(UNIT_WORDS.flatMap(([unit, words]) => words.split(' ').map((word) => [word, unit] as const)))
/** What a word behind a number, or before it, measures. */
export const unitOf = (word: string): string | null => UNITS.get(word.toLowerCase().replace(/\.$/u, '')) ?? null
/** So many of the next one are one of it: "24 hours" is a day. Months and years have no number of days that holds for each. */
const SAME: Readonly<Record<string, readonly [string, number]>> = { hour: ['day', 24], day: ['week', 7], month: ['year', 12], cent: ['EUR', 100], minute: ['hour', 60], g: ['kg', 1000], m: ['km', 1000], ml: ['l', 1000], mm: ['cm', 10], cm: ['m', 100], MB: ['GB', 1000], kg: ['t', 1000] }

const TIMES: ReadonlyArray<readonly [RegExp, number]> = [
  [/^(?:thousand|tausend|tsd\.?|k|mille|mil|mila|duizend)$/iu, 1e3], [/^(?:million|millions|millionen|mio\.?|mn|millones|millón|milioni|milione|miljoen)$/iu, 1e6], [/^(?:billion|billions|bn|milliarde|milliarden|mrd\.?|milliard|milliards|miljard|miliardi)$/iu, 1e9],
]

// --- Words for numbers -------------------------------------------------------------------------------------------------------------------------

const WORD_NUMBERS = new Map<string, number>()
for (const words of [
  'two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty',
  'zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn fünfzehn sechzehn siebzehn achtzehn neunzehn zwanzig',
  'deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize dix-sept dix-huit dix-neuf vingt',
  'dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciséis diecisiete dieciocho diecinueve veinte',
  'due tre quattro cinque sei sette otto nove dieci undici dodici tredici quattordici quindici sedici diciassette diciotto diciannove venti',
  'twee drie vier vijf zes zeven acht negen tien elf twaalf dertien veertien vijftien zestien zeventien achttien negentien twintig',
]) words.split(' ').forEach((word, index) => WORD_NUMBERS.set(word, index + 2))
for (const [words, value] of [['thirty dreißig dreissig trente treinta trenta dertig', 30], ['forty vierzig quarante cuarenta quaranta veertig', 40], ['fifty fünfzig cinquante cincuenta cinquanta vijftig', 50], ['sixty sechzig soixante sesenta sessanta zestig', 60], ['seventy siebzig setenta settanta zeventig', 70], ['eighty achtzig ochenta ottanta tachtig', 80], ['ninety neunzig noventa novanta negentig', 90], ['hundred hundert einhundert cent cien cento honderd', 100]] as const)
  for (const word of words.split(' ')) if (!WORD_NUMBERS.has(word)) WORD_NUMBERS.set(word, value)
/** "zwei" is "two" and also a part of nothing else, but "six" and "elf" are words in two languages: that is the same number. "sei", "dix", "once" and "cent" mean other things, too. */
for (const word of ['sei', 'once', 'cent', 'mil', 'due']) WORD_NUMBERS.delete(word)

// --- Months ----------------------------------------------------------------------------------------------------------------------------------

const MONTHS = new Map<string, number>()
const plainMonth = (name: string): string => name.toLowerCase().replace(/\.$/u, '')
/** The short names of the others are words, too: "set", "out" and "ago". */
const SHORT = new Set(['en', 'de', 'de-AT', 'fr', 'nl'])
for (const list of ['months', 'short months'] as const)
  for (const language of LANGUAGE_NAMES)
    if (list === 'months' || SHORT.has(language)) namesOf(language, list).forEach((name, index) => {
      const word = plainMonth(name)
      if (/^\p{L}{3,}$/u.test(word) && !MONTHS.has(word)) MONTHS.set(word, index + 1)
    })
for (const [word, month] of [['jänner', 1], ['sept', 9], ['mrz', 3], ['mär', 3], ['okt', 10], ['dez', 12], ['mai', 5]] as const) MONTHS.set(word, month)
const MONTH = [...MONTHS.keys()].sort((a, b) => b.length - a.length).join('|')
const MONTH_FIRST = new RegExp(`^\\s*(?:${MONTH})(?![\\p{L}\\p{N}])`, 'iu')
export const startsWithMonth = (text: string): boolean => MONTH_FIRST.test(text.slice(0, 24))
/** "13 to 24 July", "13.–24.07.2026", "July 13–24" */
const UNTIL = '(?:[-–—]|to|until|till|through|and|or|bis|und|oder|au|al|a|à|et|y|e|tot|en|do|i)'
const FROM_DAY = new RegExp(`(?<![\\p{L}\\p{N}.,])(\\d{1,2})(?:\\.|st|nd|rd|th)?\\s?${UNTIL}\\s?(?:the\\s|den\\s|zum\\s)?$`, 'iu')
const TO_DAY = new RegExp(`^\\s?${UNTIL}\\s?(\\d{1,2})(?:st|nd|rd|th)?(?![\\p{L}\\p{N}]|[.,:]\\d)(?:,?\\s(\\d{4})(?!\\d))?`, 'iu')

// --- What is looked for, the most special first ----------------------------------------------------------------------------------------------

/** Of writing with spaces between the words: in Japanese a number stands between letters. */
const LETTER = '\\p{Script=Latin}\\p{Script=Greek}\\p{Script=Cyrillic}'
const BEFORE = '(?<![\\p{L}\\p{N}])'
const BEHIND = '(?![\\p{L}\\p{N}])'
const DIGITS = "\\d{1,2}(?:,\\d{2}){1,6},\\d{3}(?!\\d)(?:\\.\\d{1,6})?|\\d{1,3}(?:[.,'’\\u00a0\\u202f ]\\d{3})+(?![\\d])(?:[.,]\\d{1,6})?|\\d+(?:[.,]\\d+)?"
const SIGN = /\[[\p{L} _-]{1,60} \d{1,6}(?:\.\d{1,4})?(?: [a-z]{5})?\]|\[sources?[ \t]+[^\]\n]{1,300}\]/giu
const URL_OR_MAIL = /\b(?:https?:\/\/|www\.)[^\s<>"')\]]+|(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]{1,64}@[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){1,8}/giu
const MOMENT = /(?<!\d)(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?/gu
const ISO_DAY = /(?<![\d-])(\d{4})-(\d{1,2})-(\d{1,2})(?![\d-])/gu
const DOTTED = /(?<![\d.,])(\d{1,2})([./-])\s?(\d{1,2})\2\s?(\d{4}|\d{2})(?![\d]|[./-]\d)/gu
const DOTTED_SHORT = /(?<![\d.,])(\d{1,2})\.\s?(\d{1,2})\.(?!\s?\d)/gu
const DAY_MONTH = new RegExp(`${BEFORE}(\\d{1,2})(?:\\.|st|nd|rd|th|er|º|ª)?\\s?(?:of\\s|de\\s|de\\sel\\s)?\\s?(${MONTH})${BEHIND}\\.?(?:,?\\s(?:de\\s|del\\s)?(\\d{4})(?!\\d))?`, 'giu')
const MONTH_DAY = new RegExp(`${BEFORE}(${MONTH})\\.?\\s(\\d{1,2})(?:st|nd|rd|th)?(?![\\d.,:]\\d|\\d|%)(?:,?\\s(\\d{4})(?!\\d))?`, 'giu')
const MONTH_YEAR = new RegExp(`${BEFORE}(${MONTH})\\.?\\s(?:de\\s|del\\s)?(\\d{4})(?!\\d)`, 'giu')
/** With the number of its country, or with a zero and a gap: whoever writes it puts signs where they like. */
const PHONE = /(?<![\p{L}\p{N}+])(?:(?:\+|00)\d{1,3}|0\d{1,5}(?=[\s/()-]))(?:[ \u00a0/().-]{0,3}\d{1,9}){1,7}(?![\p{L}\p{N}])/gu
const EAST_DAY = /(\d{4})年(\d{1,2})月(\d{1,2})日/gu
const CLOCK = /(?<![\d:.,])(\d{1,2})[:.](\d{2})(?::\d{2})?(?:\s?(a\.?m\.?|p\.?m\.?)(?![\p{L}])|\s(uhr|h|heures)(?![\p{L}]))?(?![\d:])/giu
const HOURS = /(?<![\d:.,])(\d{1,2})(?:\s?(a\.?m\.?|p\.?m\.?)|\s(uhr|o'clock|o’clock))(?![\p{L}])/giu
const LONGEST_CODE = 60
/** Letters and digits together, or groups of them with a line or a stroke in between: `INV-2026-001`, `A4711`, `2026/118`. */
const CODE = new RegExp(`(?<![${LETTER}\\p{N}])(?=[${LETTER}\\p{N}/_-]{0,${LONGEST_CODE}}\\d)(?:(?=[\\p{N}/_-]{0,${LONGEST_CODE}}[${LETTER}])|(?=\\d{1,${LONGEST_CODE}}[-/_]\\d))[${LETTER}\\p{N}]{1,${LONGEST_CODE}}(?:[-/_][${LETTER}\\p{N}]{1,${LONGEST_CODE}}){0,${LONGEST_CODE}}(?![${LETTER}\\p{N}])`, 'gu')
const IBAN = /(?<![\p{L}\p{N}])[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?(?![\p{L}\p{N}])/gu
const NUMBER = new RegExp(`(?<![${LETTER}\\p{N}])(?<![\\d][.,])(${DIGITS})(?![\\d])`, 'gu')
const WORD_NUMBER = new RegExp(`${BEFORE}(${[...WORD_NUMBERS.keys()].sort((a, b) => b.length - a.length).join('|')})${BEHIND}`, 'giu')

/** "30-day", "14tägig", "2nd", "500EUR", "50kg": a number with a word at it, and no code. */
const WITH_WORD = /^(\d+(?:[.,]\d+)?)-?(\p{L}+)$/u
const ORDINAL = /^(?:st|nd|rd|th|er|ère|e|ème|te|ten|ter|tes|º|ª)$/iu

const two = (value: string | number): string => String(value).padStart(2, '0')
const isDay = (month: number, day: number): boolean => month >= 1 && month <= 12 && day >= 1 && day <= 31
const yearOf = (text: string | undefined): string | undefined => (text === undefined ? undefined : text.length === 2 ? `20${text}` : text)
/** In capitals and without what people put between the groups. */
const plainCode = (text: string): string => text.toUpperCase().replace(/[-_/.\s]/gu, '')
const plainNumber = (value: number): string => (Number.isInteger(value) ? String(value) : value.toFixed(6).replace(/0+$/u, '').replace(/\.$/u, ''))

/** What these digits can mean. "1,500" is a thousand and a half to some, and 1.5 to others. */
export function readingsOf(digits: string): string[] {
  const text = digits.replace(/['’\u00a0\u202f ]/gu, '')
  const add = (whole: string, part = ''): string => {
    const left = whole.replace(/^0+(?=\d)/u, '')
    const right = part.replace(/0+$/u, '')
    return right === '' ? left : `${left}.${right}`
  }
  const signs = text.match(/[.,]/gu) ?? []
  if (signs.length === 0) return [add(text)]
  const last = Math.max(text.lastIndexOf('.'), text.lastIndexOf(','))
  const [head, tail] = [text.slice(0, last), text.slice(last + 1)]
  const isGrouped = /^\d{1,3}(?:[.,]\d{3})*$/u.test(head) && tail.length === 3 && new Set(signs).size === 1
  if (/^\d{1,2}(?:,\d{2})+,\d{3}(?:\.\d+)?$/u.test(text)) return [add(...(text.replaceAll(',', '').split('.') as [string, string?]))]
  if (signs.length > 1) return isGrouped ? [add(text.replace(/[.,]/gu, ''))] : [add(head.replace(/[.,]/gu, ''), tail)]
  // "5,000" is five thousand: nobody writes three zeros behind a point
  return isGrouped && !head.startsWith('0') ? (tail === '000' ? [add(head + tail)] : [add(head + tail), add(head, tail)]) : [add(head, tail)]
}

/** With the same in another unit: "24 hours" and "1 day". */
export function sameIn(reading: string, unit: string | null): ReadonlyArray<readonly [string, string | null]> {
  const all: Array<readonly [string, string | null]> = [[reading, unit]]
  const up = unit === null ? undefined : SAME[unit]
  if (up) all.push([plainNumber(Number(reading) / up[1]), up[0]])
  for (const [small, [large, many]] of Object.entries(SAME)) if (large === unit) all.push([plainNumber(Number(reading) * many), small])
  return all
}

export interface FactOptions {
  /** The names, too: whoever only wants to know what a source says needs none. */
  hasNames?: boolean
}

export function factsIn(text: string, { hasNames = true }: FactOptions = {}): Fact[] {
  const facts: Fact[] = []
  const taken = new Uint8Array(text.length)
  const isFree = (start: number, end: number): boolean => !taken.subarray(start, end).includes(1)
  const take = (match: RegExpMatchArray | { index: number; 0: string }, fact: Pick<Fact, 'kind' | 'readings'> & Partial<Fact>): void => {
    const start = match.index!
    const said = match[0].replace(/[\s.,;:]+$/u, '')
    taken.fill(1, start, start + match[0].length)
    facts.push({ unit: null, text: said, start, end: start + said.length, ...fact })
  }
  const each = (pattern: RegExp, does: (match: RegExpExecArray) => void): void => {
    for (const match of text.matchAll(pattern)) if (isFree(match.index, match.index + match[0].length)) does(match)
  }
  const day = (match: RegExpExecArray, days: ReadonlyArray<readonly [year: string | undefined, month: string | number, day: string | number]>): void => {
    const real = days.filter(([, month, one]) => isDay(Number(month), Number(one)))
    if (real.length === 0) return
    const year = real[0]![0]
    take(match, { kind: 'date', readings: real.map(([, month, one]) => `${two(Number(month))}-${two(Number(one))}`), ...(year !== undefined && { year }) })
  }
  /** The first day of "13 to 24 July 2026" has no month of its own. */
  const dayBefore = (match: RegExpExecArray, year: string | undefined, month: number): void => {
    const [said, one] = FROM_DAY.exec(text.slice(Math.max(0, match.index - 16), match.index)) ?? []
    const start = match.index - (said?.length ?? 0)
    if (one !== undefined && isDay(month, Number(one)) && isFree(start, start + one.length)) take({ index: start, 0: one }, { kind: 'date', readings: [`${two(month)}-${two(Number(one))}`], ...(year !== undefined && { year }) })
  }

  each(SIGN, (match) => void taken.fill(1, match.index, match.index + match[0].length))
  each(URL_OR_MAIL, (match) => take(match, { kind: 'address', readings: [match[0].toLowerCase().replace(/^https?:\/\//u, '').replace(/[/.,;:!?]+$/u, '')] }))
  each(MOMENT, (match) => {
    const [, year, month, one, hour, minute] = match
    day(match, [[year, month!, one!]])
    facts.push({ kind: 'time', text: `${hour}:${minute}`, start: match.index, end: match.index + match[0].length, readings: [`${hour}:${minute}`], unit: null })
  })
  each(ISO_DAY, (match) => day(match, [[match[1], match[2]!, match[3]!]]))
  each(EAST_DAY, (match) => day(match, [[match[1], match[2]!, match[3]!]]))
  each(DOTTED, (match) => {
    const [, a, sign, b, year] = match
    // with strokes, a part of the world writes the month first
    day(match, sign === '.' ? [[yearOf(year), b!, a!]] : [[yearOf(year), b!, a!], [yearOf(year), a!, b!]])
    if (sign === '.') dayBefore(match, yearOf(year), Number(b))
  })
  each(DOTTED_SHORT, (match) => {
    const isMoney = (/(\p{L}{3}|[€$£¥])[\s\u00a0]?$/u.exec(text.slice(Math.max(0, match.index - 6), match.index))?.[1] ?? '') || (/^[\s\u00a0]?(\p{L}{3}|[€$£¥])/u.exec(text.slice(match.index + match[0].length))?.[1] ?? '')
    if (match[2]!.length === 2 && unitOf(isMoney) !== null) return
    day(match, [[undefined, match[2]!, match[1]!]])
    const last = facts.at(-1)
    if (last?.start === match.index && match[2]!.length === 2 && !/\s/u.test(match[0])) last.or = { kind: 'number', readings: readingsOf(match[0].slice(0, -1)), unit: null }
  })
  each(DAY_MONTH, (match) => {
    const month = MONTHS.get(plainMonth(match[2]!))!
    day(match, [[match[3], month, match[1]!]])
    dayBefore(match, match[3], month)
  })
  each(MONTH_DAY, (match) => {
    const month = MONTHS.get(plainMonth(match[1]!))!
    const behind = match.index + match[0].length
    const [said, last, year] = match[3] === undefined ? (TO_DAY.exec(text.slice(behind, behind + 24)) ?? []) : []
    day(match, [[match[3] ?? year, month, match[2]!]])
    if (last !== undefined && isDay(month, Number(last))) take({ index: behind + said!.indexOf(last), 0: last }, { kind: 'date', readings: [`${two(month)}-${two(Number(last))}`], ...(year !== undefined && { year }) })
    if (last !== undefined) taken.fill(1, behind, behind + said!.length)
  })
  each(MONTH_YEAR, (match) => take(match, { kind: 'date', readings: [two(MONTHS.get(plainMonth(match[1]!))!)], year: match[2]! }))
  const clock = (match: RegExpExecArray, hour: string, minute: string, half: string | undefined): void => {
    const pm = half === undefined ? null : /^p/iu.test(half)
    const at = pm === null ? Number(hour) : (Number(hour) % 12) + (pm ? 12 : 0)
    if (at < 24 && Number(minute) < 60) take(match, { kind: 'time', readings: [`${two(at)}:${minute}`] })
  }
  each(CLOCK, (match) => {
    // "14.30" alone is a number, and a time only with "Uhr"
    if (match[0].includes('.') && match[3] === undefined && match[4] === undefined) return
    clock(match, match[1]!, match[2]!, match[3])
  })
  each(HOURS, (match) => clock(match, match[1]!, '00', match[2]))
  each(IBAN, (match) => {
    if (/\d/u.test(match[0].slice(4))) take(match, { kind: 'code', readings: [plainCode(match[0])] })
  })
  each(PHONE, (match) => {
    const digits = match[0].replace(/\D/gu, '').replace(/^00/u, '')
    if (digits.length < 7 || digits.length > 15) return
    const isNational = match[0].startsWith('0') && !match[0].startsWith('00')
    // nobody says how long the number of the country is
    take(match, { kind: 'code', readings: [digits], inland: isNational ? [digits] : [1, 2, 3].map((length) => `0${digits.slice(length)}`) })
  })
  const number = (match: { index: number; 0: string }, digits: string, glued: string | null): void => {
    const before = /(\p{L}+|[€$£¥₹])[\s\u00a0]?-?$/u.exec(text.slice(Math.max(0, match.index - 12), match.index))?.[1] ?? ''
    const rest = text.slice(match.index + match[0].length, match.index + match[0].length + 48)
    // "2 working days"
    const further = glued === null ? (/^[\s\u00a0]\p{Ll}{3,}[\s\u00a0](\p{L}{3,})/u.exec(rest)?.[1] ?? '') : ''
    const behind = /^[\s\u00a0-]?([円元日天]|\p{L}+\$?|[€$£¥₹%]|°C|m²)/u.exec(rest)
    // `days: 45` in data and in a table. "min: 5" is the least of something
    const named = /(\p{L}{3,})\)?:[\s\u00a0]?$/u.exec(text.slice(Math.max(0, match.index - 24), match.index))?.[1] ?? ''
    const [next, many] = [glued ?? behind?.[1] ?? '', TIMES.find(([word]) => word.test(glued ?? behind?.[1] ?? ''))?.[1]]
    const after = many === undefined ? '' : /^[\s\u00a0]?(\p{L}+|[€$£¥₹%])/u.exec(glued === null ? rest.replace(/^[\s\u00a0-]?\p{L}+\.?/u, '') : rest)?.[1] ?? ''
    const unit = unitOf(many === undefined ? next : after) ?? (/^[A-Z]{3}$|^[€$£¥₹]$/u.test(before) ? unitOf(before) : unitOf(further) ?? (/^(?:min|sec|second|std)$/iu.test(named) ? null : unitOf(named)))
    const readings = readingsOf(digits)
    const groups = digits.split(/[ \u00a0]/u)
    take(match, { kind: 'number', readings: many === undefined ? readings : readings.map((one) => plainNumber(Number(one) * many)), unit, ...(groups.length > 1 && { groups: groups.flatMap(readingsOf) }) })
  }
  each(CODE, (match) => {
    const [, digits, word] = WITH_WORD.exec(match[0]) ?? []
    if (digits !== undefined && (ORDINAL.test(word!) || word!.length > 2 || unitOf(word!) !== null || TIMES.some(([many]) => many.test(word!)))) return number(match, digits, word!)
    if (/^\d+-\d+$/u.test(match[0])) {
      // "2-3 days" says two numbers. A number of an order with such a line has more digits
      const [a, b] = match[0].split('-') as [string, string]
      if (a.length < 4 && b.length < 4) return
    }
    take(match, { kind: 'code', readings: [plainCode(match[0])] })
  })
  each(NUMBER, (match) => number(match, match[1]!, null))
  each(WORD_NUMBER, (match) => {
    const rest = text.slice(match.index + match[0].length, match.index + match[0].length + 60)
    const behind = /^[\s-](?:\p{L}+\s)?(\p{L}+)/u.exec(rest)
    const beside = /^[\s-](\p{L}+)/u.exec(rest)
    take(match, { kind: 'number', readings: [String(WORD_NUMBERS.get(match[1]!.toLowerCase()))], unit: unitOf(beside?.[1] ?? '') ?? unitOf(behind?.[1] ?? ''), isWord: true })
  })
  if (hasNames) for (const one of namesIn(text)) if (isFree(one.start, one.end)) facts.push(one)
  return facts.sort((a, b) => a.start - b.start)
}

/** Whether these digits are a year and stand alone: nobody would write "in 2,026". */
export const isYear = ({ kind, readings, unit }: Pick<Fact, 'kind' | 'readings' | 'unit'>): boolean => kind === 'number' && unit === null && readings.length === 1 && /^\d{4}$/u.test(readings[0]!) && Number(readings[0]) >= YEAR_LEAST && Number(readings[0]) < 2200

// --- Names ----------------------------------------------------------------------------------------------------------------------------------

const PART = "(?!(?:Dr|Prof)(?![\\p{L}]))\\p{Lu}[\\p{L}\\p{M}'’-]{1,60}"
/** Behind these stands the name of a person, in whatever language. */
const TITLED = new RegExp(`${BEFORE}(?:Mrs?|Ms|Miss|Dr|Prof|Herrn?|Frau|Mme|Mlle|Monsieur|Madame|Señora?|Sra?|Signora?|Sig|Sig\\.ra|Dhr|Mevr|Mevrouw|Pani?)\\.?[\\s\\u00a0](?:(?:Dr|Prof)\\.?\\s){0,2}((?:(?:von|van|de|der|den|zu|da|di|del|la|le)\\s){0,2}${PART}(?:[\\s\\u00a0](?:(?:von|van|de|der|den|zu|da|di|del|la|le)\\s){0,2}${PART}){0,3})`, 'gu')
const COMPANY = new RegExp(`${BEFORE}((?:[\\p{Lu}\\d][\\p{L}\\p{N}&'’.-]{0,60}\\s){1,4})(?:&\\sCo\\.?\\s)?(?:GmbH|AG|KG|SE|OHG|UG|Ltd|Limited|Inc|LLC|plc|PLC|Corp|S\\.?A\\.?|SARL|SAS|S\\.?L\\.?|S\\.?p\\.?A\\.?|B\\.?V\\.?|N\\.?V\\.?|Oy|AB|ApS)${BEHIND}`, 'gu')

/** Without accents and in small letters: "Müller" and "Mueller" are one. */
export const plainName = (word: string): string => word.toLowerCase().replace(/[äöüß]/gu, (letter) => ({ ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' })[letter]!).normalize('NFD').replace(/\p{M}/gu, '').replace(/['’](?:s)?$/u, '')

/** The names that something in the text says to be names. Others, a program can only suspect: in German each noun has a capital letter. */
function namesIn(text: string): Fact[] {
  const found: Fact[] = []
  const add = (match: RegExpExecArray, name: string): void => {
    const start = match.index + match[0].indexOf(name)
    const said = name.trimEnd()
    if (found.every((one) => start + said.length <= one.start || start >= one.end)) found.push({ kind: 'name', text: said, start, end: start + said.length, readings: said.split(/[\s\u00a0-]+/u).filter((part) => /^\p{Lu}/u.test(part)).map(plainName), unit: null })
  }
  for (const match of text.matchAll(COMPANY)) add(match, match[1]!)
  for (const match of text.matchAll(TITLED)) add(match, match[1]!)
  return found
}
