/**
 * The signs that a key rule changes, one by one. They are lists and no classes of a pattern, because a class of a pattern holds other signs in
 * each database and each version of Unicode. The SQL of a rule gets these same texts as its values.
 */

const signs = (...ranges: (number | [from: number, to: number])[]): string =>
  ranges.flatMap((one) => (typeof one === 'number' ? [one] : Array.from({ length: one[1] - one[0] + 1 }, (_, index) => one[0] + index))).map((code) => String.fromCharCode(code)).join('')

/** Nobody sees them, and they go: control signs, the soft hyphen, signs of no width, marks of direction, the mark at the beginning of a file. */
export const UNSEEN = signs([0x00, 0x08], [0x0e, 0x1f], 0x7f, [0x80, 0x84], [0x86, 0x9f], 0xad, 0x061c, 0x180e, [0x200b, 0x200f], [0x202a, 0x202e], [0x2060, 0x2064], [0x2066, 0x2069], 0xfeff)
/** Each of them counts as a blank: a tab, the end of a line, a blank at which no line breaks, and those of the printers. */
export const BLANKS = signs([0x09, 0x0d], 0x85, 0xa0, 0x1680, [0x2000, 0x200a], [0x2028, 0x2029], 0x202f, 0x205f, 0x3000)
/** The digits 0 to 9 of Arabic, Persian and full-width writing, one after the other. */
export const OTHER_DIGITS = signs([0x0660, 0x0669], [0x06f0, 0x06f9], [0xff10, 0xff19])

/** Letters with one capital letter that is the same in every language. Not among them: "ß", "ı", "İ" and "ÿ". "i" is always "I". */
export const SMALL_LETTERS = signs([0x61, 0x7a], [0xe0, 0xf6], [0xf8, 0xfe])
export const CAPITAL_LETTERS = signs([0x41, 0x5a], [0xc0, 0xd6], [0xd8, 0xde])

/** What goes when only letters and digits are left: the blank and the signs of a keyboard and of printed texts. A letter of any language stays. */
export const SIGNS = signs([0x20, 0x2f], [0x3a, 0x40], [0x5b, 0x60], [0x7b, 0x7e], [0xa1, 0xa9], 0xab, 0xac, [0xae, 0xb1], 0xb4, [0xb6, 0xb8], 0xbb, 0xbf, 0xd7, 0xf7, [0x2010, 0x2027], [0x2030, 0x205e], 0x20ac, 0x2116, 0x2122, 0x2212)

const oneOf = (text: string): string => `[${[...text].map((sign) => `\\u${sign.charCodeAt(0).toString(16).padStart(4, '0')}`).join('')}]`
const pairs = (from: string, to: string): [string, string][] => [...from].map((sign, index) => [sign, to[index]!])

export const lookIn = {
  /** Most keys: nothing in them has to be read in another way. */
  plain: /^[!-~]+(?: +[!-~]+)*$/,
  unusual: new RegExp(oneOf(UNSEEN + BLANKS + OTHER_DIGITS), 'g'),
  instead: new Map<string, string>([...[...UNSEEN].map((sign): [string, string] => [sign, '']), ...[...BLANKS].map((sign): [string, string] => [sign, ' ']), ...pairs(OTHER_DIGITS, '0123456789'.repeat(3))]),
  small: new RegExp(oneOf(SMALL_LETTERS), 'g'),
  capitalOf: new Map(pairs(SMALL_LETTERS, CAPITAL_LETTERS)),
  sign: new RegExp(oneOf(SIGNS), 'g'),
  noDigit: /[^0-9]/g,
  noZero: /[^0]/,
  pairs: /[\ud800-\udfff]/,
} as const
