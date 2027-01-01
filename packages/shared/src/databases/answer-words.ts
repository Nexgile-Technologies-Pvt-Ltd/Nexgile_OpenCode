/**
 * How the numbers of an answer to a question about data are written (WIS-5), in the card, in a message and in an email. `changeOf` gives a key of `en.json` with its
 * values. Browser-safe: no Node imports.
 */
import type { AnswerCard, AnswerPoints } from './answer.ts';

/** A program keeps this many digits of a number. One with more is written from its text. */
const SAFE_DIGITS = 15
export const isSafe = (value: string): boolean => value.replace(/[eE].*$/, '').replace(/\D/g, '').replace(/^0+/, '').length <= SAFE_DIGITS

const DATE = /^\d{4}(?:-(?:\d{2}|W\d{1,2}|Q\d))?(?:-\d{2})?(?:[ T]\d{2}:\d{2}.*)?$|^(?:W|KW|CW|Q|S)\s?\d{1,2}\b/i
/** Whether the rows are one time after the other, so that a line between them says something. */
export const isInTime = (points: AnswerPoints, row: 'first' | 'last' | 'all'): boolean => points.labels.length > 1 && (row !== 'all' || points.labels.every((label) => DATE.test(label.trim())))

const isCurrency = (unit: string): boolean => /^[A-Z]{3}$/.test(unit) && !new Set(['SQL', 'URL', 'API', 'PDF', 'NEW', 'ALL']).has(unit) && (Intl.supportedValuesOf?.('currency').includes(unit) ?? false)
const PERCENT = /^(?:%|percent|per ?cent|prozent)$/i

/** As many digits behind the point as somebody reads: cents, two, or three that say something for a number below one. */
function digitsFor(value: number, unit: string | null): Intl.NumberFormatOptions {
  if (Number.isInteger(value)) return { maximumFractionDigits: 0 }
  if (unit !== null && isCurrency(unit)) return {}
  return Math.abs(value) >= 1 ? { maximumFractionDigits: 2 } : { maximumSignificantDigits: 3 }
}

/** `2,914`, `€1,234.50`, `12.5%`, in the language of the app. The unit of anything else stands beside it (`unitBeside`). */
export const numberInWords = (value: string, unit: string | null, language: string): string => written(value, unit, language, digitsFor(Number(value), unit)).map((part) => part.value).join('')
function written(value: string, unit: string | null, language: string, digits: Intl.NumberFormatOptions): Intl.NumberFormatPart[] {
  const style: Intl.NumberFormatOptions = unit === null ? {} : isCurrency(unit) ? { style: 'currency', currency: unit } : PERCENT.test(unit) ? { style: 'unit', unit: 'percent' } : {}
  // the text of the number, and not the number, so that one with more digits than a program keeps loses none
  return new Intl.NumberFormat(language, { ...style, ...digits }).formatToParts((isSafe(value) ? Number(value) : value) as Intl.StringNumericLiteral)
}
/** A number that a person set, such as a limit: with every digit that it has. */
export const exactInWords = (value: string, unit: string | null, language: string): string => written(value, unit, language, { maximumFractionDigits: 20 }).map((part) => part.value).join('')
/**
 * A number beside another one that it is held against. `94.996%` under a limit of `95%` would be written as `95%`, and nobody would believe what is said of it: where the digits that are left out
 * say which side of the limit it is on, it keeps them all.
 */
export function heldInWords(value: string, against: string, unit: string | null, language: string): string {
  const parts = written(value, unit, 'en', { ...digitsFor(Number(value), unit), useGrouping: false })
  const shown = Number(parts.filter(({ type }) => type === 'integer' || type === 'decimal' || type === 'fraction' || type === 'minusSign').map((part) => part.value).join(''))
  return Math.sign(shown - Number(against)) === Math.sign(Number(value) - Number(against)) ? numberInWords(value, unit, language) : exactInWords(value, unit, language)
}
export const unitBeside = (unit: string | null): string | null => (unit === null || isCurrency(unit) || PERCENT.test(unit) ? null : unit)
export const isPercent = (unit: string | null): boolean => unit !== null && PERCENT.test(unit)

const SIZES = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte', 'petabyte'] as const
/** As a warehouse counts and asks its price: a gigabyte has a thousand megabytes. */
export function sizeInWords(bytes: number, language: string): string {
  const at = bytes < 1_000 ? 0 : Math.min(SIZES.length - 1, Math.floor(Math.log10(bytes) / 3))
  return new Intl.NumberFormat(language, { style: 'unit', unit: SIZES[at], unitDisplay: at === 0 ? 'long' : 'short', maximumFractionDigits: 1 }).format(bytes / 1_000 ** at)
}
export const priceInWords = (usd: number, language: string): string => new Intl.NumberFormat(language, { style: 'currency', currency: 'USD', maximumSignificantDigits: usd !== 0 && Math.abs(usd) < 0.1 ? 2 : undefined }).format(usd)
/** `W 52` and what stands behind it, or how many points between two percentages. */
export function changeOf({ change, unit, value }: Pick<AnswerCard, 'change' | 'unit' | 'value'>, language: string): { key: string; values: Record<string, string> } | null {
  if (change === null || value === null) return null
  const before = { label: change.label, value: numberInWords(change.value, unit, language) }
  if (isPercent(unit)) {
    const points = Math.round((Number(value) - Number(change.value)) * 10) / 10
    return points === 0 ? { key: 'dataAnswer.change.same', values: before } : { key: points > 0 ? 'dataAnswer.change.pointsMore' : 'dataAnswer.change.pointsLess', values: { ...before, points: new Intl.NumberFormat(language).format(Math.abs(points)) } }
  }
  if (change.percent === null) return { key: 'dataAnswer.change.before', values: before }
  if (change.percent === 0) return { key: Number(value) === Number(change.value) ? 'dataAnswer.change.same' : 'dataAnswer.change.almost', values: before }
  const size = Math.abs(change.percent)
  return { key: change.percent > 0 ? 'dataAnswer.change.more' : 'dataAnswer.change.less', values: { ...before, percent: new Intl.NumberFormat(language, { style: 'unit', unit: 'percent', maximumFractionDigits: size < 10 ? 1 : 0 }).format(size) } }
}
