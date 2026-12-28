/** A value that can be written down as JSON and read back as the same value. Everything that has to survive a restart is one. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
export type JsonObject = { [key: string]: Json }

/** An amount of money or another exact number, as text: `"5000.00"`. Never a floating point number. */
export type Decimal = string
/** A point in time as text in UTC: `"2027-01-31T09:30:00.000Z"`. */
export type Time = string

/**
 * Why a value is not JSON, with the place in it, or null when it is. `JSON.stringify` would change such a value without a word: a `Date`
 * becomes a text, `NaN` becomes null, and a function or `undefined` disappears. An engine refuses it instead.
 */
export function notJson(value: unknown): string | null {
  const parents = new Set<object>()
  const look = (at: unknown, place: string): string | null => {
    if (at === null || typeof at === 'boolean' || typeof at === 'string') return null
    if (typeof at === 'number') return Number.isFinite(at) ? null : `${place} is ${at}`
    if (typeof at !== 'object') return `${place} is ${at === undefined ? 'undefined' : `a ${typeof at}`}`
    if (parents.has(at)) return `${place} contains itself`
    parents.add(at)
    try {
      if (Array.isArray(at)) {
        for (let i = 0; i < at.length; i++) {
          const problem = look(at[i], `${place}[${i}]`)
          if (problem) return problem
        }
        return null
      }
      const prototype = Object.getPrototypeOf(at)
      if (prototype !== Object.prototype && prototype !== null) return `${place} is a ${prototype.constructor?.name ?? 'class'}`
      for (const [key, inner] of Object.entries(at)) {
        const problem = look(inner, `${place}.${key}`)
        if (problem) return problem
      }
      return null
    } finally {
      parents.delete(at)
    }
  }
  return look(value, 'the value')
}

/** Whether a value from outside has at most so many levels. It does not call itself, so a deep one does no harm here, and would later. */
export function isNoDeeperThan(value: unknown, levels: number): boolean {
  let level: unknown[] = [value]
  for (let depth = 0; level.length > 0; depth++) {
    if (depth > levels) return false
    level = level.flatMap((one) => (typeof one === 'object' && one !== null ? Object.values(one) : []))
  }
  return true
}
