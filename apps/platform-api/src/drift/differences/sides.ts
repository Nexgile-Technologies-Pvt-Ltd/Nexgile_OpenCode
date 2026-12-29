/** DFT-4: which side of a decided difference is right, and which ones have to change. */
import type { DifferenceState } from '@nexgile/platform-client'
import { differIn, sidesAgree } from '@nexgile/spec-model/differences'
import type { PlaceRow } from './store.ts'

type Decided = { state: DifferenceState; rightPosition: number | null }

/**
 * The place whose words are right: the one that the person named; else what the answer says, the first requirement (then design)
 * against the code, or the code against the documents. Null when that place is no longer there.
 */
export function rightPlaceOf<P extends Pick<PlaceRow, 'position' | 'kind' | 'goneAt'>>(d: Decided, places: readonly P[]): P | null {
  const there = places.filter((p) => p.goneAt === null)
  if (d.rightPosition !== null) return there.find((p) => p.position === d.rightPosition) ?? null
  const kinds = d.state === 'code_wrong' ? (['requirement', 'design'] as const) : d.state === 'text_wrong' ? (['code'] as const) : []
  for (const kind of kinds) {
    const place = there.find((p) => p.kind === kind)
    if (place) return place
  }
  return null
}

type Said = Pick<PlaceRow, 'says' | 'value'>

/** Whether these two of a difference's places say the same of what it is about; null: nobody can tell. */
export const sayTheSame = (a: Said, b: Said, places: readonly Said[]): boolean | null => sidesAgree([a, b], differIn(places))

/** The places that say something else than the right one, as far as nobody can tell that they agree: the code, or the documents. */
export const otherPlacesOf = <P extends Pick<PlaceRow, 'position' | 'kind' | 'goneAt' | 'says' | 'value'>>(right: P, places: readonly P[], of: 'code' | 'text'): P[] =>
  places.filter((p) => p.position !== right.position && p.goneAt === null && (p.kind === 'code') === (of === 'code') && sayTheSame(right, p, places) !== true)
