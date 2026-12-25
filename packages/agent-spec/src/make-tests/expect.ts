/** What a test expects of the output of a rule, as expressions that a person can read: `${output.allowed} == true`. */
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

/** `left`: the fields that no expression can compare exactly. */
export function expectedOutput(schema: ObjectData, output: JsonFields): { expressions: string[]; left: string[] } {
  const [expressions, left]: [string[], string[]] = [[], []]
  const look = (one: DataSchema, value: Json | undefined, path: string): void => {
    const at = `\${${path}}`
    const add = (expression: string | null) => void (expression === null ? left.push(path.slice('output.'.length)) : expressions.push(expression))
    if (value === undefined || value === null) return add(`is_missing(${at})`)
    switch (one.type) {
      case 'boolean':
      case 'integer': return add(`${at} == ${String(value)}`)
      case 'object':
        for (const [name, field] of Object.entries(one.properties)) look(field, (value as JsonFields)[name], `${path}.${name}`)
        return
      case 'array': return add(`len(${at}) == ${(value as Json[]).length}`)
      case 'string': {
        const text = value as string
        if (one.format === 'decimal') return add(`${at} == ${text}`)
        if (one.format === 'date' || one.format === 'date-time') return add(`${at} == ${text}`)
        const written = quoted(text)
        return add(written === null ? (text.includes('${') ? null : `len(${at}) == ${characterCount(text)}`) : `${at} == ${written}`)
      }
    }
  }
  for (const [name, field] of Object.entries(schema.properties)) look(field, output[name], `output.${name}`)
  return { expressions: expressions.slice(0, PACKAGE_LIMITS.expectations), left: [...left, ...expressions.slice(PACKAGE_LIMITS.expectations)] }
}
