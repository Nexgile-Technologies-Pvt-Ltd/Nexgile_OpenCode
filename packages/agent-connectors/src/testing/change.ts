/** For tests: an answer of an example with something else at one place. */
import type { Json, JsonObject } from '../json.ts'
import { type Place, stepsOf } from '../schema/index.ts'

/** The value with `put` at a place. What is on the way there and missing is made. */
export function withAt(value: Json | undefined, place: Place | undefined, put: Json, run: Readonly<Record<string, string | null | undefined>> = {}): Json {
  const at = (inside: Json | undefined, steps: ReadonlyArray<string | number>): Json => {
    if (steps.length === 0) return put
    const [first, ...rest] = steps as [string | number, ...Array<string | number>]
    const name = String(first).replace(/\$\{run\.(\w+)\}/g, (_, one: string) => run[one] ?? '')
    if (Array.isArray(inside)) return inside.map((one, index) => (first === '*' || String(index) === name ? at(one, rest) : one))
    const fields = (typeof inside === 'object' && inside !== null ? inside : {}) as JsonObject
    return { ...fields, [name]: at(Object.hasOwn(fields, name) ? fields[name] : undefined, rest) }
  }
  return at(value, place === undefined ? [] : stepsOf(place))
}
