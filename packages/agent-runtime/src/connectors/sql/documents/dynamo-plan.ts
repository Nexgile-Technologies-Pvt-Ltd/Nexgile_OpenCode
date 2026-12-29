/**
 * Which key a read of DynamoDB goes by. A table there has a key of one or two parts, and so has each index. A document is found by the first part, which has
 * to be known, and by a range of the second one. Everything else means to go through the whole table, and nobody does that without a yes.
 * https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Query.KeyConditionExpressions.html (read on 28 December 2026)
 */
import type { Condition, Question, Scalar } from '../driver.ts'
import { SqlFailure } from '../failure.ts'
import { compareNumbers, compareTexts } from './compare.ts'
import { type Doc, Exact, exactNumber, meantBy, type Value } from './value.ts'

type TableQuestion = Extract<Question, { kind: 'table' }>

/** What a number of DynamoDB holds. */
export const DIGITS = 38
/** Keys that one read asks for. More of them are no read for an answer. */
const MOST_KEYS = 1_000
/** Of a text in the first part of a key, and in the second one. No longer one is there. */
const MOST_BYTES = { partition: 2_048, sort: 1_024 }

export interface Attribute { S?: string; N?: string; B?: string; BOOL?: boolean; NULL?: boolean; M?: Item; L?: Attribute[]; SS?: string[]; NS?: string[]; BS?: string[] }
export type Item = Record<string, Attribute>

export function valueOf(attribute: Attribute): Value {
  const { S, N, BOOL, M, L, SS, NS, BS, B } = attribute
  if (S !== undefined) return S
  if (N !== undefined) return exactNumber(N, 'number')
  if (BOOL !== undefined) return BOOL
  if (M !== undefined) return docOf(M)
  if (L !== undefined) return L.map(valueOf)
  if (SS !== undefined) return SS
  if (NS !== undefined) return NS.map((text) => exactNumber(text, 'number'))
  return BS !== undefined ? BS.map(() => FILE) : B !== undefined ? FILE : null
}
const FILE = new Exact('binary', '1', 'binData')
export const docOf = (item: Item): Doc => new Map(Object.entries(item).map(([name, value]) => [name, valueOf(value)]))

export interface Key {
  /** Null: the key of the table itself. */
  index: string | null
  partition: string[]
  sort: string[]
  /** Fields that the index has. Null: every one, or the database fetches the others from the table by itself. */
  has: ReadonlySet<string> | null
  /** An index over all partitions follows its table a moment later. */
  isLater: boolean
}
export interface Keys {
  table: string
  types: ReadonlyMap<string, string>
  /** The one of the table is the first. */
  all: readonly Key[]
}

/** One comparison of a part of the key: `=`, a sign of a range, `between` or `begins_with`. */
export interface Part { name: string; is: '=' | '<' | '<=' | '>' | '>=' | 'between' | 'begins_with'; values: Attribute[] }

export type Plan =
  /** Every part of the key of the table is known. */
  | { by: 'documents'; keys: Item[] }
  | {
      by: 'key'
      key: Key
      /** One question for each first part. */
      asks: Part[][]
      /** The documents come in the order that is wanted, or in the other direction: then the database goes backwards. */
      order: { isBackwards: boolean } | null
      /** Fields that the index does not have, so each document is fetched from the table. */
      isFetched: boolean
      /** A document without one of these fields is not in the index, and the read does not say that it has to have them. */
      without: string[]
    }
  | { by: 'whole_table' }
  /** No document can have this key, such as a text where the key is a number. */
  | { by: 'nothing' }

