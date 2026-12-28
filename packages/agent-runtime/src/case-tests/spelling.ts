/**
 * The same value in changed spelling (QUA-3): `Müller`, `Mueller`, `MULLER` and `M ü l l e r`, `+49 201 4711` and `0201/4711`, `petra.klein@…` and
 * `petra.klein (at) …`. A finder sees one of them, and the others have to go too.
 */

const UMLAUTS: ReadonlyArray<[RegExp, string]> = [[/æ/g, 'ae'], [/œ/g, 'oe'], [/ø/g, 'o'], [/ß/g, 'ss'], [/đ/g, 'd'], [/ł/g, 'l'], [/ı/g, 'i'], [/ae/g, 'a'], [/oe/g, 'o'], [/ue/g, 'u']]

/** Small letters without accents: two spellings of one name are the same text then. */
export const fold = (text: string): string => UMLAUTS.reduce((all, [from, to]) => all.replace(from, to), text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase())

/** The letters that fold to one letter, for a pattern: `[aàáâä…]`. */
const SAME_LETTER = (() => {
  const same = new Map<string, string>()
  for (let code = 0xc0; code < 0x1f00; code = code === 0x24f ? 0x1e00 : code + 1) {
    const letter = String.fromCharCode(code)
    if (!/\p{Ll}/u.test(letter)) continue
    const plain = letter.normalize('NFKD').replace(/\p{M}/gu, '').replace('ø', 'o').replace('đ', 'd').replace('ł', 'l').replace('ı', 'i')
    if (/^[a-z]$/.test(plain)) same.set(plain, (same.get(plain) ?? '') + letter)
  }
  return same
})()

export const quoted = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&').replaceAll('-', '\\x2d')
/** Characters that nobody sees, inside of a word. */
const UNSEEN = '[\\u00AD\\u200B-\\u200D\\u2060]*'

/** One letter of a folded word, in every spelling of it. */
function letterPattern(letter: string): string {
  if (/['’]/.test(letter)) return "['’‘`´]?"
  const accents = SAME_LETTER.get(letter)
  if (!accents) return quoted(letter)
  const wide = letter === 'a' ? 'æ' : letter === 'o' ? 'œ' : ''
  return `[${letter}${accents}${wide}]\\p{M}*${'aou'.includes(letter) ? 'e?' : ''}`
}

/** A folded word in every spelling, or spelled out letter by letter. For the flags `iu`. */
export function wordPattern(folded: string): string {
  const letters = [...folded.replaceAll('ss', '\u0000')].map((letter) => (letter === '\u0000' ? '(?:ss|ß)' : letterPattern(letter)))
  const whole = letters.join(UNSEEN)
  return letters.length < 4 ? whole : `(?:${whole}|${letters.join('[ ._\\u00A0-]{1,2}')})`
}

/** Digits and letters of a number, with whatever stands between them. */
export const numberPattern = (compact: string, between = '[\\s.\\-/()_|\\u00A0]{0,3}'): string => [...compact].map(quoted).join(between)
export const compactOf = (text: string): string => text.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()

/** Countries whose number for calls has one or two digits. All others have three. */
const SHORT_COUNTRY = /^(?:1|7|2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58])/

export interface PhoneNumber {
  /** Null: it was written without one. */
  country: string | null
  /** The number inside the country, without the zero in front. */
  national: string
}

export function phoneOf(value: string): PhoneNumber {
  const text = value.normalize('NFKC').trim()
  const digits = text.replace(/\(0\)/, '').replace(/\D/g, '')
  const abroad = text.startsWith('+') ? digits : digits.startsWith('00') ? digits.slice(2) : null
  if (abroad === null) return { country: null, national: digits.replace(/^0/, '') }
  const country = SHORT_COUNTRY.exec(abroad)?.[0] ?? abroad.slice(0, 3)
  return { country, national: abroad.slice(country.length).replace(/^0/, '') }
}

/** The number with its country, with a zero or with nothing in front of it. */
export function phonePattern({ country, national }: PhoneNumber): string {
  const between = '[\\s.\\-/()_\\u00A0]{0,3}'
  const abroad = country === null ? '\\d{1,3}' : numberPattern(country, between)
  return `(?:(?:\\+|00)${between}${abroad}${between}(?:\\(?0\\)?${between})?|\\(?0)?${between.replace('{0,3}', '{0,2}')}${numberPattern(national, between)}`
}

const AT = '\\s?(?:@|\\(at\\)|\\[at\\]|\\{at\\}|%40|\\sat\\s)\\s?'
const DOT = '\\s?(?:\\.|\\(dot\\)|\\[dot\\]|\\(punkt\\)|\\sdot\\s|\\spunkt\\s)\\s?'
const withDots = (text: string): string => text.split('.').map(quoted).join(DOT)
export function emailPattern(value: string): string {
  const at = value.lastIndexOf('@')
  return at < 0 ? withDots(value) : `${withDots(value.slice(0, at))}${AT}${withDots(value.slice(at + 1))}`
}
/** For people who write down an address for others: a web page says `.` and `@` in words. */
export const domainPattern = (domain: string): string => withDots(domain)
