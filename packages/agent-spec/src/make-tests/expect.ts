/** What a test expects of the output of a rule, as expressions that a person can read: `${output.allowed} == true`. */
import { addWritten } from '../expr/index.ts'
import type { DataSchema, ObjectData } from '../schema/data.ts'
import { PACKAGE_LIMITS } from '../schema/limits.ts'
import { characterCount } from '../schema/text.ts'
import type { Json } from '../schema/values.ts'
import type { JsonFields } from './types.ts'

/** A text as an expression writes it. Null when it cannot stand in one: a `${` would be read as a reference. */
export function quoted(text: string): string | null {
  if (text.includes('${')) return null
  const written = `'${text.replaceAll('\\', '\\\\').replaceAll("'", "\\'").replaceAll('\n', '\\n').replaceAll('\t', '\\t').replaceAll('\r', '\\r')}'`
  return written.length > PACKAGE_LIMITS.expression - 200 ? null : written
}

/** Between the texts of a list, where an expectation compares all of them at once. */
const BETWEEN = ' | '

/** What stands in a list that several rows of a table gave: its texts one after the other, and its numbers added up. Null: nothing of it can be compared. */
function insideList(at: string, schema: DataSchema, items: readonly Json[]): string[] {
  const about = (one: DataSchema, values: readonly (Json | undefined)[], list: string, sum: string): string[] => {
    if (values.length === 0 || values.some((value) => value === undefined || value === null)) return []
    if (one.type === 'integer' || (one.type === 'string' && one.format === 'decimal')) {
      const total = values.reduce<string | null>((all, value) => (all === null ? null : addWritten(all, value as string | number)), '0')
      // the currency of an amount is a field of its own, and compared there
      return total === null ? [] : [`${one.type === 'string' && one.currency_field !== undefined ? `decimal(${sum})` : sum} == ${total}`]
    }
    if (one.type !== 'string' || one.format !== undefined) return []
    const written = quoted(values.join(BETWEEN))
    return written === null ? [] : [`join(${list}, "${BETWEEN}") == ${written}`]
  }
  if (schema.type !== 'object') return about(schema, items, at, `sum(${at})`)
  // amounts in two currencies are no sum
  const isOneCurrency = (field: DataSchema): boolean => field.type !== 'string' || field.currency_field === undefined || new Set(items.map((item) => (item as JsonFields)[field.currency_field!])).size <= 1
  return Object.entries(schema.properties).filter(([, field]) => isOneCurrency(field)).flatMap(([name, field]) => about(field, items.map((item) => (item as JsonFields)[name]), `pick(${at}, "${name}")`, `sum(${at}, "${name}")`))
}

/** `left`: the fields that no expression can compare exactly. `fromRows`: a list in it comes from the rows of a table, and what stands in it is compared too. */
export function expectedOutput(schema: ObjectData, output: JsonFields, { fromRows = false } = {}): { expressions: string[]; left: string[] } {
  const [expressions, left]: [string[], string[]] = [[], []]
  const look = (one: DataSchema, value: Json | undefined, path: string, beside: JsonFields): void => {
    const at = `\${${path}}`
    const add = (expression: string | null) => void (expression === null ? left.push(path.slice('output.'.length)) : expressions.push(expression))
    if (value === undefined || value === null) return add(`is_missing(${at})`)
    switch (one.type) {
      case 'boolean':
      case 'integer': return add(`${at} == ${String(value)}`)
      case 'object':
        for (const [name, field] of Object.entries(one.properties)) look(field, (value as JsonFields)[name], `${path}.${name}`, value as JsonFields)
        return
      case 'array':
        add(`len(${at}) == ${(value as Json[]).length}`)
        if (fromRows) for (const inside of insideList(at, one.items, value as Json[])) add(inside)
        return
      case 'string': {
        const text = value as string
        if (one.format === 'decimal' && one.currency_field !== undefined) {
          // how much it is says nothing without the currency that stands beside it
          const currency = beside[one.currency_field]
          const written = typeof currency === 'string' ? quoted(currency) : null
          return add(written === null ? null : `\${${path.slice(0, path.lastIndexOf('.'))}.${one.currency_field}} == ${written} and decimal(${at}) == ${text}`)
        }
        if (one.format === 'decimal') return add(`${at} == ${text}`)
        if (one.format === 'date' || one.format === 'date-time') return add(`${at} == ${text}`)
        const written = quoted(text)
        return add(written === null ? (text.includes('${') ? null : `len(${at}) == ${characterCount(text)}`) : `${at} == ${written}`)
      }
    }
  }
  for (const [name, field] of Object.entries(schema.properties)) look(field, output[name], `output.${name}`, output)
  return { expressions: expressions.slice(0, PACKAGE_LIMITS.expectations), left: [...left, ...expressions.slice(PACKAGE_LIMITS.expectations)] }
}
