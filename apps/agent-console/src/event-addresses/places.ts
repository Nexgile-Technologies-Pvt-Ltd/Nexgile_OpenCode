/** The places in a message, for whoever chooses from an example which of them becomes which value of the run (docs/agents/event-addresses.md). */
import { parseJson } from '@nexgile/agent-spec/json-text'

export type Step = string | number
/** A name that can stand without quotation marks. */
const PLAIN = /^[A-Za-z_$][\w$-]*$/
/** `body.customer.id` for `['customer', 'id']`, as the setting has it. */
export const placeIn = (way: readonly Step[]): string => `body${way.map((step) => (typeof step === 'number' ? `[${step}]` : PLAIN.test(step) ? `.${step}` : `[${JSON.stringify(step)}]`)).join('')}`

const MOST_PLACES = 300
const MOST_DEEP = 8
/** Every value of a message by its place, those of the first row of a list alone. Without the message itself. */
export function placesIn(body: unknown): string[] {
  const found: string[] = []
  const walk = (value: unknown, way: readonly Step[]): void => {
    if (found.length >= MOST_PLACES || way.length > MOST_DEEP) return
    if (way.length > 0) found.push(placeIn(way))
    if (Array.isArray(value)) {
      if (value.length > 0) walk(value[0], [...way, 0])
    } else if (typeof value === 'object' && value !== null) for (const [name, one] of Object.entries(value)) walk(one, [...way, name])
  }
  walk(body, [])
  return found
}

/** One line of a message as people read it, and the value to which it belongs. */
export interface Line {
  text: string
  place: string
}
/** The message as JSON, line by line, each with the place of what begins in it. The end of a group has that of the group. */
export function linesOf(body: unknown): Line[] {
  const lines: Line[] = []
  const walk = (value: unknown, way: readonly Step[], before: string, after: string, deep: string): void => {
    const place = placeIn(way)
    const isList = Array.isArray(value)
    const all: Array<[Step, unknown]> = isList ? value.map((one, at) => [at, one]) : typeof value === 'object' && value !== null ? Object.entries(value) : []
    if (all.length === 0) return void lines.push({ text: `${deep}${before}${JSON.stringify(value) ?? 'null'}${after}`, place })
    lines.push({ text: `${deep}${before}${isList ? '[' : '{'}`, place })
    all.forEach(([step, one], at) => walk(one, [...way, step], isList ? '' : `${JSON.stringify(step)}: `, at < all.length - 1 ? ',' : '', `${deep}  `))
    lines.push({ text: `${deep}${isList ? ']' : '}'}${after}`, place })
  }
  walk(body, [], '', '', '')
  return lines
}

/** The first line to which a place belongs: that of its value, or of the group in which it is missing. `isThere`: the value itself. Null: the place is not in the body, such as a header. */
export function lineOfPlace(lines: readonly Line[], place: string): { at: number; isThere: boolean } | null {
  if (!/^body(?:[.[]|$)/.test(place)) return null
  const exact = lines.findIndex((one) => one.place === place)
  if (exact >= 0) return { at: exact, isThere: true }
  let best = -1
  lines.forEach((one, at) => {
    if ((place.startsWith(`${one.place}.`) || place.startsWith(`${one.place}[`)) && one.place.length > (lines[best]?.place.length ?? -1)) best = at
  })
  return best < 0 ? null : { at: best, isThere: false }
}
/** What is missing there: `id` of `body.customer.id`. */
export const lastOf = (place: string): string => /(?:\.([^.[\]]+)|\[("?)(.*?)\2\])$/.exec(place)?.slice(1).filter((part) => part !== undefined && part !== '"').at(-1) || place

/** Where somebody writes a message as JSON. Null: it is none. */
export function messageIn(text: string): { body: unknown } | null {
  try {
    return { body: parseJson(text) }
  } catch {
    return null
  }
}
