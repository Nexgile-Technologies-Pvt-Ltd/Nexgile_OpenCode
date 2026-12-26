/** Lists and objects in each other. Deeper than any form or answer of a system goes: a value that does is refused at the door, not passed over. */
export const DEPTH_MAX = 200

/** What goes too deep ends later in an overflow of the stack, in the middle of a step. So this one looks without calling itself. */
export function isTooDeep(value: unknown): boolean {
  let level = [value]
  for (let depth = 0; level.length > 0; depth++) {
    const next: unknown[] = []
    for (const node of level) if (typeof node === 'object' && node !== null) for (const item of Object.values(node)) if (typeof item === 'object' && item !== null) next.push(item)
    if (next.length > 0 && depth + 1 >= DEPTH_MAX) return true
    level = next
  }
  return false
}
