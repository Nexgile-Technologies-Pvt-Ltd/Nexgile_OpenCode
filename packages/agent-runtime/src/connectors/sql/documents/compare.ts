/**
 * The conditions and the order of a read, held against documents that are here already. DynamoDB finds documents by a key alone, and compares everything
 * else only between values of one sort and never with a field of the key. So what a read says beside the key is compared here, as MongoDB does it there
 * (filter.ts): a field of a list fits when one of its items does.
 */
import { withoutExponent } from '../../numbers.ts'
import type { Condition } from '../driver.ts'
import { ALL_ZEROS, at, type Doc, Exact, type Meant, meantBy, type Value } from './value.ts'

interface Parts { sign: -1 | 0 | 1; whole: string; fraction: string }
function partsOf(text: string): Parts {
  const [whole = '', fraction = ''] = withoutExponent(text, ALL_ZEROS).replace(/^[+-]/, '').split('.')
  const parts = { whole: whole.replace(/^0+/, ''), fraction: fraction.replace(/0+$/, '') }
  return { ...parts, sign: parts.whole === '' && parts.fraction === '' ? 0 : text.startsWith('-') ? -1 : 1 }
}
/** Each number written in one way: 80.10 is 80.1. */
export function plainNumber(text: string): string {
  const { sign, whole, fraction } = partsOf(text)
  return `${sign < 0 ? '-' : ''}${whole || '0'}${fraction === '' ? '' : `.${fraction}`}`
}
const inOrder = (a: string, b: string): number => (a === b ? 0 : a < b ? -1 : 1)
/** Two numbers with every digit that they have: below 0, 0 or above 0. */
export function compareNumbers(a: string, b: string): number {
  const [one, other] = [partsOf(a), partsOf(b)]
  if (one.sign !== other.sign) return one.sign - other.sign
  return one.sign * (one.whole.length - other.whole.length || inOrder(one.whole, other.whole) || inOrder(one.fraction, other.fraction)) || 0
}
/** By the bytes of UTF-8, as the database sorts its keys. For letters outside of the first 65,536 that is another order than the one of JavaScript. */
export const compareTexts = (a: string, b: string): number => (a === b ? 0 : Buffer.compare(Buffer.from(a), Buffer.from(b)))

const isNumber = (value: unknown): value is Exact => value instanceof Exact && value.kind !== 'binary'

/** What a condition can mean at a place: the value there, and each item when it is a list. A list of documents on the way is walked through. */
function* valuesAt(value: Value | undefined, [name, ...rest]: readonly string[]): Generator<Value | undefined> {
  if (name === undefined) {
    yield value
    if (Array.isArray(value)) yield* value
  } else if (value instanceof Map) yield* valuesAt(value.get(name), rest)
  else if (Array.isArray(value)) {
    if (/^\d{1,9}$/.test(name)) yield* valuesAt(value[Number(name)], rest)
    for (const item of value) if (item instanceof Map) yield* valuesAt(item, [name, ...rest])
  }
}

const isEmpty = (value: Value | undefined): boolean => value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0)
const isSame = (value: Value | undefined, { text, number, flag }: Meant): boolean => (typeof value === 'boolean' ? value === flag : isNumber(value) ? number !== null && compareNumbers(value.text, number) === 0 : value === text)

/** Below 0, 0 or above 0, and null when the two are of different sorts: nothing is then said about them. */
function against(value: Value | undefined, { text, number, flag }: Meant): number | null {
  if (typeof value === 'string') return compareTexts(value, text)
  if (isNumber(value)) return number === null ? null : compareNumbers(value.text, number)
  return typeof value === 'boolean' && flag !== null ? Number(value) - Number(flag) : null
}
const HOLDS = { less: (sign: number) => sign < 0, at_most: (sign: number) => sign <= 0, more: (sign: number) => sign > 0, at_least: (sign: number) => sign >= 0 }

/** Of a number with a point nothing is said, because 80.1 and 80.10 are one. */
const begins = (value: Value | undefined, text: string): boolean => (typeof value === 'string' ? value.startsWith(text) : isNumber(value) && /^-?(0|[1-9]\d*)$|^-$/.test(text) && withoutExponent(value.text, ALL_ZEROS).startsWith(text))

/** Whether a document fits all of the conditions. `pathOf`: where a column stands in it. `digits`: the most that a number of the database has. */
export function fitting(conditions: readonly Condition[], pathOf: (column: string) => readonly string[], digits: number): (document: Doc) => boolean {
  const all = conditions.map((condition): ((document: Doc) => boolean) => {
    const path = pathOf(condition.column)
    const some = (fits: (value: Value | undefined) => boolean) => (document: Doc) => { for (const value of valuesAt(document, path)) if (fits(value)) return true; return false }
    switch (condition.is) {
      case 'is_empty': return (document) => isEmpty(at(document, path))
      case 'is_not_empty': return (document) => !isEmpty(at(document, path))
      case 'begins_with': return some((value) => begins(value, String(condition.value)))
      case 'equals':
      case 'not_equals':
      case 'one_of': {
        const meant = (condition.is === 'one_of' ? condition.values : [condition.value]).map((value) => meantBy(value, digits))
        const isIn = some((value) => meant.some((one) => isSame(value, one)))
        // a document without the field has another value too
        return condition.is === 'not_equals' ? (document) => !isIn(document) : isIn
      }
      default: {
        const [meant, holds] = [meantBy(condition.value, digits), HOLDS[condition.is]]
        return some((value) => { const sign = against(value, meant); return sign !== null && holds(sign) })
      }
    }
  })
  return (document) => all.every((fits) => fits(document))
}

const RANKS = (value: Value): number => (isNumber(value) ? 0 : typeof value === 'string' ? 1 : typeof value === 'boolean' ? 2 : 3)
function inRow(a: Value, b: Value): number {
  const [one, other] = [RANKS(a), RANKS(b)]
  if (one !== other) return one - other
  if (isNumber(a) && isNumber(b)) return compareNumbers(a.text, b.text)
  return typeof a === 'string' && typeof b === 'string' ? compareTexts(a, b) : typeof a === 'boolean' ? Number(a) - Number(b) : 0
}
/** For the order of an answer. The empty ones are the last, in both directions. */
export function sorting(order: ReadonlyArray<{ column: string; down: boolean }>, pathOf: (column: string) => readonly string[]): (a: Doc, b: Doc) => number {
  const by = order.map(({ column, down }) => ({ path: pathOf(column), down }))
  return (a, b) => {
    for (const { path, down } of by) {
      const [one, other] = [at(a, path) ?? null, at(b, path) ?? null]
      if (one === null || other === null) {
        if (one !== other) return one === null ? 1 : -1
        continue
      }
      const sign = inRow(one, other)
      if (sign !== 0) return down ? -sign : sign
    }
    return 0
  }
}
