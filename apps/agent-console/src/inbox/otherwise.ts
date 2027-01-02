/** A field of what was sent, by its way, such as `address.city`. */
import { type Fields, insideOf, rowsOf } from '@nexgile/agent-spec/values'

/** One field as the page shows it beside the others: its name and its unit come from the package. */
export function rowOfField(field: string, value: unknown, fields: Fields) {
  const way = field.split('.')
  return rowsOf({ [way.at(-1)!]: value }, way.length === 1 ? fields : insideOf(way.slice(0, -1), fields)).rows[0]!
}

/** What stands at a field of what was sent. Undefined: nothing. */
export const valueAt = (input: unknown, field: string): unknown => field.split('.').reduce<unknown>((now, name) => (typeof now === 'object' && now !== null && Object.hasOwn(now, name) ? (now as Record<string, unknown>)[name] : undefined), input)
