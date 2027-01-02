/**
 * The conditions of a read as a filter of MongoDB. Nobody else writes one: a person writes conditions into a package and a model gives values, and both
 * become comparisons here. `$where`, `$function` and `$expr`, with which a filter runs a program, are signs that this file does not know.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { Decimal128, ObjectId, UUID } from 'mongodb'
import { withoutExponent } from '../../numbers.ts'
import type { Condition, Scalar } from '../driver.ts'
import { SqlFailure } from '../failure.ts'
import { timeForColumn } from '../values.ts'
import { fieldOf } from './bson.ts'
import { daysThatBegin, meantBy, numbersThatBegin } from './value.ts'

export type Filter = { [name: string]: unknown }

/** What a number of 128 bits holds. */
const DIGITS = 34
const SIGNS = { less: '$lt', at_most: '$lte', more: '$gt', at_least: '$gte' } as const
type Range = keyof typeof SIGNS

/** Characters that an expression of the server can have, with room for the signs that make a letter out of an order. */
const MOST_OF_A_PATTERN = 30_000

/** `letters`: the collection takes "open" and "Open" for the same, or may do so. A text is then also compared letter by letter, as in every other database here. */
export interface FilterOptions {
  zone: string
  letters: boolean
}

export function filterOf(conditions: readonly Condition[], options: FilterOptions): Filter {
  const all = conditions.map((condition) => conditionOf(condition, options))
  const filter = all.length === 0 ? {} : all.length === 1 ? all[0]! : { $and: all }
  onlyCompares(filter)
  return filter
}

function conditionOf(condition: Condition, options: FilterOptions): Filter {
  const field = fieldOf(condition.column).join('.')
  switch (condition.is) {
    case 'is_empty': return emptyIn(field)
    case 'is_not_empty': return { $nor: [emptyIn(field)] }
    case 'equals': return sameIn(field, [condition.value], options)
    case 'one_of': return sameIn(field, condition.values, options)
    // a document without the field has another value too
    case 'not_equals': return { $nor: [sameIn(field, [condition.value], options)] }
    case 'begins_with': return beginsIn(field, condition.column, String(condition.value), options)
    default: return rangeIn(field, condition.is, condition.value, options)
  }
}

/** No field, nothing in it, a text without a letter, or a list without an item. A list that has nothing as one of its items is not empty. */
const emptyIn = (field: string): Filter => ({ $or: [{ [field]: { $in: [null, ''], $not: { $type: 'array' } } }, { [field]: { $size: 0 } }] })
/** Whether a field has a value, for the order of an answer. */
export const without = (field: string): Filter => ({ [field]: { $eq: null } })
export const having = (field: string): Filter => ({ [field]: { $ne: null } })

function sameIn(field: string, values: readonly Scalar[], { zone, letters }: FilterOptions): Filter {
  const [texts, others]: [string[], unknown[]] = [[], []]
  for (const value of values) {
    const { text, number, flag } = meantBy(value, DIGITS)
    texts.push(text)
    if (number !== null) others.push(...numbersOf(number).all)
    if (flag !== null) others.push(flag)
    const day = dayOf(text, 'equals', zone)
    if (day !== null) others.push(day)
    others.push(...idsOf(text))
  }
  if (!letters) return { [field]: { $in: [...texts, ...others] } }
  const byLetter = texts.map((text) => ({ [field]: { $in: [text], $regex: `${patternOf(field, text)}\\z` } }))
  return others.length === 0 && byLetter.length === 1 ? byLetter[0]! : { $or: [...byLetter, { [field]: { $in: others } }] }
}

/**
 * A comparison holds between values of one sort alone, so each sort that the value can be stands beside the others: a document with a number is
 * compared with the number, and one with a text with the text.
 */
function rangeIn(field: string, is: Range, value: Scalar, { zone }: FilterOptions): Filter {
  const sign = SIGNS[is]
  const { text, number, flag } = meantBy(value, DIGITS)
  const all: Filter[] = [{ [sign]: text }]
  if (number !== null) {
    const { double, exact, isSame } = numbersOf(number)
    if (isSame) all.push({ [sign]: double })
    // 0.1 is a little more than 0.1 in the form with 64 bits. Both are what somebody wrote as 0.1
    else if (double !== null) all.push({ [sign]: double, $type: 'double' }, { [sign]: exact, $type: ['int', 'long', 'decimal'] })
    else all.push({ [sign]: exact })
  }
  if (flag !== null) all.push({ [sign]: flag })
  const day = dayOf(text, is, zone)
  if (day !== null) all.push({ [sign]: day })
  for (const id of idsOf(text)) all.push({ [sign]: id })
  return all.length === 1 ? { [field]: all[0] } : { $or: all.map((one) => ({ [field]: one })) }
}

