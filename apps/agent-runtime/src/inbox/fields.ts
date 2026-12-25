/**
 * The fields of a value as the package has them: in its order, and with the names that it gives them. The database keeps an object without
 * the order of its fields, and a person reads `Invoice, Amount, Reason` more easily than what is left.
 */
import type { Json } from '@nexgile/agent-runtime/contracts'
import type { DataSchema } from '@nexgile/agent-spec/schema'

const isObject = (value: Json): value is { [name: string]: Json } => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Fields that the package does not name come last, in the order in which they are there. */
export function inOrder(schema: DataSchema | undefined, value: Json): Json {
  if (schema?.type === 'array' && Array.isArray(value)) return value.map((one) => inOrder(schema.items, one))
  if (schema?.type !== 'object' || !isObject(value)) return value
  const names = [...Object.keys(schema.properties).filter((name) => Object.hasOwn(value, name)), ...Object.keys(value).filter((name) => !Object.hasOwn(schema.properties, name))]
  return Object.fromEntries(names.map((name) => [name, inOrder(Object.hasOwn(schema.properties, name) ? schema.properties[name] : undefined, value[name]!)]))
}

/** What the package calls the fields, by their place: `{ invoiceId: 'Invoice', 'lines.price': 'Price' }`. The entries of a list have no part of their own. */
export function titlesOf(schema: DataSchema | undefined): Record<string, string> {
  const titles: Array<[string, string]> = []
  const walk = (at: DataSchema, names: readonly string[]): void => {
    if (at.type === 'array') return walk(at.items, names)
    if (at.type !== 'object') return
    for (const [name, field] of Object.entries(at.properties)) {
      const place = [...names, name]
      if (field.title !== undefined) titles.push([place.join('.'), field.title])
      walk(field, place)
    }
  }
  if (schema) walk(schema, [])
  return Object.fromEntries(titles)
}
