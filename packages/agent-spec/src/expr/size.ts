/**
 * How large a value may become. What a step hands on can hold the value of an earlier step several times, and that one can too: written down,
 * such a value doubles with each step, although each of them takes no room of its own as long as nobody writes it down.
 */
import { VALUE_LIMIT } from '../schema/limits.ts'
import type { ExprProblem } from './problem.ts'
import type { Json } from './values.ts'

/** The characters of a value, written as JSON. Infinity: it has more than `most`, and nobody has counted how many. */
export function sizeOf(value: Json, most: number = Infinity): number {
  let size = 0
  const open: Json[] = [value]
  while (open.length > 0) {
    const next = open.pop()!
    if (typeof next === 'string') size += next.length + 2
    else if (typeof next !== 'object') size += next === true ? 4 : next === false ? 5 : String(next).length
    else if (next === null) size += 4
    else if (Array.isArray(next)) {
      size += Math.max(2, next.length + 1)
      for (const item of next) open.push(item)
    } else {
      const names = Object.keys(next)
      size += Math.max(2, names.length + 1)
      for (const name of names) {
        size += name.length + 3
        open.push(next[name]!)
      }
    }
    if (size > most) return Infinity
  }
  return size
}

/** Why a value cannot be handed on, or null. */
export function whyTooLarge(value: Json): ExprProblem | null {
  return sizeOf(value, VALUE_LIMIT) > VALUE_LIMIT ? TOO_LARGE : null
}

export const TOO_LARGE: ExprProblem = {
  code: 'value_too_large',
  message: `This would hold more than ${VALUE_LIMIT / 1_000_000} million characters, and no value of a run may be larger. Hand on only the fields that are needed, or a part of the list at a time.`,
  from: 0, to: 0,
}
