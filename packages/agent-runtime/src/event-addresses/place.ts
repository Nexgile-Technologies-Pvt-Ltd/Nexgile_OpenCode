/**
 * Where something stands in a message of another system (FLW-2, #2063): `body.customer.id`, `body.items[0].sku`, `body["@odata.type"]`,
 * `headers.x-shopify-shop-domain`, and `event`, `id` and `at` of the event itself. An administrator picks one from a message that has come.
 */
import type { Json } from '../contracts/json.ts'

export type Step = string | number
export type Place = { of: 'body'; way: Step[] } | { of: 'headers'; name: string } | { of: 'event' | 'id' | 'at' }

export const LONGEST_PLACE = 500
const MOST_STEPS = 30
/** A name that can stand without quotation marks. */
const PLAIN = /^[A-Za-z_$][\w$-]*$/
const HEADER = /^[a-z0-9][a-z0-9-]{0,99}$/
const STEP = /\.([A-Za-z_$][\w$-]*)|\[(\d{1,6})\]|\[("(?:[^"\\]|\\.)*")\]/y

/** Null: it is no place. */
export function readPlace(text: string): Place | null {
  if (text.length > LONGEST_PLACE) return null
  if (text === 'event' || text === 'id' || text === 'at') return { of: text }
  if (text.startsWith('headers.')) {
    const name = text.slice('headers.'.length).toLowerCase()
    return HEADER.test(name) ? { of: 'headers', name } : null
  }
  if (!text.startsWith('body')) return null
  const way: Step[] = []
  let at = 'body'.length
  while (at < text.length) {
    STEP.lastIndex = at
    const found = STEP.exec(text)
    if (!found || way.length === MOST_STEPS) return null
    const [, name, number, quoted] = found
    if (name !== undefined) way.push(name)
    else if (number !== undefined) way.push(Number(number))
    else {
      try {
        way.push(JSON.parse(quoted!) as string)
      } catch {
        return null
      }
    }
    at = STEP.lastIndex
  }
  return { of: 'body', way }
}

/** `body.customer.id` for `['customer', 'id']`. */
export const placeInBody = (way: readonly Step[]): string => `body${way.map((step) => (typeof step === 'number' ? `[${step}]` : PLAIN.test(step) ? `.${step}` : `[${JSON.stringify(step)}]`)).join('')}`

/** Undefined: nothing stands there. An own field alone: what every object of a program has is no part of a message. */
export function valueIn(body: Json, way: readonly Step[]): Json | undefined {
  let value: Json | undefined = body
  for (const step of way) {
    if (typeof value !== 'object' || value === null) return undefined
    if (Array.isArray(value)) value = typeof step === 'number' ? value[step] : undefined
    else value = Object.hasOwn(value, String(step)) ? (value as Record<string, Json>)[String(step)] : undefined
  }
  return value
}

/** How far the way goes, for whoever looks for what is missing: `['customer']` when there is a customer without an id. */
export function reachedIn(body: Json, way: readonly Step[]): Step[] {
  let length = 0
  while (length < way.length && valueIn(body, way.slice(0, length + 1)) !== undefined) length++
  return way.slice(0, length)
}
