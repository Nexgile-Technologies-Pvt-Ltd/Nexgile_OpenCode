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
  /** "It costs 22.06." and "The factor is 1.5." can also be a day. And "1 hour 30 minutes" are 90 of them. */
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
  ['l', 'l liter liters litre litres litern'], ['ml', 'ml'], ['cl', 'cl'], ['kWh', 'kwh'], ['W', 'w watt'], ['V', 'v volt'], ['°C', '°c'],
  ['inch', 'inch inches zoll'], ['foot', 'ft foot feet'], ['mile', 'mile miles meilen'],
  ['MB', 'mb'], ['GB', 'gb'], ['TB', 'tb'], ['piece', 'pieces piece pcs stück stk pièces piezas pezzi stuks'],
]
const UNITS = new Map(UNIT_WORDS.flatMap(([unit, words]) => words.split(' ').map((word) => [word, unit] as const)))
/** What a word behind a number, or before it, measures. */
export const unitOf = (word: string): string | null => UNITS.get(word.toLowerCase().replace(/\.$/u, '')) ?? null
export const isCurrency = (unit: string | null): boolean => unit !== null && /^[A-Z]{3}$/u.test(unit)
/** So many of the next one are one of it: "24 hours" is a day. Months and years have no number of days that holds for each. */
const SAME: Readonly<Record<string, readonly [string, number]>> = { hour: ['day', 24], day: ['week', 7], month: ['year', 12], cent: ['EUR', 100], minute: ['hour', 60], g: ['kg', 1000], m: ['km', 1000], ml: ['l', 1000], mm: ['cm', 10], cm: ['m', 100], MB: ['GB', 1000], GB: ['TB', 1000], kg: ['t', 1000], mg: ['g', 1000], cl: ['l', 100], second: ['minute', 60] }

/** "€2.5m" and "$3B": elsewhere, these are a length and nothing. */
const TIMES_OF_MONEY: Readonly<Record<string, number>> = { m: 1e6, b: 1e9 }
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

/** What stands in a longer one, such as "one hundred and twenty-nine" and "vingt et un". */
const PARTS = new Map<string, number>([...WORD_NUMBERS, ['cent', 100], ['mil', 1e3]])
for (const [words, value] of [['a an one ein eine un une uno una', 1], ['cents', 100], ['thousand tausend mille mila duizend', 1e3], ['million millions millionen', 1e6]] as const)
  for (const word of words.split(' ')) PARTS.set(word, value)
const PART_OF_NUMBER = `(?:${[...PARTS.keys()].sort((a, b) => b.length - a.length).join('|')})`

/** Numbers, one behind the other, with "and", "et" or "y" between them. Null: they are several numbers, such as in "between twenty and thirty". */
export function sumOf(words: readonly string[]): number | null {
  let [sum, part, before, most, joined] = [0, 0, 0, Infinity, '']
  for (const word of words) {
    const value = PARTS.get(word)
    if (value === undefined) {
      joined = word
      continue
    }
    // "a hundred and five", and "treinta y dos"
    if (joined === 'and' ? before < 100 : joined !== '' && !(before >= 20 && before < 100 && value < 12)) return null
    if (value >= 1e3) {
      if (value >= most || (part === 0 && before !== 0)) return null
      sum += Math.max(part, 1) * value
      ;[part, most] = [0, value]
    } else if (value === 100) {
      if (part >= 20 || (part === 0 && before !== 0 && before < 1e3)) return null
      part = Math.max(part, 1) * 100
    } else if (part % 100 === 0 || (part % 100 >= 20 && part % 10 === 0 && value < 12 && before < 100)) part += value
    else return null
    ;[before, joined] = [value, '']
  }
  return joined === '' ? sum + part : null
}

