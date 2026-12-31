/** The numbers of the values of a case that can be written in several ways: the same person, and the same day, keep one. */
import type { ContentKind } from '../contracts/index.ts'
import { Days } from './days/kept.ts'
import { People } from './persons.ts'

export interface Numbers {
  /** The number for a value, and the last one after it. */
  numberFor(value: string): { number: number; last: number }
}

/** `known`: those that the case has. `value`: null when the key that opens it is not here. `last`: the last number that was given, also when the values were deleted since. */
export const numbersFor = (kind: ContentKind, known: ReadonlyArray<{ number: number; value: string | null }>, last: number): Numbers => (kind === 'date' ? new Days(known, last) : new People(known, last))
