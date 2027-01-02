/**
 * Several places, one number: what is counted the same way is one number with all its places, whatever they call it. What has the same name and is counted in another way is a question for a
 * person, and nobody here chooses (DRF-2, docs/cloud/company-map-drafts.md).
 *
 * What a model read out of a paper stands beside what a view counts: when both say the same, the view has the value and the paper the words, and else a person chooses. What a model read out of the
 * tables alone is nobody's word, so it goes when somebody counts something of this name already.
 */
import type { PlaceNumber } from './places.ts'
import { calledIn } from './names.ts'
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

const ORDER = { view: 0, procedure: 1, answer: 2, question: 3, paper: 4, table: 5 } as const
/** A month is over soon, and has enough in it. */
const TIMES = { month: 0, quarter: 1, week: 2, day: 3, year: 4 } as const
/** What everybody can look at comes first, then what can be held against a time that is over. */
const rankOf = ({ place, day, isSum, by }: PlaceNumber): number => ORDER[place.kind] * 20 + (isSum || by.length === 0 ? 0 : 10) + (day?.shown && day.unit ? TIMES[day.unit] : 5)
export const idOfPlace = ({ place, column }: Pick<PlaceNumber, 'place' | 'column'>): string => `${place.connection} ${place.id} ${column}`
/** Nobody counts it anywhere: only a model said so, out of a paper or out of the tables. */
export const isOfModel = ({ places }: Pick<NumberGroup, 'places'>): boolean => places.every(({ model }) => model !== undefined)

export function groupNumbers(numbers: readonly PlaceNumber[]): Groups {
  const all: PlaceNumber[][] = []
  for (const one of numbers.toSorted((a, b) => rankOf(a) - rankOf(b))) {
    const own = all.find(([first]) => first!.place.connection === one.place.connection && isSame(first!.measure, one.measure))
    if (own) own.push(one)
    else all.push([one])
  }
  const every = all.map((places): NumberGroup => {
    const [first] = places
    const day = places.find((one) => one.said.day !== undefined) ?? first!
    // a question that somebody asked says "sum" where the view says "UMSATZ_EUR", and people say "turnover"
    const named = places.find(({ model }) => model !== undefined) ?? first!
    const called = places.filter((one) => one.place.name !== null && one.name !== named.name).map((one) => [one.name, one.title] as const)
    return {
      id: idOfPlace(first!), name: first!.name, title: named.title, unit: first!.unit ?? places.find(({ unit }) => unit !== null)?.unit ?? null,
      also: [...new Map([...called, ...(named.model?.also ?? []).map((word) => [calledIn(word, null).name, word] as const)]).values()], places: day === first ? places : [day, ...places.filter((one) => one !== day)],
    }
  })
  const found = every.filter((one) => !isOfModel(one))
  const near = new Map(every.flatMap((one) => (isOfModel(one) ? [[one, found.filter((other) => isCalledLike(one, other))] as const] : [])))
  const groups = every.filter((one) => !(near.get(one)?.length && one.places.every(({ place }) => place.kind === 'table')))
  // "BELEGE" of a view is what a paper calls "Invoices", counted in another way: whichever way counts, people know it by the word of the paper
  for (const one of groups) {
    const same = one.places.some(({ model }) => model !== undefined) ? [] : [...near].flatMap(([said, others]) => (others.length === 1 && others[0] === one ? [said] : []))
    if (same.length !== 1 || calledIn(same[0]!.title, null).name === calledIn(one.title, null).name) continue
    one.also = [...new Set([one.title, ...one.also])].filter((word) => word !== same[0]!.title)
    one.title = same[0]!.title
  }
  const conflicts = [...Map.groupBy(groups.filter(({ name }) => name !== ''), ({ name }) => name).values()].flatMap((same) => (same.length > 1 ? [same.map(({ id }) => id)] : []))
  for (const one of groups) {
    const others = (near.get(one) ?? []).map(({ id }) => id)
    if (others.length === 0) continue
    const own = conflicts.find((ids) => ids.includes(one.id)) ?? conflicts.find((ids) => others.some((id) => ids.includes(id)))
    if (own) own.push(...[one.id, ...others].filter((id) => !own.includes(id)))
    else conflicts.push([...others, one.id])
  }
  return { groups, conflicts }
}
/** By one of its names, or because the model said that it is this one and that it is counted in another way. */
function isCalledLike(one: NumberGroup, other: NumberGroup): boolean {
  const names = new Set(one.places.flatMap(({ name, place, model }) => [name, ...(place.kind === 'paper' ? model!.also.map((word) => calledIn(word, null).name) : [])]))
  return (other.name !== '' && names.has(other.name)) || one.places.some(({ means }) => means === other.id)
}
