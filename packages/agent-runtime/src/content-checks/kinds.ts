/** The words of the content checks (SHP-3) that stay inside this folder. The ones that others use are in `../contracts/content.ts`. */

import type { ContentPlace, ContentShape } from '../contracts/index.ts'

/** Places whose text somebody outside wrote: a sign in it is not ours. */
export const OUTSIDE_PLACES: ReadonlySet<ContentPlace> = new Set<ContentPlace>(['input', 'from_outside'])

/** One value's place in a text: `text.slice(start, end)`. Stays in memory. */
export interface ContentHit {
  kind: ContentShape
  start: number
  end: number
  /** The value in one spelling, so that the same card with and without spaces is the same value. */
  value: string
}

/** Places that one finding, mark or gap names; `count` says how many there are in all. */
export const PATHS_MAX = 20
