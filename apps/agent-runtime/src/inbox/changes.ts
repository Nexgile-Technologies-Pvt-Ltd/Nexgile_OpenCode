/** What is different between two values, field by field: a person sees at once why they are asked again. */
import type { Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import { canonicalJson } from '@nexgile/agent-runtime/ledger'

export interface Difference {
  /** The names on the way to the field: `['lines', '0', 'price']`. Empty: the whole value. */
  path: string[]
  /** Left out: it was not there. */
  before?: Json
  now?: Json
}

const isObject = (value: Json | undefined): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)

/** At most `most` differences, in the order of the fields; those that are new come last. */
export function differences(before: Json | undefined, now: Json | undefined, most: number): Difference[] {
  const found: Difference[] = []
  const go = (path: string[], one: Json | undefined, other: Json | undefined): void => {
    if (found.length >= most) return
    if (one !== undefined && other !== undefined && canonicalJson(one) === canonicalJson(other)) return
    const both = isObject(one) && isObject(other) ? ([one, other] as const) : Array.isArray(one) && Array.isArray(other) ? ([{ ...one }, { ...other }] as unknown as readonly [JsonObject, JsonObject]) : null
    if (!both || path.length >= 20) {
      found.push({ path, ...(one === undefined ? {} : { before: one }), ...(other === undefined ? {} : { now: other }) })
      return
    }
    for (const name of new Set([...Object.keys(both[0]), ...Object.keys(both[1])])) go([...path, name], Object.hasOwn(both[0], name) ? both[0][name] : undefined, Object.hasOwn(both[1], name) ? both[1][name] : undefined)
  }
  go([], before, now)
  return found
}
