/**
 * Numbers as people write them: "5k", "EUR 5.000,00", "2 Tsd. €", "five thousand euros", "fünfundzwanzigtausend", "10 %", "two weeks".
 *
 * A model says which number a rule has, and code looks it up here in the sentence of the document. A number that is not in the sentence
 * never gets into an expression.
 */

import { signAt } from '@nexgile/agent-spec/values'

export interface WrittenAmount {
  /** A plain decimal: "5000", "0.3", "-500". */
  value: string
  /** A currency (`EUR`), `percent`, a time (`days`), a measure (`kg`), or null when nothing stands beside the number. */
  unit: string | null
  /** The words of the document. */
  text: string
  from: number
  to: number
  /** "1.250" can be more than a thousand or a little more than one, and the language does not say it. */
  unsure?: true
  /** Only the word "a" or "ein" says that it is one. */
  article?: true
}

const CURRENCIES: Record<string, string> = {
  '€': 'EUR', eur: 'EUR', euro: 'EUR', euros: 'EUR', '£': 'GBP', gbp: 'GBP', pound: 'GBP', pounds: 'GBP', pfund: 'GBP', $: 'USD', 'us$': 'USD', usd: 'USD', dollar: 'USD', dollars: 'USD',
  chf: 'CHF', franken: 'CHF', 'fr.': 'CHF', sfr: 'CHF', pln: 'PLN', zł: 'PLN', zloty: 'PLN', złoty: 'PLN', czk: 'CZK', kč: 'CZK', sek: 'SEK', nok: 'NOK', dkk: 'DKK', huf: 'HUF', ron: 'RON', bgn: 'BGN',
  jpy: 'JPY', '¥': 'JPY', yen: 'JPY', cny: 'CNY', inr: 'INR', '₹': 'INR', rupees: 'INR', '₺': 'TRY', aed: 'AED', cad: 'CAD', aud: 'AUD', brl: 'BRL', mxn: 'MXN', sgd: 'SGD', zar: 'ZAR',
}
const TIMES: readonly (readonly [unit: string, words: RegExp])[] = [
  ['working_days', /(?:working|business|work)[ -]days?|arbeitstage?n?s?|werktage?n?s?|bankarbeitstage?n?s?/],
  ['days', /(?:calendar[ -])?days?|(?:kalender)?tage?n?s?/],
  ['weeks', /weeks?|wochen?/],
  ['months', /months?|monate?n?s?/],
  ['quarters', /quarters?|quartale?n?s?/],
  ['years', /years?|jahre?n?s?/],
  ['hours', /hours?|hrs?|stunden?|std\.?/],
  ['minutes', /minutes?|mins?|minuten?/],
]
const MEASURES: Record<string, string> = { '%': 'percent', percent: 'percent', 'per cent': 'percent', prozent: 'percent', 'v.h.': 'percent', kg: 'kg', kilograms: 'kg', kilogramm: 'kg', g: 'g', t: 't', tonnes: 't', tonnen: 't', km: 'km', kilometer: 'km', kilometers: 'km', kilometres: 'km', m: 'm', cm: 'cm', l: 'l', litres: 'l', liter: 'l', pieces: 'pieces', stück: 'pieces' }

/** Every unit that a rule can have beside a currency. */
export const UNITS: readonly string[] = [...new Set([...TIMES.map(([unit]) => unit), ...Object.values(MEASURES)])]

const SIZES: Record<string, number> = { k: 3, tsd: 3, 'tsd.': 3, tausend: 3, thousand: 3, mio: 6, 'mio.': 6, mill: 6, 'mill.': 6, million: 6, millions: 6, millionen: 6, mrd: 9, 'mrd.': 9, billion: 9, billions: 9, milliarde: 9, milliarden: 9 }

// ---------------------------------------------------------------- numbers in words

const SMALL_EN = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ')
const TENS_EN = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
const SMALL_DE = 'null ein zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn fünfzehn sechzehn siebzehn achtzehn neunzehn'.split(' ')
const TENS_DE = ['', '', 'zwanzig', 'dreißig', 'vierzig', 'fünfzig', 'sechzig', 'siebzig', 'achtzig', 'neunzig']