const ONES = 'ein zwei drei vier fünf sechs sieben acht neun'.split(' ')
const TENS = 'zwanzig dreißig vierzig fünfzig sechzig siebzig achtzig neunzig'.split(' ')
/** In German a long number is one word: "zweitausendfünfhundert", "einundzwanzig". */
const ONE_WORD = /(?<![\p{L}\p{N}])(?=\p{L}{0,50}(?:hundert|tausend|und(?:zwan|drei|vier|fünf|sech|sieb|acht|neun)))\p{L}{4,80}(?![\p{L}\p{N}])/giu
/** Null: it is another word, such as "Hunderte" or "jahrhundertelang". */
export function numberOfWord(word: string): number | null {
  const small = (text: string): number | null => {
    const one = ONES.indexOf(text.replace(/^eins$/u, 'ein')) + 1
    if (one > 0) return one
    const [, first = '', tens = ''] = /^(.+?)und(.+)$/u.exec(text) ?? []
    const [ones, ten] = [ONES.indexOf(first) + 1, TENS.indexOf(tens) + 2]
    return first === '' ? (WORD_NUMBERS.get(text) ?? null) : ones > 0 && ten > 1 ? ones + ten * 10 : null
  }
  const above = (text: string, sign: string, times: number, most: number, before: (text: string) => number | null, behind: (text: string) => number | null): number | null => {
    const at = text.indexOf(sign)
    if (at < 0) return behind(text)
    const many = at === 0 ? 1 : before(text.slice(0, at))
    const rest = text.slice(at + sign.length).replace(/^und/u, '')
    const more = rest === '' ? 0 : behind(rest)
    return many === null || many >= most || more === null ? null : many * times + more
  }
  const middle = (text: string): number | null => above(text, 'hundert', 100, 20, small, small)
  return above(word.toLowerCase().replace(/ssig/u, 'ßig'), 'tausend', 1000, 1000, middle, middle)
}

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
export const MONTH_NAMES = [...MONTHS.keys()].sort((a, b) => b.length - a.length).join('|')
export const monthOf = (name: string): number | undefined => MONTHS.get(plainMonth(name))
const MONTH_FIRST = new RegExp(`^\\s*(?:${MONTH_NAMES})(?![\\p{L}\\p{N}])`, 'iu')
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
const DIGITS = "\\d{1,2}(?:,\\d{2}){1,6},\\d{3}(?!\\d)(?:\\.\\d{1,6})?|\\d{1,3}(?:[.,'’\\u00a0\\u202f ]\\d{3}){1,12}(?![\\d])(?:[.,]\\d{1,6})?|\\d+(?:[.,]\\d+)?"
/** The sign of a hidden day can have another day behind it, which is no day of the text. */
const SIGN = /\[[\p{L} _-]{1,60} \d{1,6}(?:\.\d{1,4})?(?: [a-z]{5}(?:(?<=\[date \S{1,13} [a-z]{5}) [^[\]\n]{1,60})?)?\]|\[sources?[ \t]+[^\]\n]{1,300}\]/giu
/** "acme.example/returns" with nothing before it. "it", "at" and "es" are words, too: "Bezahlt.es" is a mistake and no address. */
const HOST = /(?<![\p{L}\p{N}@._/-])(?:[\p{L}\p{N}-]{1,63}\.){1,5}(?:com|org|net|eu|de|ch|fr|nl|pl|uk|io|app|dev|info|biz|shop|gov|edu|example|test)(?![\p{L}\p{N}-]|\.[\p{L}\p{N}])(?:\/[^\s<>"')\]]*)?/gu
const URL_OR_MAIL = /\b(?:https?:\/\/|www\.)[^\s<>"')\]]+|(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]{1,64}@[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){1,8}/giu
const MOMENT = /(?<!\d)(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?/gu
const ISO_DAY = /(?<![\d-])(\d{4})-(\d{1,2})-(\d{1,2})(?![\d-])/gu
/** "2026-05" and "05/2026" are a month, and can also be the number of something. */
const MONTH_IN_NUMBERS = /(?<![\p{L}\p{N}/_.-])(?:(\d{4})-(0[1-9]|1[0-2])|(0[1-9]|1[0-2])\/(\d{4}))(?![\p{L}\p{N}/_-]|\.\d)/gu
const DOTTED = /(?<![\d.,])(\d{1,2})([./-])\s?(\d{1,2})\2\s?(\d{4}|\d{2})(?![\d]|[./-]\d)/gu
const DOTTED_SHORT = /(?<![\p{L}\d.,])(\d{1,2})\.\s?(\d{1,2})\.(?!\s?\d)/gu
const DAY_MONTH = new RegExp(`${BEFORE}(\\d{1,2})(?:\\.|st|nd|rd|th|er|º|ª|°)?\\s?(?:of\\s|de\\s|de\\sel\\s)?\\s?(${MONTH_NAMES})${BEHIND}\\.?(?:,?\\s(?:de\\s|del\\s)?(\\d{4})(?!\\d))?`, 'giu')
const MONTH_DAY = new RegExp(`${BEFORE}(${MONTH_NAMES})\\.?\\s(\\d{1,2})(?:st|nd|rd|th)?(?![\\d.,:]\\d|\\d|%)(?:,?\\s(\\d{4})(?!\\d))?`, 'giu')
const MONTH_YEAR = new RegExp(`${BEFORE}(${MONTH_NAMES})\\.?\\s(?:de\\s|del\\s)?(\\d{4})(?!\\d)`, 'giu')
/** With the number of its country, or with a zero and a gap: whoever writes it puts signs where they like. */
const PHONE = /(?<![\p{L}\p{N}+])(?:(?:\+|00)\d{1,3}|0\d{1,5}(?=[\s/()-]))(?:[ \u00a0/().-]{0,3}\d{1,18}(?!\d)){1,7}(?![\p{L}\p{N}])/gu
const EAST_DAY = /(\d{4})年(\d{1,2})月(\d{1,2})日/gu
const CLOCK = /(?<![\d:.,])(\d{1,2})[:.](\d{2})(?::(\d{2}))?(?:\s?(a\.?m\.?|p\.?m\.?)(?![\p{L}])|\s(uhr|h|heures)(?![\p{L}]))?(?![\d:])/giu
const HOURS = /(?<![\d:.,])(\d{1,2})(?:\s?(a\.?m\.?|p\.?m\.?)|\s(uhr|o'clock|o’clock))(?![\p{L}])/giu
const LONGEST_CODE = 60
/** Letters and digits together, or groups of them with a line or a stroke in between: `INV-2026-001`, `A4711`, `2026/118`. "50/month" of "€12.50/month" is none. */
const CODE = new RegExp(`(?<![${LETTER}\\p{N}])(?!(?<=\\d[.,])\\d)(?=[${LETTER}\\p{N}/_-]{0,${LONGEST_CODE}}\\d)(?:(?=[\\p{N}/_-]{0,${LONGEST_CODE}}[${LETTER}])|(?=\\d{1,${LONGEST_CODE}}[-/_]\\d))[${LETTER}\\p{N}]{1,${LONGEST_CODE}}(?:[-/_][${LETTER}\\p{N}]{1,${LONGEST_CODE}}){0,${LONGEST_CODE}}(?![${LETTER}\\p{N}])`, 'gu')
const IBAN = /(?<![\p{L}\p{N}])[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?(?![\p{L}\p{N}])/gu
/** "10.0.0.12", "3.2.1": an address of a computer, a version or a section, and no number. */
const DOTS = /(?<![\p{L}\p{N}.,])\d{1,9}(?:\.\d{1,9}){2,8}(?![\p{N}])(?!\.\d)/gu
/** "v2.10.1", "B2.5": letters right before digits with a point in them. */
const LETTERS_AT_DOTS = /(?<![\p{L}\p{N}])(\p{L}{1,12})(\d{1,9}(?:\.\d{1,9}){0,8})(?![\p{L}\p{N}])(?!\.\d)/gu
/** "129.00EUR", "2.5kg", "1,5-fach": the word stands right behind the digits. One without a point or a comma, such as "50kg", is found among the codes. */
const NUMBER_AT_WORD = new RegExp(`(?<![${LETTER}\\p{N}])(?<![\\d][.,])(?=[\\d ]{1,12}[.,'’\\u00a0\\u202f])(${DIGITS})-?(\\p{L}{1,30})(?![\\p{L}\\p{N}])`, 'gu')
/** "EUR129.00" */
const CURRENCY_AT_NUMBER = new RegExp(`(?<![\\p{L}\\p{N}])([A-Z]{3})(${DIGITS})(\\p{L}{1,30})?(?![\\p{L}\\p{N}])`, 'gu')
const NUMBER = new RegExp(`(?<![${LETTER}\\p{N}])(?<![\\d][.,])(${DIGITS})(?![\\d])`, 'gu')
const WORD_NUMBER = new RegExp(`${BEFORE}(${[...WORD_NUMBERS.keys()].sort((a, b) => b.length - a.length).join('|')})${BEHIND}`, 'giu')
const WORD_NUMBERS_TOGETHER = new RegExp(`${BEFORE}${PART_OF_NUMBER}(?:[\\s-](?:(?:and|et|y)[\\s-])?${PART_OF_NUMBER}){1,12}${BEHIND}`, 'giu')

/** "14-Tage-Frist", "a 30-day-long wait", "INV-4711-Rechnung", "A4-Papier": words are joined to it, as they are in German. */
const WITH_WORDS = /^(.*\d\p{Lu}{0,2})((?:-\p{Lu}\p{Ll}{2,40}){1,6})$/u
const UNIT_AND_WORDS = /^(\d+)-(\p{L}{1,30})(?:-\p{L}{1,40}){1,6}$/u
/** "14h30" is an hour of the day in French, and "1h30" a time that something takes. */
const HOURS_AT_MINUTES = /^(\d{1,2})h([0-5]\d)$/iu
/** "30-day", "14tägig", "2nd", "500EUR", "50kg": a number with a word at it, and no code. */
const WITH_WORD = /^(\d+(?:[.,]\d+)?)-?(\p{L}+)$/u
/** "12/month", "100/kg" and "8h/day": so much for each of them. */
const FOR_EACH = /^(\d+)(\p{L}*)\/(\p{L}+)$/u
const ORDINAL = /^(?:st|nd|rd|th|er|ère|e|ème|te|ten|ter|tes|º|ª)$/iu

/** "1 hour and 30 minutes" */
const BESIDE = /^[.,]?[\s\u00a0]*(?:(?:and|und|et|y|e|en)[\s\u00a0])?$/iu
const PARTS_OF_TIME: Readonly<Record<string, readonly [string, number]>> = { hour: ['minute', 60], minute: ['second', 60], day: ['hour', 24], week: ['day', 7], year: ['month', 12] }

const two = (value: string | number): string => String(value).padStart(2, '0')
const isDay = (month: number, day: number): boolean => month >= 1 && month <= 12 && day >= 1 && day <= 31
const yearOf = (text: string | undefined): string | undefined => (text === undefined ? undefined : text.length === 2 ? `20${text}` : text)
const plainAddress = (text: string): string => text.toLowerCase().replace(/^https?:\/\//u, '').replace(/^www\./u, '').replace(/(?<![/.,;:!?])[/.,;:!?]+$/u, '')
/** In capitals and without what people put between the groups. */
const plainCode = (text: string): string => text.toUpperCase().replace(/[-_/.\s]/gu, '')
const plainNumber = (value: number): string => (Number.isInteger(value) ? String(value) : value.toFixed(6).replace(/0+$/u, '').replace(/\.$/u, ''))

/** What these digits can mean. "1,500" is a thousand and a half to some, and 1.5 to others. */
export function readingsOf(digits: string): string[] {
  const text = digits.replace(/['’\u00a0\u202f ]/gu, '')
  const add = (whole: string, part = ''): string => {
    const left = whole.replace(/^0+(?=\d)/u, '')
    const right = part.replace(/(?<!0)0+$/u, '')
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

const DIGIT = /^\p{Nd}$/u
/** Of a digit of another script. In each of them ten stand one behind the other, from 0 on. */
function valueOf(digit: string): string {
  let before = 0
  while (DIGIT.test(String.fromCharCode(digit.charCodeAt(0) - before - 1))) before++
  return String(before % 10)
}
/** "٣٠", "४०" and "１２９" as "30", "40" and "129", with every sign at its place. */
export const withOurDigits = (text: string): string =>
  !/(?![0-9])\p{Nd}/u.test(text) ? text : text.replace(/(?![0-9])[\u0080-\uffff]/gu, (sign) => (DIGIT.test(sign) ? valueOf(sign) : sign)).replace(/(?<=\d)[．٫](?=\d)/gu, '.').replace(/(?<=\d)[，٬](?=\d)/gu, ',').replace(/[％٪]/gu, '%')

/** With the same in other units: "24 hours", "1 day" and 86400 seconds. */
export function sameIn(reading: string, unit: string | null): ReadonlyArray<readonly [string, string | null]> {
  const all: Array<readonly [string, string | null]> = [[reading, unit]]
  if (unit === null) return all
  let [value, up] = [Number(reading), SAME[unit]]
  while (up) {
    value /= up[1]
    all.push([plainNumber(value), up[0]])
    up = SAME[up[0]]
  }
  const down = (large: string, many: number): void => {
    for (const [small, [one, times]] of Object.entries(SAME)) if (one === large) {
      all.push([plainNumber(many * times), small])
      down(small, many * times)
    }
  }
  down(unit, Number(reading))
  return all
}

export interface FactOptions {
  /** The names, too: whoever only wants to know what a source says needs none. */
  hasNames?: boolean
}

export function factsIn(written: string, { hasNames = true }: FactOptions = {}): Fact[] {
  const text = withOurDigits(written)
  const facts: Fact[] = []
  const taken = new Uint8Array(text.length)
  const isFree = (start: number, end: number): boolean => !taken.subarray(start, end).includes(1)
  const take = (match: RegExpMatchArray | { index: number; 0: string }, fact: Pick<Fact, 'kind' | 'readings'> & Partial<Fact>): void => {
    const start = match.index!
    const said = match[0].replace(/(?<![\s.,;:])[\s.,;:]+$/u, '')
    taken.fill(1, start, start + match[0].length)
    facts.push({ unit: null, text: written.slice(start, start + said.length), start, end: start + said.length, ...fact })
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

  // most texts name no month and no number in words, and to look for each of them takes longer than everything else
  const words = text.toLowerCase().match(/\p{L}{3,}/gu) ?? []
  const hasMonth = words.some((word) => MONTHS.has(word))
  const hasNumberWord = words.some((word) => (PARTS.get(word) ?? 1) > 1)
  each(SIGN, (match) => void taken.fill(1, match.index, match.index + match[0].length))
  each(URL_OR_MAIL, (match) => take(match, { kind: 'address', readings: [plainAddress(match[0])] }))
  each(HOST, (match) => take(match, { kind: 'address', readings: [plainAddress(match[0])] }))
  each(MOMENT, (match) => {
    const [, year, month, one, ...parts] = match
    day(match, [[year, month!, one!]])
    const time = parts.slice(0, 3).filter(Boolean).join(':')
    facts.push({ kind: 'time', text: time, start: match.index, end: match.index + match[0].length, readings: [time], unit: null })
  })
  each(ISO_DAY, (match) => day(match, [[match[1], match[2]!, match[3]!]]))
  each(EAST_DAY, (match) => day(match, [[match[1], match[2]!, match[3]!]]))
  each(MONTH_IN_NUMBERS, (match) => take(match, { kind: 'date', readings: [match[2] ?? match[3]!], year: match[1] ?? match[4]!, or: { kind: 'code', readings: [plainCode(match[0])], unit: null } }))
  each(DOTTED, (match) => {
    const [, a, sign, b, year] = match
    // with strokes, a part of the world writes the month first
    day(match, sign === '.' ? [[yearOf(year), b!, a!]] : [[yearOf(year), b!, a!], [yearOf(year), a!, b!]])
    if (sign === '.') dayBefore(match, yearOf(year), Number(b))
  })
  each(DOTTED_SHORT, (match) => {
    const before = /(\p{L}{3}|[€$£¥])[\s\u00a0]?$/u.exec(text.slice(Math.max(0, match.index - 6), match.index))?.[1] ?? ''
    if (unitOf(before) !== null) return
    day(match, [[undefined, match[2]!, match[1]!]])
    const last = facts.at(-1)
    if (last?.start === match.index && !/\s/u.test(match[0])) last.or = { kind: 'number', readings: readingsOf(match[0].slice(0, -1)), unit: null }
  })
  if (hasMonth) {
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
  }
  const clock = (match: RegExpExecArray, hour: string, minute: string, half: string | undefined, second?: string): void => {
    const pm = half === undefined ? null : /^p/iu.test(half)
    const at = pm === null ? Number(hour) : (Number(hour) % 12) + (pm ? 12 : 0)
    if (at < 24 && Number(minute) < 60) take(match, { kind: 'time', readings: [[two(at), minute, ...(second === undefined ? [] : [second])].join(':')] })
  }
  each(CLOCK, (match) => {
    // "14.30" alone is a number, and a time only with "Uhr"
    if (match[0].includes('.') && match[4] === undefined && match[5] === undefined) return
    clock(match, match[1]!, match[2]!, match[4], match[3])
    // "1:30 h"
    const last = facts.at(-1)
    if (last?.start === match.index && /^(?:h|heures)$/iu.test(match[5] ?? '')) last.or = { kind: 'number', readings: [String(Number(match[1]) * 60 + Number(match[2]))], unit: 'minute' }
  })
  each(HOURS, (match) => {
    // "6 Uhr abends"
    const isLate = Number(match[1]) < 12 && /^\s(?:abends|nachmittags|am abend|am nachmittag|in the (?:evening|afternoon)|at night)(?!\p{L})/iu.test(text.slice(match.index + match[0].length, match.index + match[0].length + 20))
    clock(match, match[1]!, '00', match[2] ?? (isLate ? 'pm' : undefined))
  })
  each(IBAN, (match) => {
    if (/\d/u.test(match[0].slice(4))) take(match, { kind: 'code', readings: [plainCode(match[0])] })
  })
  each(PHONE, (match) => {
    const digits = match[0].replace(/\D/gu, '').replace(/^00/u, '')
    if (digits.length < 7 || digits.length > 15) return
    const isNational = match[0].startsWith('0') && !match[0].startsWith('00')
    // nobody says how long the number of the country is. None begins with a zero
    if (!isNational && digits.startsWith('0')) return take(match, { kind: 'code', readings: [`+${digits}`] })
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
    const next = glued ?? behind?.[1] ?? ''
    const isMoney = (glued !== null || !/^[\s\u00a0-]/u.test(rest)) && isCurrency(unitOf(before))
    const many = TIMES.find(([word]) => word.test(next))?.[1] ?? (isMoney ? TIMES_OF_MONEY[next.toLowerCase()] : undefined)
    const after = many === undefined ? '' : /^[\s\u00a0]?(\p{L}+|[€$£¥₹%])/u.exec(glued === null ? rest.replace(/^[\s\u00a0-]?\p{L}+\.?/u, '') : rest)?.[1] ?? ''
    const unit = unitOf(many === undefined ? next : after) ?? (/^[A-Z]{3}$|^[€$£¥₹]$/u.test(before) ? unitOf(before) : unitOf(further) ?? (/^(?:min|sec|second|std)$/iu.test(named) ? null : unitOf(named)))
    const readings = readingsOf(digits)
    const groups = digits.split(/[ \u00a0]/u)
    take(match, { kind: 'number', readings: many === undefined ? readings : readings.map((one) => plainNumber(Number(one) * many)), unit, ...(groups.length > 1 && { groups: groups.flatMap(readingsOf) }) })
  }
  each(DOTS, (match) => {
    // "1.234.567" is a number, and "99.99.2026" is no day and no code
    if (!/^\d{1,3}(?:\.\d{3})+$|^\d{1,2}\.\d{1,2}\.\d{4}$/u.test(match[0])) take(match, { kind: 'code', readings: [match[0]] })
  })
  each(CURRENCY_AT_NUMBER, (match) => {
    const [all, currency, digits, word] = match as unknown as [string, string, string, string | undefined]
    if (isCurrency(unitOf(currency))) number({ index: match.index + currency.length, 0: all.slice(currency.length) }, digits, word ?? null)
  })
  each(LETTERS_AT_DOTS, (match) => {
    const [, letters, digits] = match as unknown as [string, string, string]
    const isVersion = letters.toLowerCase() === 'v'
    const dots = digits.split('.').length - 1
    // "v2" is "version 2"
    if (isVersion && dots < 2) take(match, { kind: 'number', readings: readingsOf(digits) })
    else if (dots > 0) take(match, { kind: 'code', readings: [isVersion ? digits : letters.toUpperCase() + digits] })
  })
  each(NUMBER_AT_WORD, (match) => number(match, match[1]!, match[2]!))
  each(CODE, (said) => {
    const [, first, ofFirst] = UNIT_AND_WORDS.exec(said[0]) ?? []
    if (first !== undefined && unitOf(ofFirst!) !== null) return number({ index: said.index, 0: `${first}-${ofFirst}` }, first, ofFirst!)
    const match = { index: said.index, 0: WITH_WORDS.exec(said[0])?.[1] ?? said[0] }
    if (/^\d+$/u.test(match[0])) return number(match, match[0], null)
    const [, hour, minute] = HOURS_AT_MINUTES.exec(match[0]) ?? []
    if (hour !== undefined && Number(hour) < 24) return take(match, { kind: 'time', readings: [`${two(hour)}:${minute}`], or: { kind: 'number', readings: [String(Number(hour) * 60 + Number(minute))], unit: 'minute' } })
    const [, digits, word] = WITH_WORD.exec(match[0]) ?? []
    if (digits !== undefined && (ORDINAL.test(word!) || word!.length > 2 || unitOf(word!) !== null || TIMES.some(([many]) => many.test(word!)))) return number(match, digits, word!)
    const [, many, of, one] = FOR_EACH.exec(match[0]) ?? []
    if (many !== undefined && unitOf(of || one!) !== null) return number({ index: match.index, 0: many + of! }, many, of! || null)
    if (/^\d+-\d+$/u.test(match[0])) {
      // "2-3 days" says two numbers. A number of an order with such a line has more digits
      const [a, b] = match[0].split('-') as [string, string]
      if (a.length < 4 && b.length < 4) return
    }
    take(match, { kind: 'code', readings: [plainCode(match[0])] })
  })
  each(NUMBER, (match) => number(match, match[1]!, null))
  const wordNumber = (match: RegExpExecArray, value: number | null): void => {
    if (value === null) return
    const rest = text.slice(match.index + match[0].length, match.index + match[0].length + 60)
    const behind = /^[\s-](?:\p{L}+\s)?(\p{L}+)/u.exec(rest)
    const beside = /^[\s-](\p{L}+)/u.exec(rest)
    take(match, { kind: 'number', readings: [String(value)], unit: unitOf(beside?.[1] ?? '') ?? unitOf(behind?.[1] ?? ''), isWord: true })
  }
  each(ONE_WORD, (match) => wordNumber(match, numberOfWord(match[0])))
  if (hasNumberWord) {
    each(WORD_NUMBERS_TOGETHER, (match) => wordNumber(match, sumOf(match[0].toLowerCase().split(/[\s-]/u))))
    each(WORD_NUMBER, (match) => wordNumber(match, WORD_NUMBERS.get(match[1]!.toLowerCase())!))
  }
  facts.sort((a, b) => a.start - b.start)
  for (const [index, small] of facts.entries()) {
    const large = facts[index - 1]
    const [unit, times] = PARTS_OF_TIME[large?.unit ?? ''] ?? []
    if (large?.kind !== 'number' || small.kind !== 'number' || small.unit === null || small.unit !== unit || large.readings[0] === '0') continue
    // the unit of the first one stands between them
    if (!BESIDE.test(text.slice(large.end, small.start).replace(/^[\s\u00a0-]?\p{L}+/u, ''))) continue
    // "1 hour 75 minutes" is a mistake, and is not 75 minutes
    if (Number(small.readings[0]) >= times!) small.readings = small.readings.map((one) => `${large.readings[0]} and ${one}`)
    else large.or = small.or = { kind: 'number', readings: [plainNumber(Number(large.readings[0]) * times! + Number(small.readings[0]))], unit }
  }
  return hasNames ? [...facts, ...namesIn(text).filter((one) => isFree(one.start, one.end))].sort((a, b) => a.start - b.start) : facts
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
