/** Random numbers for tests that try things in any order: the same ones for the same seed, so that a failure can be repeated. */
export function randomOf(seed: number) {
  let a = seed * 0x9e3779b1
  const next = (): number => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
  return { chance: (part: number) => next() < part, one: <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)]! }
}
export type Random = ReturnType<typeof randomOf>