/** One English word, or a pair such as "forty-five". */
function englishWord(word: string): number | null {
  const small = SMALL_EN.indexOf(word)
  if (small !== -1) return small
  const [ten, one, more] = word.split('-')
  const tens = TENS_EN.indexOf(ten!)
  if (tens < 2 || more !== undefined) return null
  if (one === undefined) return tens * 10
  const ones = SMALL_EN.indexOf(one)
  return ones > 0 && ones < 10 ? tens * 10 + ones : null
}

/** "zweihundertfünfzigtausend" in one word. */
function germanWord(word: string): number | null {
  if (word === '') return null
  if (word === 'eins') return 1
  const small = SMALL_DE.indexOf(word)
  if (small !== -1) return small
  for (const [part, size] of [['tausend', 1000], ['hundert', 100]] as const) {
    const at = word.indexOf(part)
    if (at === -1) continue
    const before = at === 0 ? 1 : germanWord(word.slice(0, at))
    const rest = word.slice(at + part.length).replace(/^und/, '')
    const after = rest === '' ? 0 : germanWord(rest)
    return before === null || after === null || before >= 1000 || after >= size ? null : before * size + after
  }
  const tens = TENS_DE.indexOf(word.replace('ss', 'ß'))
  if (tens >= 2) return tens * 10
  const und = word.indexOf('und')
  if (und === -1) return null
  const [ones, ten] = [SMALL_DE.indexOf(word.slice(0, und)), TENS_DE.indexOf(word.slice(und + 3).replace('ss', 'ß'))]
  return ones > 0 && ones < 10 && ten >= 2 ? ten * 10 + ones : null
}

const HALVES: Record<string, string> = { half: '0.5', halbe: '0.5', halben: '0.5', halbes: '0.5', halber: '0.5', anderthalb: '1.5', eineinhalb: '1.5', zweieinhalb: '2.5', dreieinhalb: '3.5', viereinhalb: '4.5' }
const TIMES_OF: Record<string, string> = { twice: '2', thrice: '3', zweimal: '2', dreimal: '3', viermal: '4', fünfmal: '5' }
const ARTICLES = new Set(['a', 'an', 'ein', 'eine', 'einen', 'einem', 'einer', 'eines'])

interface Word { text: string; from: number; to: number }
const wordsOf = (text: string): Word[] => [...text.matchAll(/\p{L}+(?:-\p{L}+)*/gu)].map((match) => ({ text: match[0].toLowerCase(), from: match.index, to: match.index + match[0].length }))

/** Numbers that are written in words, with what they are worth. */
function spelled(text: string): { value: string; from: number; to: number; article?: true }[] {
  const found: { value: string; from: number; to: number; article?: true }[] = []
  const words = wordsOf(text)
  /** Only spaces, or the "and" of "two hundred and fifty", stand between two words of one number. */
  const joined = (left: Word, right: Word) => /^[ \u00A0\n]+$/.test(text.slice(left.to, right.from))
  for (let at = 0; at < words.length; at++) {
    const first = words[at]!
    const half = HALVES[first.text] ?? TIMES_OF[first.text]
    if (half !== undefined) {
      // "half a million", "eine halbe Million"
      const by = words[at + 1]?.text === 'a' ? 2 : 1
      const next = words[at + by]
      const size = next && joined(first, words[at + 1]!) && joined(words[at + by - 1]!, next) ? SIZES[next.text] : undefined
      if (size !== undefined) { found.push({ value: shift(half, size), from: first.from, to: next!.to }); at += by } else found.push({ value: half, from: first.from, to: first.to })
      continue
    }
    if (ARTICLES.has(first.text)) {
      const next = words[at + 1]
      // "a hundred", "eine Million"; "half a million" has its number already
      const big = next && joined(first, next) ? (next.text === 'hundred' || next.text === 'hundert' ? 2 : SIZES[next.text]) : undefined
      if (big !== undefined && next!.text !== 'k') { found.push({ value: shift('1', big), from: first.from, to: next!.to }); at++ } else found.push({ value: '1', from: first.from, to: first.to, article: true })
      continue
    }
    let total = 0
    let group = 0
    let end = -1
    let last = first
    for (let next = at; next < words.length; next++) {
      const word = words[next]!
      if (next > at && !joined(last, word)) break
      const value = englishWord(word.text) ?? germanWord(word.text)
      if (value !== null && (end === -1 || group % 100 === 0 || (group % 10 === 0 && group % 100 >= 20 && value < 10))) group += value
      else if (word.text === 'hundred' && end !== -1 && group > 0 && group < 100) group *= 100
      else if (['thousand', 'tausend'].includes(word.text) && end !== -1 && group > 0) { total += group * 1000; group = 0 }
      else if (['million', 'millionen'].includes(word.text) && end !== -1 && group > 0) { total += group * 1_000_000; group = 0 }
      else if (word.text === 'and' && end !== -1 && next + 1 < words.length && group % 100 === 0 && (total > 0 || group > 0) && englishWord(words[next + 1]!.text) !== null) { last = word; continue }
      else break
      end = next
      last = word
    }
    if (end === -1) continue
    found.push({ value: String(total + group), from: first.from, to: words[end]!.to })
    at = end
  }
  return found
}

