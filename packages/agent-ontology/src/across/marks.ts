/**
 * What a row holds, as marks: numbers that are the same when two texts are the same, and say nothing else. A value becomes one as soon as it comes out of the database, so that
 * names, addresses and amounts are in no message, no log and no answer, whatever happens afterwards.
 *
 * Each start of the program makes other marks.
 */
export interface Mark {
  /** Of the whole text, without signs, capitals and what stands behind the name of a company. */
  text: number
  words: readonly number[]
  /** Of its digits without the zeros in front, when there are enough of them. */
  digits?: number
  /** Of the last seven digits of a number without words: `+49 30 1234567` is `030/1234567`. */
  tail?: number
  /** Of a number, however it is written: `100` and `100.00`. */
  number?: number
}

/** What some people write behind the name of a company, and others do not. */
const FORMS = new Set(['gmbh', 'ag', 'kg', 'ohg', 'mbh', 'co', 'inc', 'ltd', 'limited', 'llc', 'corp', 'corporation', 'sa', 'sarl', 'sas', 'srl', 'spa', 'bv', 'nv', 'oy', 'ab', 'aps', 'sl', 'plc', 'ev', 'eg', 'und', 'and', 'et', 'the'])
const MOST_WORDS = 12
const START = Math.floor(Math.random() * 2 ** 32)

/** 53 bits, so that two texts of some thousand never have the same one by accident. */
function numberFor(text: string): number {
  let [one, two] = [0xde_ad_be_ef ^ START, 0x41_c6_ce_57 ^ START]
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at)
    one = Math.imul(one ^ code, 2_654_435_761)
    two = Math.imul(two ^ code, 1_597_334_677)
  }
  one = Math.imul(one ^ (one >>> 16), 2_246_822_507) ^ Math.imul(two ^ (two >>> 13), 3_266_489_909)
  two = Math.imul(two ^ (two >>> 16), 2_246_822_507) ^ Math.imul(one ^ (one >>> 13), 3_266_489_909)
  return 4_294_967_296 * (2_097_151 & two) + (one >>> 0)
}

/** The words of a text in small letters, without accents and signs: `Café "Müller" S.A.` is `cafe`, `muller` and `sa`. */
const wordsIn = (text: string): string[] => text.toLowerCase().replace(/(?<=(?:^|[^\p{L}])\p{L})\.(?=\p{L}(?:$|[^\p{L}]))/gu, '').replaceAll('ß', 'ss').normalize('NFKD').replace(/\p{M}/gu, '').split(/[^\p{L}\p{N}]+/u).filter((word) => word !== '')

export function markOf(raw: string | null): Mark | null {
  const value = raw?.trim() ?? ''
  if (value === '') return null
  const isNumber = /^-?\d+(?:\.\d+)?$/.test(value)
  const words = isNumber ? [value] : wordsIn(value).filter((word) => !FORMS.has(word))
  const digits = value.replace(/[^0-9]/g, '').replace(/^0+/, '')
  return {
    text: numberFor(words.length > 0 ? words.join(' ') : value.toLowerCase()),
    words: [...new Set(words)].slice(0, MOST_WORDS).map(numberFor),
    ...(digits.length >= 4 ? { digits: numberFor(digits) } : {}),
    ...(digits.length >= 7 && !/\p{L}{3}/u.test(value) ? { tail: numberFor(`tail ${digits.slice(-7)}`) } : {}),
    ...(isNumber ? { number: numberFor(`number ${Number(value)}`) } : {}),
  }
}

/** The same words in the same order, the same number, or the same phone number. */
export const isSameText = (left: Mark, right: Mark): boolean => left.text === right.text || (left.number !== undefined && left.number === right.number) || (left.tail !== undefined && left.tail === right.tail)

/** Of two texts with several words most of them have to be there on both sides, in any order. */
const MOST_OF_THE_WORDS = 0.6
export function isSame(left: Mark, right: Mark): boolean {
  if (isSameText(left, right)) return true
  if (left.words.length < 2 && right.words.length < 2) return false
  const both = left.words.filter((word) => right.words.includes(word)).length
  return both / (left.words.length + right.words.length - both) >= MOST_OF_THE_WORDS
}
