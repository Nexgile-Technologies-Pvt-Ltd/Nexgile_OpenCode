/** Whether words of a company say something: a number in digits or in a word, the value of a state, or a currency (DRF-2). Only then may a formula hold it. */
import { standsIn } from '../../papers/stems.ts'

const COUNT_WORDS: Readonly<Record<string, number>> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fourteen: 14, fifteen: 15, twenty: 20, thirty: 30, sixty: 60, ninety: 90, half: 0.5,
  ein: 1, eine: 1, einem: 1, einer: 1, eines: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, zwölf: 12, vierzehn: 14, fünfzehn: 15, zwanzig: 20, dreißig: 30, sechzig: 60, neunzig: 90,
}
/** A time in days, as people count it. */
const DAYS: ReadonlyArray<readonly [RegExp, readonly number[]]> = [
  [/^(?:week|weeks|woche|wochen)$/, [7]], [/^(?:fortnight|fortnights)$/, [14]], [/^(?:month|months|monat|monate|monaten|monats)$/, [30, 31]], [/^(?:quarter|quarters|quartal|quartale|quartalen)$/, [90, 91, 92]], [/^(?:year|years|jahr|jahre|jahren|jahres)$/, [365, 366]],
]
const CURRENCY_WORDS: Readonly<Record<string, string>> = {
  EUR: 'euro|euros|€', USD: 'dollar|dollars|us$', GBP: 'pound|pounds|pfund|£', CHF: 'franken|francs|sfr', JPY: 'yen|¥', CNY: 'yuan|renminbi', INR: 'rupee|rupees|₹', PLN: 'zloty|złoty', SEK: 'kronor|kronen', DKK: 'kroner', CZK: 'koruna|kronen', TRY: 'lira', BRL: 'reais',
}

export interface Evidence {
  /** `ofDays`: it is compared with a number of days, and then "three months" says 90 too. "The first of these 90 days" makes it one more or less. */
  hasNumber(value: number, ofDays?: boolean): boolean
  hasText(value: string): boolean
  hasCurrency(code: string): boolean
}

export function evidenceOf(texts: readonly string[]): Evidence {
  const all = texts.filter((one) => one !== '')
  const [numbers, days] = [new Set<number>(), new Set<number>()]
  for (const text of all) {
    const words = text.toLowerCase().match(/\d+(?:[.,]\d+)*|[\p{L}\p{M}]+/gu) ?? []
    words.forEach((word, at) => {
      const count = /^\d/.test(word) ? readNumber(word) : COUNT_WORDS[word] === undefined ? null : [COUNT_WORDS[word]!]
      for (const one of count ?? []) numbers.add(one)
      const unit = DAYS.find(([name]) => name.test(word))?.[1]
      const before = at === 0 ? undefined : words[at - 1]!
      // "more than a month ago" has no number before it
      const times = before === undefined ? [1] : /^\d/.test(before) ? readNumber(before) : [COUNT_WORDS[before] ?? 1]
      for (const length of unit ?? []) for (const one of times) days.add(length * one)
    })
  }
  return {
    hasNumber: (value, ofDays = false) => numbers.has(value) || (ofDays && [value, value - 1, value + 1].some((one) => numbers.has(one) || days.has(one))),
    hasText: (value) => value.trim() === '' || all.some((text) => standsIn(text, value)),
    hasCurrency: (code) => all.some((text) => standsIn(text, code) || (CURRENCY_WORDS[code] ?? '').split('|').some((word) => word !== '' && standsIn(text, word))),
  }
}
/** "Within 5 days", "innerhalb von 5 Tagen", "a week": a time is named there, however long it is. */
export function saysDays(texts: readonly string[]): boolean {
  return texts.some((text) => (text.toLowerCase().match(/\d+(?:[.,]\d+)*|[\p{L}\p{M}]+/gu) ?? []).some((word, at, words) => DAYS.some(([name]) => name.test(word)) || (/^(?:days?|tage?n?)$/.test(word) && at > 0 && (/^\d/.test(words[at - 1]!) || COUNT_WORDS[words[at - 1]!] !== undefined))))
}
/** "The day on which we count is the first of these 90 days": that day is one of the 90, whatever "at most 90 days old" says before it. */
export function countsFirstDay(texts: readonly string[], days: number): boolean {
  const first = new RegExp(`(?<!\\p{L})(?:first|erste[nmrs]?|premier|primero?|primeiro|primo|eerste)(?!\\p{L})[^.;\\d]{0,30}${days}(?![\\d.,]*\\d)`, 'iu')
  return texts.some((text) => first.test(text))
}
/** A currency is named there, whichever it is. */
export function saysCurrency(texts: readonly string[]): boolean { const said = evidenceOf(texts); return Object.keys(CURRENCY_WORDS).some((code) => said.hasCurrency(code)) }
const RATE = /(?<!\p{L})(?:rates?|\p{L}*kurs(?:e|es)?|\p{L}*koers|taux|cambio|tasso)(?!\p{L})/iu
/** What a sentence about currencies says of the rate: "… with the rate [of the month in which the order was placed]". Null: it says nothing of one. */
export function saidOfRate(text: string): string | null {
  const at = RATE.exec(text)
  // a table of the days or months is no thing whose day is meant
  return at && saysCurrency([text]) ? (text.slice(at.index + at[0].length).split(/[.;]\s/)[0] ?? '').replace(/\p{L}+/gu, (word) => (/^(?:days?|dates?|tage?s?|datums?)$/i.test(word) || DAYS.some(([name]) => name.test(word.toLowerCase())) ? '' : word)) : null
}
/** "1,000" is a thousand in one language and one in another, and both are what somebody wrote. */
function readNumber(text: string): number[] {
  const plain = [text.replaceAll(',', ''), text.replaceAll('.', '').replace(',', '.')].map(Number).filter(Number.isFinite)
  return [...new Set(plain)]
}
