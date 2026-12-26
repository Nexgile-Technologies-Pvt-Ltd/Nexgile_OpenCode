/** "Try it" of a decision table (STU-9): a case that somebody typed, and what people decided in a settled case beside what the table says. */
import type { Json } from '@nexgile/agent-spec/expr'
import { withNulls, type ObjectData } from '@nexgile/agent-spec/schema'
import { fromPlaces, placesIn, typedValue, type Field, type Fields } from '../tests/values'

export interface TypedCase {
  input: Fields
  /** The fields whose text is no value for them. */
  wrong: ReadonlySet<string>
}

/** A field that nobody filled in is not there, or null where the rule wants it to be there and it may be null. */
export function caseOf(shape: ObjectData, fields: readonly Field[], typed: Readonly<Record<string, string>>): TypedCase {
  const filled = fields.filter(({ id }) => (typed[id] ?? '').trim() !== '').map((field) => [field.id, typedValue(field, typed[field.id]!)] as const)
  return { input: withNulls(shape, fromPlaces(filled.filter(([, value]) => value !== undefined)) as { [name: string]: Json }), wrong: new Set(filled.filter(([, value]) => value === undefined).map(([id]) => id)) }
}

const AMOUNT = /^-?\d+\.\d+$/
/** `5000` and `5000.00` are the same amount. */
const plain = (value: unknown): string => JSON.stringify(typeof value === 'string' && AMOUNT.test(value) ? value.replace(/\.?0+$/, '') : value) ?? ''

/** The table gives everything that was decided then. What it says beyond that is not judged. */
export function isSameDecision(decided: Fields, output: { [name: string]: Json }): boolean {
  const now = new Map(placesIn(output))
  return placesIn(decided).every(([place, value]) => plain(value) === plain(now.get(place)))
}
