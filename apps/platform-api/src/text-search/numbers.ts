/**
 * A number of thousands is written in several ways: `1200`, `1,200`, `1.200`, `1 200`, `1'200`. To PostgreSQL's parser
 * these are three different things (`1200`, `1` followed by `200`, and `1.200`), so who asked for `1,200` was told that
 * nothing says it while the rule says `1200`. The texts stay as they are stored: a question asks for every way
 * (`numberWays`), and the words of a text are compared by the digits alone (`foldNumbers`).
 */

/** Digits in groups of three, the same sign between them. */
const GROUPED = /(?<![\p{L}\p{N}_]|\p{N}[.,'’])\d{1,3}([.,'’ \u00A0\u202F])\d{3}(?:\1\d{3})*(?![\p{L}\p{N}_]|[.,'’]\p{N})/gu
/** Digits without a sign: not part of a word, a path, a date or a fraction. From 1,000 to 999,999,999,999. */
const PLAIN = /(?<![\p{L}\p{N}_/\\#-]|\p{N}[.,'’])[1-9]\d{3,11}(?![\p{L}\p{N}_/\\-]|[.,'’]\p{N})/gu

const digits = (number: string): string => number.replace(/\D/g, '')
const grouped = (number: string, sign: string): string => digits(number).replace(/\B(?=(?:\d{3})+$)/g, sign)
/** A group that starts with a zero (`0.125`) is a fraction, not thousands. */
const thousands = (number: string): boolean => !number.startsWith('0')

const rewrite = (text: string, way: (number: string) => string): string =>
  text.replace(GROUPED, (n) => (thousands(n) ? way(n) : n)).replace(PLAIN, (n) => way(n))

/** The ways a term is asked for in a question; a term without such a number has none beside itself. */
export interface NumberWays {
  /** `1200`. */
  plain: string
  /** `1,200`: two words of the parser that follow each other, so it also finds `1 200` and `1'200`. */
  apart: string
  /** `1.200`. */
  point: string
}

export function numberWays(term: string): NumberWays | null {
  const plain = rewrite(term, digits)
  const apart = rewrite(term, (n) => grouped(n, ','))
  return plain === apart ? null : { plain, apart, point: rewrite(term, (n) => grouped(n, '.')) }
}

/** `text` with each number of thousands as its digits alone. */
export const foldNumbers = (text: string): string => text.replace(GROUPED, (n) => (thousands(n) ? digits(n) : n))

/** The numbers of thousands in `term` in each way they are written, for the marks in a text. */
export function numberMarks(term: string): string[] {
  const found = [...term.matchAll(GROUPED), ...term.matchAll(PLAIN)].map((m) => m[0]).filter(thousands)
  return found.flatMap((n) => [digits(n), ...[',', '.', ' ', "'"].map((sign) => grouped(n, sign))])
}
