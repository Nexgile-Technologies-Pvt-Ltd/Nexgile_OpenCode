/** The files that came with an answer: the numbers that they have got here take their places in it. */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { Json } from '../contracts/index.ts'

const LEFT_OUT = Symbol('left out')

/**
 * `kept`: for what stands in the place of a file, its number, or null when nobody gets the file. Such a one is missing in its list. A record that
 * cannot be without its file goes with it. Undefined: that is the whole answer.
 */
export function withNumbers(schema: DataSchema, answer: Json, kept: ReadonlyMap<string, string | null>): Json | undefined {
  const at = (inner: DataSchema, value: Json): Json | typeof LEFT_OUT => {
    if (value === null) return value
    if (inner.type === 'string') return inner.format === 'file' && typeof value === 'string' && kept.has(value) ? (kept.get(value) ?? (inner.nullable ? null : LEFT_OUT)) : value
    if (inner.type === 'array') return Array.isArray(value) ? value.map((one) => at(inner.items, one)).filter((one) => one !== LEFT_OUT) : value
    if (inner.type !== 'object' || typeof value !== 'object' || Array.isArray(value)) return value
    const fields: Array<[string, Json]> = []
    for (const [name, one] of Object.entries(value)) {
      const field = Object.hasOwn(inner.properties, name) ? inner.properties[name]! : null
      const put = field === null ? one : at(field, one)
      if (put !== LEFT_OUT) fields.push([name, put])
      else if (inner.required?.includes(name)) return LEFT_OUT
    }
    return Object.fromEntries(fields)
  }
  const whole = at(schema, answer)
  return whole === LEFT_OUT ? undefined : whole
}
