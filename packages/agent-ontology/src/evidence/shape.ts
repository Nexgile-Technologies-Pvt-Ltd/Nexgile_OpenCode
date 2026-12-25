/** The sort of a value and what else is said about it, in the words that an owner reads. */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { kept, UNKNOWN, type Fact } from './change.ts'

/** `text`, `decimal`, `whole number`, `list of text`. An amount that is sent as a number is not the same as one that is sent as a text. */
export function sortOf(shape: DataSchema | null | undefined): string {
  if (!shape) return UNKNOWN
  switch (shape.type) {
    case 'string': return shape.format === undefined ? 'text' : shape.format === 'decimal' && shape.sent_as === 'number' ? 'number' : shape.format
    case 'integer': return 'whole number'
    case 'boolean': return 'true or false'
    case 'array': return `list of ${sortOf(shape.items)}`
    case 'object': return 'group'
  }
}

export const listed = (values: readonly (string | number)[]): string => kept([...values].map((value) => (typeof value === 'string' ? `"${value}"` : String(value))).sort().join(', '))

/** What the shape says beside its sort. Only what is there, so that two shapes of the same meaning are equal. */
export function saysOf(shape: DataSchema): NonNullable<Fact['says']> {
  const limits: string[] = []
  if (shape.type === 'string') {
    if (shape.minLength !== undefined && shape.minLength > 0) limits.push(`at least ${shape.minLength} characters`)
    if (shape.maxLength !== undefined) limits.push(`at most ${shape.maxLength} characters`)
  }
  if (shape.type === 'string' || shape.type === 'integer') {
    if (shape.minimum !== undefined) limits.push(`not less than ${shape.minimum}`)
    if (shape.maximum !== undefined) limits.push(`not more than ${shape.maximum}`)
  }
  if (shape.type === 'array') {
    if (shape.minItems !== undefined && shape.minItems > 0) limits.push(`at least ${shape.minItems} items`)
    if (shape.maxItems !== undefined) limits.push(`at most ${shape.maxItems} items`)
  }
  const values = (shape.type === 'string' || shape.type === 'integer') && shape.enum ? listed(shape.enum) : null
  const words = [shape.title, shape.description].filter((text) => text !== undefined).join('. ')
  return {
    ...(limits.length > 0 ? { limits: limits.join(', ') } : {}),
    ...(values === null ? {} : { values }),
    ...(shape.nullable ? { empty: 'yes' } : {}),
    ...(words === '' ? {} : { words: kept(words) }),
  }
}