/** What the values of a condition are in the form of a part of a key. */
function forKey(values: readonly Scalar[], type: string | undefined, most: number): Attribute[] {
  const meant = values.map((value) => meantBy(value, DIGITS))
  if (type === 'S') return [...new Set(meant.map(({ text }) => text))].filter((text) => text !== '' && Buffer.byteLength(text) <= most).map((S) => ({ S }))
  const numbers = meant.flatMap(({ number }) => (number === null || !isPossible(number) ? [] : [number]))
  return numbers.filter((number, at) => numbers.findIndex((other) => compareNumbers(other, number) === 0) === at).map((N) => ({ N }))
}
/** Between 1E-130 and 9.9E+125, or 0. The database refuses a question with any other number, and no document has one. */
function isPossible(number: string): boolean {
  const [, whole = '', zeros = '', rest = ''] = /^-?0*(\d*)(?:\.(0*)(\d*))?$/.exec(number) ?? []
  return whole !== '' ? whole.length <= 126 : rest === '' || zeros.length < 130
}
/** Bytes are no value that a read can name. */
const isAskable = (type: string | undefined): boolean => type === 'S' || type === 'N'

/** The shortest list of values that a field has to have one of. */
function valuesFor(where: readonly Condition[], name: string, type: string | undefined, most: number): Attribute[] | null {
  if (!isAskable(type)) return null
  const lists = where.flatMap((one) => (one.column !== name ? [] : one.is === 'equals' ? [[one.value]] : one.is === 'one_of' ? [one.values] : [])).map((values) => forKey(values, type, most))
  return lists.sort((a, b) => a.length - b.length)[0] ?? null
}

const SIGNS = { less: '<', at_most: '<=', more: '>', at_least: '>=' } as const
/** The narrowest range that the database can be asked for. What it says too much is compared once more here. */
function rangeFor(where: readonly Condition[], name: string, type: string | undefined): Part | null | 'nothing' {
  if (!isAskable(type)) return null
  const compare = (a: Attribute, b: Attribute) => (type === 'S' ? compareTexts(a.S!, b.S!) : compareNumbers(a.N!, b.N!))
  const bounds: { is: keyof typeof SIGNS; value: Attribute }[] = []
  for (const one of where) {
    if (one.column !== name) continue
    if (one.is === 'begins_with' && type === 'S') {
      const [value] = forKey([one.value], 'S', MOST_BYTES.sort)
      return value ? { name, is: 'begins_with', values: [value] } : 'nothing'
    }
    if (!(one.is in SIGNS)) continue
    const { is, value } = one as Condition & { is: keyof typeof SIGNS; value: Scalar }
    const [bound] = forKey([value], type, Number.POSITIVE_INFINITY)
    if (!bound) {
      if (type === 'N' && meantBy(value, DIGITS).number !== null) continue
      return 'nothing'
    }
    // the database takes no text here that is longer than a key can be
    if (type === 'S' && Buffer.byteLength(bound.S!) > MOST_BYTES.sort) continue
    bounds.push({ is, value: bound })
  }
  const lower = bounds.filter(({ is }) => is === 'more' || is === 'at_least').sort((a, b) => compare(b.value, a.value))[0]
  const upper = bounds.filter(({ is }) => is === 'less' || is === 'at_most').sort((a, b) => compare(a.value, b.value))[0]
  if (lower && upper) return compare(lower.value, upper.value) > 0 ? 'nothing' : { name, is: 'between', values: [lower.value, upper.value] }
  const only = lower ?? upper
  return only ? { name, is: SIGNS[only.is], values: [only.value] } : null
}

const isThere = ({ is }: Condition): boolean => is !== 'is_empty' && is !== 'not_equals'

