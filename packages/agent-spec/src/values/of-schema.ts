/**
 * The fields of a value as the package, or the description of a system, has them: in its order, with the names that it gives them, and with what their texts mean. The
 * database keeps an object without the order of its fields, and a person reads `Invoice, Amount, Reason` more easily than what is left.
 */
import type { DataSchema } from '../schema/data.ts'
import type { Json } from '../schema/values.ts'
import { asRead } from '../signs/index.ts'
import type { Fields } from './rows.ts'

const isObject = (value: Json): value is { [name: string]: Json } => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Fields that the package does not name come last, in the order in which they are there. */
export function inOrder(schema: DataSchema | undefined, value: Json): Json {
  if (schema?.type === 'array' && Array.isArray(value)) return value.map((one) => inOrder(schema.items, one))
  if (schema?.type !== 'object' || !isObject(value)) return value
  const names = [...Object.keys(schema.properties).filter((name) => Object.hasOwn(value, name)), ...Object.keys(value).filter((name) => !Object.hasOwn(schema.properties, name))]
  return Object.fromEntries(names.map((name) => [name, inOrder(Object.hasOwn(schema.properties, name) ? schema.properties[name] : undefined, value[name]!)]))
}

/** The names and the meanings that a page needs beside the value itself. */
export function fieldsOf(schema: DataSchema | undefined): Fields {
  const titles: Array<[string, string]> = []
  const forms: Array<[string, Fields['forms'][string]]> = []
  const walk = (at: DataSchema, names: readonly string[]): void => {
    if (at.type === 'array') return walk(at.items, names)
    if (at.type === 'string' && (at.format === 'decimal' || at.format === 'date-time')) {
      forms.push([names.join('.'), { format: at.format, currency: at.currency ?? null, currencyField: at.currency_field ?? null }])
    }
    if (at.type !== 'object') return
    const fields = Object.entries(at.properties)
    for (const [name, field] of fields) {
      const place = [...names, name]
      // two fields of one name beside each other: the person has to tell them apart
      const isTwice = fields.some(([other, { title }]) => other !== name && asRead(title ?? other) === asRead(field.title ?? name))
      if (field.title !== undefined) titles.push([place.join('.'), isTwice ? `${field.title} (${name})` : field.title])
      walk(field, place)
    }
  }
  if (schema) walk(schema, [])
  return { titles: Object.fromEntries(titles), forms: Object.fromEntries(forms) }
}
