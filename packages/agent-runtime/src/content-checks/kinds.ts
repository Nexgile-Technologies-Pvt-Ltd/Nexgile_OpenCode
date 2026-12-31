/** The words of the content checks (SHP-3) that stay inside this folder. The ones that others use are in `../contracts/content.ts`. */

import type { ContentPlace, ContentShape } from '../contracts/index.ts'

/** Places whose text somebody outside wrote: a sign in it is not ours. */
export const OUTSIDE_PLACES: ReadonlySet<ContentPlace> = new Set<ContentPlace>(['input', 'from_outside'])

/** One value's place in a text: `text.slice(start, end)`. Stays in memory. */
export interface ContentHit {
  kind: ContentShape
  start: number
  end: number
  /** A card, an account or a phone number in one spelling, and everything else as it is written. */
  value: string
  /** How sure a small model is of it, from 0 to 1. Without it, the value has its shape, and nobody had to guess. */
  sure?: number
}

/** Places that one finding, mark or gap names; `count` says how many there are in all. */
export const PATHS_MAX = 20