/** `fields`: every field that the read names, by its first part. */
export function planFor({ where, order, wholeTable = false }: TableQuestion, { table, types, all }: Keys, fields: ReadonlySet<string>): Plan {
  const plans: { plan: Extract<Plan, { by: 'key' }> | Extract<Plan, { by: 'documents' }>; worth: number[] }[] = []
  const own = [...all[0]!.partition, ...all[0]!.sort]
  for (const [place, key] of all.entries()) {
    let combined: Part[][] = [[]]
    const multiply = (name: string, values: readonly Attribute[]) => { combined = combined.flatMap((parts) => values.map((value) => [...parts, { name, is: '=' as const, values: [value] }])) }
    const first = key.partition.map((name) => valuesFor(where, name, types.get(name), MOST_BYTES.partition))
    if (first.some((values) => values === null)) continue
    if (first.some((values) => values!.length === 0)) return { by: 'nothing' }
    key.partition.forEach((name, at) => multiply(name, first[at]!))
    let used = 0
    let isOrdered = false
    for (const name of key.sort) {
      const values = valuesFor(where, name, types.get(name), MOST_BYTES.sort)
      if (values?.length === 0) return { by: 'nothing' }
      if (values && combined.length * values.length <= MOST_KEYS) {
        multiply(name, values)
        used += 2
        continue
      }
      const range = rangeFor(where, name, types.get(name))
      if (range === 'nothing') return { by: 'nothing' }
      if (range) {
        combined = combined.map((parts) => [...parts, range])
        used += 1
      }
      const [wanted] = order
      // two documents of a table never have the same key, so nothing is left for a second word about the order
      isOrdered = wanted?.column === name && (order.length === 1 || (key.index === null && key.sort.length === 1))
      break
    }
    if (combined.length > MOST_KEYS) throw new SqlFailure('refused', 'too_many_rows', `This read asks for ${combined.length.toLocaleString('en-US')} keys of "${table}". At most ${MOST_KEYS.toLocaleString('en-US')} are possible for one question.`)
    if (key.index === null && used === key.sort.length * 2) {
      const keys = combined.map((parts) => Object.fromEntries(parts.map(({ name, values }) => [name, values[0]!])))
      plans.push({ plan: { by: 'documents', keys }, worth: [9] })
      continue
    }
    const isFetched = key.has !== null && [...fields].some((name) => !key.has!.has(name))
    // every document has the key of the table
    const without = key.index === null ? [] : key.sort.filter((name) => !own.includes(name) && !where.some((one) => one.column === name && isThere(one)))
    plans.push({ plan: { by: 'key', key, asks: combined, order: isOrdered ? { isBackwards: order[0]!.down } : null, isFetched, without }, worth: [used, -without.length, Number(isOrdered), Number(!isFetched), -place] })
  }
  const best = plans.sort((a, b) => b.worth.map((worth, at) => worth - (a.worth[at] ?? 0)).find((sign) => sign !== 0) ?? 0)[0]
  // an index that can be without some of the documents is only asked when nobody allowed more
  if (best && !(wholeTable && best.plan.by === 'key' && best.plan.without.length > 0)) return best.plan
  if (wholeTable) return { by: 'whole_table' }
  throw needsKey(table, all, types)
}

const listed = (names: readonly string[]): string => names.map((name) => `"${name}"`).join(' and ')
function needsKey(table: string, all: readonly Key[], types: ReadonlyMap<string, string>): SqlFailure {
  const ways = all.filter(({ partition }) => partition.every((name) => isAskable(types.get(name)))).map(({ index, partition, sort }) => `${listed(partition)}${sort.length === 0 ? '' : `, and then ${listed(sort)}`}${index === null ? '' : ` (index ${index})`}`)
  const how = ways.length === 0 ? '' : ` Compare with "equals" or "one_of": ${ways.slice(0, 6).join('; ')}.`
  return new SqlFailure('refused', 'needs_key', `DynamoDB finds the documents of "${table}" by a key, and this read names none.${how} A read that may go through the whole table says so with "whole_table: true".`)
}

/** The parts as DynamoDB reads them. Each name and each value stands beside the text, under a word of ours. */
export function keyCondition(parts: readonly Part[]): { KeyConditionExpression: string; ExpressionAttributeNames: Record<string, string>; ExpressionAttributeValues: Item } {
  const [names, values]: [Record<string, string>, Item] = [{}, {}]
  const text = parts.map(({ name, is, values: given }, at) => {
    names[`#k${at}`] = name
    const words = given.map((value, second) => { values[`:v${at}_${second}`] = value; return `:v${at}_${second}` })
    return is === 'between' ? `#k${at} between ${words[0]} and ${words[1]}` : is === 'begins_with' ? `begins_with(#k${at}, ${words[0]})` : `#k${at} ${is} ${words[0]}`
  })
  return { KeyConditionExpression: text.join(' and '), ExpressionAttributeNames: names, ExpressionAttributeValues: values }
}
