/** What the program and the process of the small model say to each other: one JSON object in a line. */
import type { FoundMeaning } from './find-meanings.ts'
import { MEANING_KINDS } from './find-meanings.ts'
import { type FoundPlace, PLACE_KINDS } from '../places/find-places.ts'

/**
 * `meanings`: names, addresses and user names. `places`: towns, countries, regions, organisations and jobs (`../places/find-places.ts`). `harms`: what can
 * hurt people (`../harm/find-harms.ts`).
 */
export type LooksFor = 'meanings' | 'places' | 'harms'

export interface FinderRequest {
  id: number
  for: LooksFor
  texts: readonly string[]
}

/**
 * For each text the numbers of what it holds: of `meanings` and `places` four for each find, of `harms` how many sentences there are of each
 * subject and level. `at`: it works on a long text, and nobody has to think that it hangs.
 */
export type FinderAnswer = { ready: true } | { at: number } | { id: number; found: ReadonlyArray<readonly number[]> }

const NUMBERS = 4
const hundredths = (sure: number): number => Math.round(sure * 100)

/** For each find its kind, where it begins, where it ends, and how sure it is in hundredths. The number behind the last kind is a name that is more likely a thing. */
export const asNumbers = (found: readonly FoundMeaning[]): number[] => found.flatMap(({ kind, start, end, sure, isHardlyAName }) => [isHardlyAName ? MEANING_KINDS.length : MEANING_KINDS.indexOf(kind), start, end, hundredths(sure)])

export function fromNumbers(numbers: ArrayLike<number>): FoundMeaning[] {
  const found: FoundMeaning[] = []
  for (let i = 0; i + NUMBERS <= numbers.length; i += NUMBERS) {
    const [kind, start, end, sure] = [MEANING_KINDS[numbers[i]!], numbers[i + 1]!, numbers[i + 2]!, numbers[i + 3]! / 100]
    found.push(kind === undefined ? { kind: 'name', start, end, sure, isHardlyAName: true } : { kind, start, end, sure })
  }
  return found
}

/** The same for a town or a job. */
export const placesAsNumbers = (found: readonly FoundPlace[]): number[] => found.flatMap(({ kind, start, end, sure }) => [PLACE_KINDS.indexOf(kind), start, end, hundredths(sure)])

export function placesFromNumbers(numbers: ArrayLike<number>): FoundPlace[] {
  const found: FoundPlace[] = []
  for (let i = 0; i + NUMBERS <= numbers.length; i += NUMBERS) found.push({ kind: PLACE_KINDS[numbers[i]!]!, start: numbers[i + 1]!, end: numbers[i + 2]!, sure: numbers[i + 3]! / 100 })
  return found
}
