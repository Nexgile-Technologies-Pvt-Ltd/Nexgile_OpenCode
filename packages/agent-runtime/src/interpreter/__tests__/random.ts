export interface Random {
  /** A whole number from 0 up to and without `end`. */
  below(end: number): number
  pick<T>(from: readonly T[]): T
  shuffle<T>(list: readonly T[]): T[]
}

/** Numbers that look random and are the same for the same seed (mulberry32), so that a failure can be made again. */
export function randomFrom(seed: number): Random {
  let state = seed | 0
  const below = (end: number): number => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296) * end)
  }
  return {
    below,
    pick: from => from[below(from.length)]!,
    shuffle(list) {
      const all = [...list]
      for (let i = all.length - 1; i > 0; i--) {
        const other = below(i + 1)
        ;[all[i], all[other]] = [all[other]!, all[i]!]
      }
      return all
    },
  }
}
