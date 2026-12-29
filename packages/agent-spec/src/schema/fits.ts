/**
 * What a decision table does when several of its rows fit one case, in the words of the package. Each of them is a hit policy of DMN:
 * `priority` is PRIORITY, `list_by_row` RULE ORDER, `list_by_priority` OUTPUT ORDER, and `list`, `sum`, `count`, `smallest` and `largest` are
 * COLLECT, without and with its operator.
 *
 * What a row gives is not always what the rule gives: of a rule that gives a list, a row gives one item. The output of the rule says what comes
 * out of it, as with every other rule, and `givesOf` says what stands in its rows.
 */
import type { DataSchema, ObjectData } from './data.ts'

export const FITS = ['one', 'any', 'first', 'priority', 'list', 'list_by_row', 'list_by_priority', 'sum', 'count', 'smallest', 'largest'] as const
export type Fits = (typeof FITS)[number]

export type Gives =
  /** One row decides, and gives the output. */
  | { as: 'row'; row: ObjectData }
  /** A list under this name. `isPlain`: of values, and a row gives its item under the name of the list. Otherwise it gives the fields of an object. */
  | { as: 'list'; name: string; row: ObjectData; isPlain: boolean }
  /** The rows are counted, and give nothing. */
  | { as: 'count'; name: string; row: ObjectData }
  /** One value out of those of all rows. An amount can have its currency beside it. */
  | { as: 'value'; name: string; currency: string | null; row: ObjectData }

const NOTHING: ObjectData = { type: 'object', properties: {} }
/** The policies that look at `order`. */
export const hasOrder = (fits: Fits): boolean => fits === 'priority' || fits === 'list_by_priority'
export const givesList = (fits: Fits): boolean => fits.startsWith('list')

/** Whether each row that fits has a part in the result, and not only the first one or the most important one. */
export const takesAll = (fits: Fits): boolean => fits !== 'one' && fits !== 'first' && fits !== 'priority'

const hasDays = (schema: DataSchema): boolean => schema.type === 'string' && (schema.format === 'date' || schema.format === 'date-time')
const isNumber = (schema: DataSchema): boolean => schema.type === 'integer' || (schema.type === 'string' && schema.format === 'decimal')

export interface NotGiven {
  /** `list`, `count` and `number`: the output is something else. `nullable`: the number can be null. */
  why: 'list' | 'count' | 'number' | 'nullable'
  problem: string
}
/** The part of a rule that says it. */
export interface RuleThatGives {
  output: ObjectData
  table?: { fits?: Fits }
}

/** What the rows give, or why this output does not go with it. */
export function givesOf({ output, table }: RuleThatGives): Gives | NotGiven {
  const fits = table?.fits ?? 'one'
  const fields = Object.entries(output.properties)
  if (givesList(fits)) {
    const [name, list] = fields[0] ?? []
    if (fields.length !== 1 || list!.type !== 'array') return { why: 'list', problem: `With "fits: ${fits}" the rule gives one list. Write one field of the type "array" into the output, and under "items" what one row gives.` }
    return list!.items.type === 'object'
      ? { as: 'list', name: name!, row: list!.items, isPlain: false }
      : { as: 'list', name: name!, row: { type: 'object', properties: { [name!]: list!.items }, required: [name!] }, isPlain: true }
  }
  if (fits === 'count') {
    const [name, number] = fields[0] ?? []
    if (fields.length !== 1 || number!.type !== 'integer') return { why: 'count', problem: 'With "fits: count" the rule gives how many rows fit. Write one field of the type "integer" into the output, and nothing else.' }
    return { as: 'count', name: name!, row: NOTHING }
  }
  if (fits === 'sum' || fits === 'smallest' || fits === 'largest') {
    const currencyOf = (schema: DataSchema) => (schema.type === 'string' ? schema.currency_field : undefined)
    const [found] = fields.filter(([, schema]) => isNumber(schema) || (fits !== 'sum' && hasDays(schema)))
    const currency = found && currencyOf(found[1])
    if (!found || fields.some(([name]) => name !== found[0] && name !== currency)) {
      return { why: 'number', problem: `With "fits: ${fits}" the rule gives one ${fits === 'sum' ? 'number' : 'number or one day'} out of those of all rows that fit. Write one such field into the output, and beside an amount only the field with its currency.` }
    }
    if (found[1].nullable) return { why: 'nullable', problem: `With "fits: ${fits}" the field "${found[0]}" of the output cannot be null. Take "nullable" out of it.` }
    return { as: 'value', name: found[0], currency: currency !== undefined && fields.length > 1 ? currency : null, row: output }
  }
  return { as: 'row', row: output }
}

/** The fields that a row gives. When the output does not go with the policy, they are those of the output. */
export function rowOf(rule: RuleThatGives): ObjectData {
  const gives = givesOf(rule)
  return 'problem' in gives ? rule.output : gives.row
}

/** What the rule gives when no row fits and the table does not say it: an empty list, 0, or nothing. Null: that is an error. */
export function whenNoneFits(rule: RuleThatGives): Record<string, string | number | never[]> | null {
  const gives = givesOf(rule)
  if ('problem' in gives || gives.as === 'row') return null
  if (gives.as === 'list') return { [gives.name]: [] }
  if (gives.as === 'count') return { [gives.name]: 0 }
  const isNeeded = (name: string | null) => name !== null && rule.output.required?.includes(name) === true
  // nobody knows the currency of nothing
  if (rule.table?.fits === 'sum') return isNeeded(gives.currency) ? null : { [gives.name]: rule.output.properties[gives.name]!.type === 'integer' ? 0 : '0' }
  return isNeeded(gives.name) || isNeeded(gives.currency) ? null : {}
}

/** The output of the rule when its rows give this: the other way round of `rowOf`. A list of values has the name of its one field. */
export function outputWith(rule: RuleThatGives, row: ObjectData): ObjectData {
  const gives = givesOf(rule)
  if ('problem' in gives || gives.as === 'row' || gives.as === 'value') return row
  if (gives.as === 'count') return rule.output
  const list = rule.output.properties[gives.name] as Extract<DataSchema, { type: 'array' }>
  const [[name, items] = [gives.name, list.items] as const] = Object.entries(row.properties)
  return gives.isPlain
    ? { ...rule.output, properties: { [name]: { ...list, items } }, ...(rule.output.required && { required: rule.output.required.map(() => name) }) }
    : { ...rule.output, properties: { [gives.name]: { ...list, items: row } } }
}