/** Of a number and of a day too, as every other database here has it: "49" finds 4900012, and "2027-07" a day in July. */
function beginsIn(field: string, column: string, text: string, { zone }: FilterOptions): Filter {
  const all: Filter[] = [{ $regex: patternOf(column, text) }]
  for (const compares of numbersThatBegin(text, DIGITS)) all.push(Object.fromEntries(compares.map(([is, number]) => [SIGNS[is], Decimal128.fromString(number)])))
  const days = daysThatBegin(text)
  const [from, before] = days ? [dayOf(days.from, 'at_least', zone), dayOf(days.before, 'less', zone)] : []
  if (from && before) all.push({ $gte: from, $lt: before })
  return all.length === 1 ? { [field]: all[0] } : { $or: all.map((one) => ({ [field]: one })) }
}

/** The numbers that a database or a program makes for a document, which are kept in forms of their own. */
const idsOf = (text: string): (ObjectId | UUID)[] => (/^[0-9a-f]{24}$/i.test(text) ? [ObjectId.createFromHexString(text)] : /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(text) ? [new UUID(text)] : [])

/** `double`: the number with 64 bits that is written so, or null when it has more digits. `isSame`: it is exactly this number. */
function numbersOf(text: string): { double: number | null; exact: Decimal128; isSame: boolean; all: unknown[] } {
  const exact = Decimal128.fromString(text)
  const number = Number(text)
  const plain = trimmed(text)
  const double = trimmed(withoutExponent(String(number))) === plain ? number : null
  const isSame = double !== null && trimmed(exactDigits(number)) === plain
  return { double, exact, isSame, all: [...(double === null ? [] : [double]), ...(isSame ? [] : [exact])] }
}
const trimmed = (text: string): string => (text.includes('.') ? text.replace(/\.?0+$/, '') : text).replace(/^-0$/, '0')
/** Every digit of a number with 64 bits: 0.1 is 0.1000000000000000055511151231257827… */
const exactDigits = (number: number): string => (Number.isInteger(number) ? BigInt(number).toString() : number.toFixed(100))

/** The time that a text says, for a field that holds times. A field keeps thousandths of a second, so a finer time lies between two of them. */
function dayOf(text: string, is: Range | 'equals', zone: string): Date | null {
  if (!/^\d{4}-\d\d-\d\d/.test(text)) return null
  const time = timeForColumn(text, 'moment', zone)
  if (time === null) return null
  const isFiner = /\.\d{3}\d*[1-9]\d*Z$/.test(time)
  if (isFiner && is === 'equals') return null
  const at = Date.parse(time.replace(/(\.\d{3})\d+Z$/, '$1Z'))
  return new Date(isFiner && (is === 'less' || is === 'at_least') ? at + 1 : at)
}

/** The begin of a text, where no sign means anything but itself. */
function patternOf(column: string, text: string): string {
  const pattern = `^${text.replace(/[\\^$.|?*+()[\]{}#\s-]/g, '\\$&')}`
  if (Buffer.byteLength(pattern) > MOST_OF_A_PATTERN) throw new SqlFailure('refused', 'bad_input', `The value for "${column}" is too long to be looked for.`)
  return pattern
}

/** Every sign that a filter of a read has. */
const KNOWN: ReadonlySet<string> = new Set(['$and', '$or', '$nor', '$not', '$in', '$eq', '$ne', '$lt', '$lte', '$gt', '$gte', '$regex', '$type', '$size'])

/** The last look at a filter before it goes to the database: it compares, and does nothing else. Whoever adds a sign to this file has to add it here too. */
export function onlyCompares(filter: unknown): void {
  if (Array.isArray(filter)) return filter.forEach(onlyCompares)
  if (typeof filter !== 'object' || filter === null || [Date, Decimal128, ObjectId, UUID].some((sort) => filter instanceof sort)) return
  for (const [name, inside] of Object.entries(filter)) {
    const isKnown = name.startsWith('$') ? KNOWN.has(name) : !name.split('.').some((part) => part === '' || part.startsWith('$'))
    if (!isKnown) throw new SqlFailure('refused', 'not_allowed', `A read does not have "${startOf(name, 100)}" in its filter.`)
    onlyCompares(inside)
  }
}
