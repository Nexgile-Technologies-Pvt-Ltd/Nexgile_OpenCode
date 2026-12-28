/** What the program and the process of the small model say to each other: one JSON object in a line. */
import type { FoundMeaning } from './find-meanings.ts'
import { MEANING_KINDS } from './find-meanings.ts'

export interface FinderRequest {
  id: number
  texts: readonly string[]
}

/** `at`: it works on a long text, and nobody has to think that it hangs. */
export type FinderAnswer = { ready: true } | { at: number } | { id: number; found: ReadonlyArray<readonly number[]> }

/** Three numbers for each find: its kind, where it begins and where it ends. */
export const asNumbers = (found: readonly FoundMeaning[]): number[] => found.flatMap(({ kind, start, end }) => [MEANING_KINDS.indexOf(kind), start, end])

export function fromNumbers(numbers: ArrayLike<number>): FoundMeaning[] {
  const found: FoundMeaning[] = []
  for (let i = 0; i + 2 < numbers.length; i += 3) found.push({ kind: MEANING_KINDS[numbers[i]!]!, start: numbers[i + 1]!, end: numbers[i + 2]! })
  return found
}
