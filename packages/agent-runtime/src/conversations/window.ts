/** Which messages of a conversation the model reads word for word (CHT-5), and which ones have no room any more. Pure. */

/** So many characters of the messages before the last one go to the model with each new one, the newest of them. The newest goes in any case. */
export const MOST_BEFORE = 40_000
/** Of one message. A longer one keeps its beginning and its end. */
export const MOST_OF_A_MESSAGE = 12_000
/** So many messages come on top before the next summary is made: not each message has to pay for one. */
const ON_TOP = 3
/** Answers that wait for a person. They stay word for word, because a summary would not hear how they end. */
const MOST_WAITING = 10

export interface PastTurn {
  number: number
  /** Characters of the message and its answer. */
  size: number
  /** Its answer waits for a person. */
  waits: boolean
}

/** Both in their order. No turn stands in both, and none is missing. */
export interface Window<Turn> {
  near: Turn[]
  older: Turn[]
}

/**
 * `turns`: those that stand in no summary yet, in their order. `last`: so many the package wants word for word. `isSummed`: the others go into a
 * summary, and are not left out.
 */
export function fitHistory<Turn extends PastTurn>(turns: readonly Turn[], { last, isSummed, most = MOST_BEFORE }: { last: number; isSummed: boolean; most?: number }): Window<Turn> {
  const waiting = new Set(isSummed ? turns.filter(({ waits }) => waits).slice(-MOST_WAITING) : [])
  const others = turns.filter((turn) => !waiting.has(turn))
  const held = sizeOf([...waiting])
  if (isSummed && others.length <= last + ON_TOP && sizeOf(others) + held <= most) return { near: [...turns], older: [] }
  // after a summary there is room for more, or the next message would need another one at once
  let left = (isSummed ? Math.floor(most / 2) : most) - held
  let from = others.length
  while (from > 0 && others.length - from < last) {
    const { size } = others[from - 1]!
    if (size > left && from < others.length) break
    left -= size
    from--
  }
  const near = new Set([...waiting, ...others.slice(from)])
  return { near: turns.filter((turn) => near.has(turn)), older: turns.filter((turn) => !near.has(turn)) }
}

const sizeOf = (turns: readonly PastTurn[]): number => turns.reduce((sum, { size }) => sum + size, 0)
