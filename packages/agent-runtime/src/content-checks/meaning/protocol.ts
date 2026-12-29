/** What the program and the process of the small model say to each other: one JSON object in a line. */
import type { FoundMeaning } from './find-meanings.ts'
import { MEANING_KINDS } from './find-meanings.ts'

/** `meanings`: names, addresses and user names. `harms`: what can hurt people (`../harm/find-harms.ts`). */
export type LooksFor = 'meanings' | 'harms'

export interface FinderRequest {
  id: number
  for: LooksFor
  texts: readonly string[]
}

/**
 * For each text the numbers of what it holds: of `meanings` three for each find (`asNumbers`), of `harms` how many sentences there are of each
 * subject and level. `at`: it works on a long text, and nobody has to think that it hangs.
 */
export type FinderAnswer = { ready: true } | { at: number } | { id: number; found: ReadonlyArray<readonly number[]> }

/** Three numbers for each find: its kind, where it begins and where it ends. The number behind the last kind is a name that is more likely a thing. */
export const asNumbers = (found: readonly FoundMeaning[]): number[] => found.flatMap(({ kind, start, end, isHardlyAName }) => [isHardlyAName ? MEANING_KINDS.length : MEANING_KINDS.indexOf(kind), start, end])

export function fromNumbers(numbers: ArrayLike<number>): FoundMeaning[] {
  const found: FoundMeaning[] = []
  for (let i = 0; i + 2 < numbers.length; i += 3) {
    const [kind, start, end] = [MEANING_KINDS[numbers[i]!], numbers[i + 1]!, numbers[i + 2]!]
    found.push(kind === undefined ? { kind: 'name', start, end, isHardlyAName: true } : { kind, start, end })
  }
  return found
}
