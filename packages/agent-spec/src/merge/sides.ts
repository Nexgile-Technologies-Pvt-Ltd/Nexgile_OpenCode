/** Whose words stand where two changes do not go together: decided for all places at once, or for each one by a person who saw both (BLD-9). */
import type { Side, Words } from './sequence.ts'
import type { Place } from './yaml-file.ts'

/** For every place, or for each one. Undefined: nobody has decided about it. */
export type Prefer = Words | ((place: Place) => Words | undefined)

export const sideAt = (prefer: Prefer | undefined, place: Place): Words | undefined => (typeof prefer === 'function' ? prefer(place) : prefer)

/** What a person said about one place of a file, which is named as the conflict was. */
export interface Decision extends Pick<Place, 'path' | 'what' | 'nth'> {
  file: string
  take: Side
}

const keyOf = ({ path, what, nth = 0 }: Pick<Place, 'path' | 'what' | 'nth'>): string => JSON.stringify([what, nth, ...path])

/** The decisions about one file, as joining asks for them. Of two about the same place the later one counts. */
export function sidesOf(decisions: readonly Decision[], file: string): (place: Place) => Side | undefined {
  const known = new Map(decisions.flatMap(one => (one.file === file ? [[keyOf(one), one.take] as const] : [])))
  return place => known.get(keyOf(place))
}
