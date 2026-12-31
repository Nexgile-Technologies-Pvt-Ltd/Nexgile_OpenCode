/** The values of MongoDB. The driver gives each number in the form in which it is kept, so none is rounded on its way. */
import { Binary, BSONRegExp, BSONSymbol, Code, DBRef, Decimal128, Double, Int32, Long, MaxKey, MinKey, ObjectId, Timestamp, type FindOptions } from 'mongodb'
import { SqlFailure } from '../failure.ts'
import { type Doc, Exact, exactNumber, floatNumber, pathOf, type Value } from './value.ts'

/** Every answer is read with these. */
export const AS_KEPT = { promoteValues: false, promoteLongs: false, promoteBuffers: false, bsonRegExp: true } as const satisfies FindOptions

/** The number of an error. It comes in the form of the answer that was asked for. */
export function codeOf(error: unknown): unknown {
  const { code } = error as { code?: unknown }
  return code instanceof Int32 ? code.value : code
}

/** The parts of a field, as far as MongoDB can be asked for it. */
export function fieldOf(column: string): string[] {
  const path = pathOf(column)
  // the driver takes a document with this field for a value of its own
  if (path.includes('_bsontype')) throw new SqlFailure('refused', 'no_column', `"${column}" is a word of the database driver and no field that can be read.`)
  return path
}

export function valueFrom(value: unknown): Value {
  if (value === null || value === undefined || typeof value === 'boolean' || typeof value === 'string') return value ?? null
  if (Array.isArray(value)) return value.map(valueFrom)
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? new Exact('moment', 'no day', 'date') : new Exact('moment', momentOf(value), 'date')
  if (value instanceof Int32 || value instanceof Long) return exactNumber(value.toString(), value instanceof Int32 ? 'int' : 'long')
  if (value instanceof Double) return floatNumber(value.value, 'double')
  if (value instanceof Decimal128) return exactNumber(value.toString(), 'decimal')
  if (value instanceof ObjectId) return new Exact('text', value.toHexString(), 'objectId')
  if (value instanceof Binary) return value.sub_type === Binary.SUBTYPE_UUID && value.length() === 16 ? new Exact('text', value.toUUID().toHexString(), 'uuid') : new Exact('binary', '1', 'binData')
  // the time in seconds, and which one it is within the second
  if (value instanceof Timestamp) return new Exact('moment', momentOf(new Date(value.t * 1000)), 'timestamp')
  if (value instanceof BSONSymbol) return value.value
  if (value instanceof BSONRegExp) return value.pattern
  if (value instanceof Code) return String(value.code)
  if (value instanceof DBRef) return new Map<string, Value>([['$ref', value.collection], ['$id', valueFrom(value.oid)], ...(value.db === undefined ? [] : [['$db', value.db] as const])])
  // the smallest and the largest value of all, which stand for no value of the business
  if (value instanceof MinKey || value instanceof MaxKey) return null
  return docFrom(value as Record<string, unknown>)
}

export const docFrom = (document: Record<string, unknown>): Doc => new Map(Object.entries(document).map(([name, value]) => [name, valueFrom(value)]))

/** `2027-03-31T14:00:00.120Z`. A year outside of four digits has a sign before it, and is no day that JSON can hold. */
const momentOf = (day: Date): string => day.toISOString()
