/**
 * Two people change the same thing (instructions, a rule, a scheduled task). Whoever saves says what they began from,
 * and the one who stores it holds that against what is stored now: `sameSaved`. Nothing, an empty text, an empty list
 * and a field that is not there are the same: one side writes them one way, the other side another.
 */
export function sameSaved(a: unknown, b: unknown): boolean {
  const left = something(a)
  const right = something(b)
  if (left === right) return true
  if (left === undefined || right === undefined || typeof left !== 'object' || typeof right !== 'object') return false
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((value, at) => sameSaved(value, right[at]))
  }
  const one = left as Record<string, unknown>
  const other = right as Record<string, unknown>
  return [...new Set([...Object.keys(one), ...Object.keys(other)])].every(key => sameSaved(one[key], other[key]))
}

/** The value, or undefined for what means "nothing". */
function something(value: unknown): unknown {
  if (value === null || value === undefined || value === '') return undefined
  if (typeof value !== 'object') return value
  if (Array.isArray(value)) return value.length === 0 ? undefined : value
  return Object.values(value).every(held => something(held) === undefined) ? undefined : value
}

/**
 * The fields that a form changes, out of the larger thing that is stored. Named one by one and not taken from what the
 * page sent: a field that was empty there is not sent at all, and that somebody filled it meanwhile would go unseen.
 */
export function pickSaved(from: object | null | undefined, fields: readonly string[]): Record<string, unknown> {
  const held = (from ?? {}) as Record<string, unknown>
  return Object.fromEntries(fields.map(key => [key, held[key]]))
}
