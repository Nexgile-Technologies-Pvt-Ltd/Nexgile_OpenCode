/** An answer that holds two texts beside each other, line by line, such as two versions of a page: taken apart so that the lines get their colours. */
import type { DataSchema, Json } from '@nexgile/agent-spec/schema'

export interface Line {
  /** `gone`: only the first text has it. `new`: only the second one. `same`: beside a change, so that somebody sees where it is. `left_out`: more that is the same. */
  kind: 'gone' | 'new' | 'same' | 'left_out'
  text: string
}
export interface Beside {
  lines: Line[]
  added: number
  gone: number
  /** What else the answer says, with its shape. */
  schema: DataSchema
  rest: Json
}

const PARTS = ['changes', 'linesNew', 'linesGone', 'isSame']
const KINDS: Readonly<Record<string, Line['kind']>> = { '-': 'gone', '+': 'new', ' ': 'same' }
const without = <T>(all: Readonly<Record<string, T>>): Record<string, T> => Object.fromEntries(Object.entries(all).filter(([name]) => !PARTS.includes(name)))

/** Null: the answer is something else. */
export function besideIn(schema: DataSchema, value: Json): Beside | null {
  if (schema.type !== 'object' || !PARTS.every((name) => Object.hasOwn(schema.properties, name))) return null
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const { changes, linesNew, linesGone } = value
  if (typeof changes !== 'string' || typeof linesNew !== 'number' || typeof linesGone !== 'number') return null
  const lines = changes === '' ? [] : changes.split('\n').map((line): Line => (line === '…' ? { kind: 'left_out', text: '…' } : { kind: KINDS[line[0]!] ?? 'same', text: line.slice(2) }))
  return { lines, added: linesNew, gone: linesGone, schema: { ...schema, properties: without(schema.properties), required: schema.required?.filter((name) => !PARTS.includes(name)) }, rest: without(value) }
}