// ---------------------------------------------------------------- numbers in digits

/** "5000.50" for one of the ways to write it, or null. */
function digits(written: string, language: 'de' | 'en' | null, isMoney: boolean): { value: string; unsure?: true } | null {
  const text = written.replace(/[\s\u00A0\u202F\u2009'’]/g, '')
  const signs = [...text].filter((sign) => sign === '.' || sign === ',')
  if (signs.length === 0) return { value: text }
  const last = signs.at(-1)!
  const [whole, rest] = [text.slice(0, text.lastIndexOf(last)), text.slice(text.lastIndexOf(last) + 1)]
  const groups = (part: string, sign: string) => { const all = part.split(sign); return all[0]!.length <= 3 && all.slice(1).every((group) => group.length === 3) }
  if (new Set(signs).size === 2) {
    const other = last === '.' ? ',' : '.'
    return groups(whole, other) && !whole.includes(last) ? { value: `${whole.replaceAll(other, '')}.${rest}` } : null
  }
  if (signs.length > 1) return groups(text, last) ? { value: text.replaceAll(last, '') } : null
  if (rest.length !== 3 || whole.length > 3 || whole === '0') return { value: `${whole}.${rest}` }
  // One sign and three digits. Nobody writes three digits behind the point of an amount
  if (isMoney) return { value: `${whole}${rest}` }
  if (language === null) return { value: `${whole}${rest}`, unsure: true }
  return { value: (language === 'de') === (last === '.') ? `${whole}${rest}` : `${whole}.${rest}` }
}

/** Without zeros that say nothing: "5000.00" and "05000" are "5000". */
export function plainNumber(value: string): string {
  const [whole, part = ''] = value.split('.')
  const rest = part.replace(/0+$/, '')
  return `${whole!.replace(/^0+(?=\d)/, '')}${rest === '' ? '' : `.${rest}`}`
}

/** A number times ten to the power of `by`. */
function shift(number: string, by: number): string {
  const value = number.replace(/^-/, '')
  if (value !== number) { const size = shift(value, by); return size === '0' ? size : `-${size}` }
  const [whole, part = ''] = value.split('.')
  const filled = part.padEnd(by, '0')
  return plainNumber(`${whole}${filled.slice(0, by)}.${filled.slice(by)}`)
}

const either = (words: Iterable<string>) => [...words].sort((a, b) => b.length - a.length).map((word) => word.replace(/[$.]/g, '\\$&')).join('|')
const MONEY = either(Object.keys(CURRENCIES))
const NUMBER = /\d{1,3}(?:[ \u00A0\u202F\u2009'’]\d{3})+(?:[.,]\d{1,2})?(?![\d])|\d+(?:[.,]\d+)*/g
const SIZE_AFTER = new RegExp(`^[ \\u00A0]?(${either(Object.keys(SIZES))})(?![\\p{L}\\d])`, 'iu')
/** "5 T€", "5m €", "5 TEUR", "5kEUR": a size and a currency in one. */
const SHORT_MONEY = /^[ \u00A0]?(k|t|m)[ \u00A0]?(€|£|\$|eur|gbp|usd|chf)(?!\p{L})/iu
const MONEY_AFTER = new RegExp(`^[ \\u00A0\\n]*(?:[,.]?[-–—]{1,2}[ \\u00A0]?)?(${MONEY})(?!\\p{L})`, 'iu')
const MONEY_BEFORE = new RegExp(`(?:^|[^\\p{L}])(?:(t|k)(?=€|eur))?(${MONEY})[ \\u00A0\\n]*$`, 'iu')
const MINUS_BEFORE = /[-−‑][ \u00A0]?$/u
const UNIT_AFTER: readonly (readonly [string, RegExp])[] = [
  ...TIMES.map(([unit, words]) => [unit, new RegExp(`^[\\s\\u00A0-]*(?:full |whole |volle[nr]? |ganze[nr]? )?(?:${words.source})(?!\\p{L})`, 'iu')] as const),
  ...Object.entries(MEASURES).map(([word, unit]) => [unit, new RegExp(`^[\\s\\u00A0]*${word.replace(/\./g, '\\$&')}(?!\\p{L})`, 'iu')] as const),
]

/** All numbers of a text, in their order. A number of a chapter or a date is one of them too, because only the rule can tell them apart. */
export function amountsIn(text: string, language: 'de' | 'en' | null = null): WrittenAmount[] {
  const found: WrittenAmount[] = []
  const add = (value: string, from: number, to: number, more: Pick<WrittenAmount, 'unsure' | 'article'>, size: number, unit: string | null) => {
    let end = to
    let own = unit
    if (own === null) for (const [name, words] of UNIT_AFTER) { const match = words.exec(text.slice(end, end + 40)); if (match) { own = name; end += match[0].length; break } }
    found.push({ value: shift(value, size), unit: own, text: text.slice(from, end), from, to: end, ...more })
  }
  for (const match of text.matchAll(NUMBER)) {
    let from = match.index
    if (/[\p{L}_]$/u.test(text.slice(Math.max(0, from - 1), from)) && !/(?:eur|usd|gbp|chf|k€)$/iu.test(text.slice(Math.max(0, from - 4), from))) continue
    let to = from + match[0].length
    // "below -500 euros" is another rule than "below 500 euros", and the minus can stand on either side of the currency
    const isBelow = signAt(text, from, to) === 'minus'
    if (isBelow) from -= MINUS_BEFORE.exec(text.slice(Math.max(0, from - 3), from))?.[0].length ?? 0
    const before = MONEY_BEFORE.exec(text.slice(Math.max(0, from - 12), from))
    let size = before?.[1] ? 3 : 0
    let currency = before ? CURRENCIES[before[2]!.toLowerCase()]! : null
    const short = SHORT_MONEY.exec(text.slice(to, to + 10))
    if (short) { size = short[1]!.toLowerCase() === 'm' ? 6 : 3; currency = CURRENCIES[short[2]!.toLowerCase()]!; to += short[0].length } else {
      const sized = SIZE_AFTER.exec(text.slice(to, to + 14))
      if (sized) { size = SIZES[sized[1]!.toLowerCase()]!; to += sized[0].length } else if (currency !== null && /^m(?![\p{L}\d])/iu.test(text.slice(to))) { size = 6; to += 1 }
      const after = MONEY_AFTER.exec(text.slice(to, to + 16))
      if (after) { currency = CURRENCIES[after[1]!.toLowerCase()]!; to += after[0].length }
    }
    const number = digits(match[0], language, currency !== null || size > 0)
    if (before && /\S/.test(before[0])) from -= before[0].replace(/^[^\p{L}€£$¥₹₺]/u, '').length
    if (isBelow && /[-−‑]$/u.test(text.slice(Math.max(0, from - 1), from))) from -= 1
    if (number) add(`${isBelow ? '-' : ''}${number.value}`, from, to, number.unsure ? { unsure: true } : {}, size, currency)
  }
  for (const one of spelled(text)) {
    const money = MONEY_AFTER.exec(text.slice(one.to, one.to + 16))
    if (one.article && money) continue
    add(one.value, one.from, one.to + (money?.[0].length ?? 0), one.article ? { article: true } : {}, 0, money ? CURRENCIES[money[1]!.toLowerCase()]! : null)
  }
  return found.sort((a, b) => a.from - b.from)
}

/** The currencies that a text names, also without a number: "Currency: EUR". */
export function currenciesIn(text: string): Set<string> {
  const found = new Set(amountsIn(text).flatMap(({ unit }) => (unit !== null && /^[A-Z]{3}$/.test(unit) ? [unit] : [])))
  for (const [, word] of text.matchAll(new RegExp(`(?<!\\p{L})(${MONEY})(?!\\p{L})`, 'giu'))) found.add(CURRENCIES[word!.toLowerCase()]!)
  return found
}
