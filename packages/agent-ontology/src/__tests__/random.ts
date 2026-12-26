/** Numbers for tests with made-up input: the same ones for the same seed, so that a failure can be looked at again. */
export function randomFrom(seed: number) {
  let state = seed
  const below = (n: number): number => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return Math.floor((((state >>> 8) & 0xffffff) / 0x1000000) * n) }
  return { below, one: <T>(list: readonly T[]): T => list[below(list.length)]!, shuffle: <T>(list: readonly T[]): T[] => { const left = [...list]; return list.map(() => left.splice(below(left.length), 1)[0]!) } }
}
export type Random = ReturnType<typeof randomFrom>
