/** `5`, `5.0` and `5.00` are one amount. Where work is compared, it counts once; the business system gets it as it was written. */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { Json } from '../contracts/index.ts'

/** The shortest form of an amount. */
export const plain = (amount: string): string => {
  const [whole, part = ''] = amount.split('.') as [string, string?]
  const rest = part.replace(/0+$/, '')
  if (rest !== '') return `${whole}.${rest}`
  return whole === '-0' ? '0' : whole
}

/** The value, which fits the schema, with each amount in its shortest form. */
export function plainAmounts(schema: DataSchema, value: Json): Json {
  if (schema.type === 'string' && schema.format === 'decimal') return typeof value === 'string' ? plain(value) : value
  if (schema.type === 'array') return Array.isArray(value) ? value.map((one) => plainAmounts(schema.items, one)) : value
  if (schema.type !== 'object' || typeof value !== 'object' || value === null || Array.isArray(value)) return value
  return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, Object.hasOwn(schema.properties, name) ? plainAmounts(schema.properties[name]!, one) : one]))
}
