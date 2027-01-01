/**
 * Several places, one number: what is counted the same way is one number with all its places, whatever they call it. What has the same name and is counted in another way is a question for a
 * person, and nobody here chooses (DRF-2, docs/cloud/company-map-drafts.md).
 */
import type { PlaceNumber } from './places.ts'
import { isSame } from './same.ts'

export interface NumberGroup {
  /** The same in each run, as long as its first place is there. */
  id: string
  name: string
  title: string
  unit: string | null
  /** What other places call it. */
  also: string[]
  /** The first one is the best place to hold it against: a view that counts by time, before one without a time. */
  places: PlaceNumber[]
}
export interface Groups {
  groups: NumberGroup[]
  /** The ids of groups that share a name. */
  conflicts: string[][]
}

const ORDER = { view: 0, procedure: 1, answer: 2, question: 3 } as const
/** A month is over soon, and has enough in it. */
const TIMES = { month: 0, quarter: 1, week: 2, day: 3, year: 4 } as const
/** What everybody can look at comes first, then what can be held against a time that is over. */
const rankOf = ({ place, day, isSum, by }: PlaceNumber): number => ORDER[place.kind] * 20 + (isSum || by.length === 0 ? 0 : 10) + (day?.shown && day.unit ? TIMES[day.unit] : 5)
export const idOfPlace = ({ place, column }: Pick<PlaceNumber, 'place' | 'column'>): string => `${place.connection} ${place.id} ${column}`

export function groupNumbers(numbers: readonly PlaceNumber[]): Groups {
  const all: PlaceNumber[][] = []
  for (const one of numbers.toSorted((a, b) => rankOf(a) - rankOf(b))) {
    const own = all.find(([first]) => first!.place.connection === one.place.connection && isSame(first!.measure, one.measure))
    if (own) own.push(one)
    else all.push([one])
  }
  const groups = all.map((places): NumberGroup => {
    // a question that somebody asked says "sum" where the view says "UMSATZ_EUR"
    const [first] = places
    const day = places.find((one) => one.said.day !== undefined) ?? first!
    return { id: idOfPlace(first!), name: first!.name, title: first!.title, unit: first!.unit ?? places.find(({ unit }) => unit !== null)?.unit ?? null, also: [...new Map(places.filter((one) => one.place.name !== null && one.name !== first!.name).map((one) => [one.name, one.title])).values()], places: day === first ? places : [day, ...places.filter((one) => one !== day)] }
  })
  const conflicts = [...Map.groupBy(groups.filter(({ name }) => name !== ''), ({ name }) => name).values()].flatMap((same) => (same.length > 1 ? [same.map(({ id }) => id)] : []))
  return { groups, conflicts }
}
