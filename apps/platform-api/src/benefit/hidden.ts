/**
 * Which groups have no numbers of their own (CTL-11, docs/cloud/benefit.md, "Groups"). A group of under five people has none, because everybody would know
 * whose they are. All groups together are shown, so what is hidden could be worked out as the rest; so the hidden ones are always five people or more
 * together, and when they are not, the next smallest group is hidden with them.
 */
import { BENEFIT_LIMITS } from '@nexgile/platform-client'

/** The people who are in no group: they are treated as one. */
export const NO_GROUP = 'none'
export type Shown = 'shown' | 'small' | 'covers'

export interface PlaceSize {
  place: string
  /** How many people counted in it in this month. */
  people: number
}

export function shownPlaces(sizes: readonly PlaceSize[]): Map<string, Shown> {
  const least = BENEFIT_LIMITS.smallGroup
  // Nobody of the organisation is in no group: what is counted there is of people whom nobody here knows
  const isSmall = ({ place, people }: PlaceSize) => people < least && !(place === NO_GROUP && people === 0)
  const out = new Map<string, Shown>(sizes.map((s) => [s.place, isSmall(s) ? 'small' : 'shown']))
  const small = sizes.filter(isSmall)
  let hidden = small.reduce((n, s) => n + s.people, 0)
  const others = sizes.filter((s) => !isSmall(s) && s.people > 0).sort((a, b) => a.people - b.people || (a.place < b.place ? -1 : 1))
  while (small.length > 0 && hidden < least) {
    const next = others.shift()
    if (!next) break
    out.set(next.place, 'covers')
    hidden += next.people
  }
  return out
}
