/**
 * The key rule of the map (`KeyReading` of @nexgile/agent-spec) while it is looked for: the columns of a key have a place here and no name yet, because it is looked for in the keys alone.
 */
import { commonKeyMaker, ruleOfField } from '@nexgile/agent-spec/key-rules'
import type { KeyReading, KeyRule } from '@nexgile/agent-spec/schema'

/** What is done with one field of a key. */
export type FieldRule = KeyRule
/** The rule of one side. In `by_field` the name of a field is its place: `{ 1: { zeros: 'none' } }`. */
export interface SideRule extends KeyReading {
  /** The columns of the key, by their place, when it is not all of them in their order. */
  columns?: number[]
  /** Places of columns that hold numbers, of which a database gives a text: `4711.00` is `4711` there, and in a text it is not. */
  numbers?: readonly number[]
}

type Make = (values: readonly (string | null)[]) => string | null
const makers = new WeakMap<SideRule, Make>()
function makerOf(rule: SideRule, width: number): Make {
  const columns = rule.columns ?? Array.from({ length: width }, (_, at) => at)
  const make = commonKeyMaker(columns.map(String), rule, new Set((rule.numbers ?? []).map(String)))
  return (values) => make(columns.map((at) => values[at]))
}

/** The common key, or null when nothing is left. */
export function keyBy(rule: SideRule, values: readonly (string | null)[]): string | null {
  let make = makers.get(rule)
  if (make === undefined) makers.set(rule, (make = makerOf(rule, values.length)))
  return make(values)
}

/** The same with the names of the columns, as it stands in a file of the map. */
export function readingOf({ columns: used, numbers: _, by_field, ...rule }: SideRule, columns: readonly string[]): { key: string | string[]; reading: KeyReading } {
  const names = (used ?? columns.map((_name, at) => at)).map((at) => columns[at]!)
  const own = Object.entries(by_field ?? {}).map(([at, one]) => [columns[Number(at)]!, one] as const)
  return { key: names.length === 1 ? names[0]! : names, reading: { ...rule, ...(own.length === 0 ? {} : { by_field: Object.fromEntries(own) }) } }
}

/** Each rule in it, for one field or for all. */
export const rulesIn = (rule: SideRule): FieldRule[] => [rule, ...Object.values(rule.by_field ?? {})]
export { ruleOfField }
