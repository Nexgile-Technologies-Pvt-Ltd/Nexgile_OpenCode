/** Browsers load this file without the rest of the format, so nothing that it imports may bring Zod with it. */
import { isCheckedNumber, numberNote } from '../checked-numbers/index.ts'
import { SQL_DATABASE_NAMES } from '../sql/names.ts'
import type { DataSchema } from './data.ts'
import { DECIMAL_PATTERN, isBuiltInName, TIME_PATTERN } from './patterns.ts'
import type { Json } from './values.ts'

/** Plain JSON Schema (2020-12) of a shape: without the words that only this format has. */
export function jsonSchemaOf(schema: DataSchema): { [key: string]: Json } {
  const { nullable, ...rest } = schema
  const result: { [key: string]: Json } = { ...(rest as unknown as { [key: string]: Json }), type: nullable ? [schema.type, 'null'] : schema.type }
  if (schema.type === 'string') {
    for (const ours of ['currency', 'currency_field', 'sent_as', 'minimum', 'maximum', 'format', 'types', 'max_bytes', 'reading', 'database', 'from_person']) delete result[ours]
    if (schema.format === 'decimal') result.pattern = DECIMAL_PATTERN.source
    // the format "time" of JSON Schema wants a time zone, and a time of day in a package has none
    else if (schema.format === 'time') result.pattern = TIME_PATTERN.source
    // no maker of models knows these as formats of JSON Schema
    else if (schema.format !== undefined && !['file', 'sql', 'openapi'].includes(schema.format) && !isCheckedNumber(schema.format)) result.format = schema.format
    const notes = [schema.description, schema.format === 'decimal' ? `An exact amount as text, such as "120.00"${schema.currency ? `, in ${schema.currency}` : ''}${schema.minimum ? `, at least ${schema.minimum}` : ''}${schema.maximum ? `, at most ${schema.maximum}` : ''}.` : undefined, schema.format === 'time' ? 'A time of day such as "14:30", without a time zone.' : undefined, schema.format === 'sql' ? `SQL that ${SQL_DATABASE_NAMES[schema.database ?? 'postgres']} can read, and nothing around it.` : undefined, schema.format === 'openapi' ? 'An OpenAPI document of version 3.0, 3.1 or 3.2 as YAML or JSON, and nothing around it.' : undefined, isCheckedNumber(schema.format) ? `${numberNote(schema.format)}${nullable ? ' Write null when you cannot read it, or when it is wrong where you read it.' : ''}` : undefined].filter(Boolean)
    if (notes.length > 0) result.description = notes.join(' ')
  }
  if ((schema.type === 'string' || schema.type === 'integer') && nullable && schema.enum) result.enum = [...schema.enum, null]
  if (schema.type === 'array') result.items = jsonSchemaOf(schema.items)
  if (schema.type === 'object') {
    result.properties = Object.fromEntries(Object.entries(schema.properties).filter(([name]) => !isBuiltInName(name)).map(([name, field]) => [name, jsonSchemaOf(field)]))
    result.required = schema.required ?? []
    result.additionalProperties = false
  }
  return result
}
