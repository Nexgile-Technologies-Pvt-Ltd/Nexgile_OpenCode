/** Which text of a value is encrypted or signed. Both sides have to write the same one, so `docs/agents/protect.md` says it in full for the partner. */
import type { Json } from '@nexgile/agent-spec/schema'

/** JSON with the fields of each object in the order of the alphabet and without spaces, so that the same value is always the same text. */
export function canonical(value: Json): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  return `{${Object.keys(value).sort().map((name) => `${JSON.stringify(name)}:${canonical(value[name]!)}`).join(',')}}`
}

/** A text as it is, and everything else as JSON. */
export const textOfValue = (value: Json): string => (typeof value === 'string' ? value : canonical(value))

/** What stands at a path. Of a list on the way, all of them. Undefined: nothing is there. */
export function fieldAt(value: Json, path: readonly string[]): Json | undefined {
  const [name, ...rest] = path
  if (name === undefined) return value
  if (Array.isArray(value)) {
    const found = value.flatMap((one) => fieldAt(one, path) ?? [])
    return found.length === 0 ? undefined : found
  }
  return typeof value === 'object' && value !== null && Object.hasOwn(value, name) ? fieldAt(value[name]!, rest) : undefined
}

/** The text of an item that is signed: the named fields that it has, by their names. */
export const textOfFields = (item: Json, fields: readonly string[]): string =>
  canonical(Object.fromEntries(fields.flatMap((field) => {
    const is = fieldAt(item, field.split('.'))
    return is === undefined ? [] : [[field, is] as const]
  })))
