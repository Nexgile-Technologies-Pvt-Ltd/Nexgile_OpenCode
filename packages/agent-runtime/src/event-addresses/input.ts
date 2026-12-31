/**
 * What a run begins with, out of what another system has sent (FLW-2, #2063). The area says which value stands where in the message. A system writes
 * numbers as texts and texts as numbers, and one entry of a list without the list: what fits without guessing is turned into what the workflow names.
 */
import type { DataSchema, ObjectData } from '@nexgile/agent-spec/schema'
import { valueOfText } from '@nexgile/agent-spec/xml'
import type { Json } from '../contracts/json.ts'
import { type FoundEvent, type Message, timeOf, valueAt } from './forms.ts'
import { textOfBody } from './message.ts'
import { placeInBody, readPlace } from './place.ts'
import type { EventAddress } from './setting.ts'

export type Mapping = NonNullable<EventAddress['input']>

/** Without a mapping, the message itself is the input. */
export function inputOf(mapping: Mapping | undefined, event: FoundEvent, message: Pick<Message, 'headerOf'>, shape: ObjectData): Json {
  if (mapping === undefined) return event.body
  const input: Record<string, Json> = {}
  for (const [name, given] of Object.entries(mapping)) {
    const field = Object.hasOwn(shape.properties, name) ? shape.properties[name]! : null
    // a release after the setting was made may have no such value any more. Whoever looks at the address is told
    if (!field) continue
    if ('value' in given) {
      input[name] = given.value
      continue
    }
    const found = valueAt(readPlace(given.from), event, message)
    // that a system writes "null" for what it does not have is no value of its own, unless the workflow asks for exactly that
    const isThere = found !== undefined && (found !== null || (given.or === undefined && field.nullable === true))
    if (isThere) input[name] = given.from === 'body' && field.type === 'string' && typeof found === 'object' ? textOfBody(found) : asField(found, field)
    else if (given.or !== undefined) input[name] = given.or
  }
  return input
}

/**
 * Which connections the run works with, as the area says for this address. A word that nobody has written down names no choice, and the start is refused:
 * with the usual one, the event of one company would be done with the account of another one.
 */
export function choicesOfEvent(all: EventAddress['connections'], event: FoundEvent, message: Pick<Message, 'headerOf'>): Record<string, string> | undefined {
  if (all === undefined) return undefined
  return Object.fromEntries(Object.entries(all).flatMap(([name, { key, from, keys = {} }]) => {
    if (key !== undefined) return [[name, key]]
    const found = valueAt(readPlace(from!), event, message)
    if (found === undefined || found === null || found === '') return []
    const word = typeof found === 'object' ? '' : String(found)
    return [[name, Object.hasOwn(keys, word) ? keys[word]! : NO_CHOICE]]
  }))
}
/** No key can be this. */
export const NO_CHOICE = ''

const MOMENT = /^(\d{4}-\d\d-\d\d)[T ]\d\d:\d\d/

/** The value as this field of the workflow wants it, where only one reading is possible. Everything else stays as it is, and the check of the input says what is wrong. */
export function asField(value: Json, field: DataSchema): Json {
  if (value === null) return value
  switch (field.type) {
    case 'string':
      if (field.format === 'date-time' && typeof value === 'number') return isoOf(value) ?? value
      // the day on which it was for the system that says so
      if (field.format === 'date' && typeof value === 'string') return MOMENT.exec(value)?.[1] ?? value
      // an amount that is a number of JSON is taken as a text later, with the digits that it has
      return (typeof value === 'number' || typeof value === 'boolean') && field.format !== 'decimal' ? String(value) : value
    case 'integer':
    case 'boolean': return typeof value === 'string' ? (valueOfText(value, field) ?? value) : value
    case 'array': return Array.isArray(value) ? value.map((one) => asField(one, field.items)) : [asField(value, field.items)]
    case 'object': {
      if (typeof value !== 'object' || Array.isArray(value)) return value
      return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, Object.hasOwn(field.properties, name) ? asField(one, field.properties[name]!) : one]))
    }
  }
}

function isoOf(value: number): string | null {
  const at = timeOf(value)
  const date = at === null ? null : new Date(at)
  return date === null || Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/** Where in the message a value of the run comes from, for whoever reads why it does not fit. Null: it is a fixed value, or the message itself is the input. */
export function placeOfField(mapping: Mapping | undefined, path: ReadonlyArray<string | number>): string | null {
  const [name, ...rest] = path
  if (mapping === undefined) return placeInBody(path)
  const given = typeof name === 'string' && Object.hasOwn(mapping, name) ? mapping[name]! : undefined
  if (!given || !('from' in given)) return null
  return `${given.from}${placeInBody(rest).slice('body'.length)}`
}

