/**
 * What texts hold of the kinds that only their meaning gives away. Two small models find them, and each is asked only where the area does something with one
 * of its kinds.
 */
import { type ContentShape, PLACE_MEANINGS } from '../../contracts/index.ts'
import type { FoundPlace } from '../places/find-places.ts'
import { outsideCodes } from './codes.ts'
import { type FoundMeaning, MEANING_KINDS } from './find-meanings.ts'
import type { MeaningFinder } from './finder.ts'

export type FoundByMeaning = FoundMeaning | FoundPlace
export interface AskedByMeaning {
  has(kind: ContentShape): boolean
  /** How strict the area is with a kind, as a number. */
  strictWith?: (kind: ContentShape) => number
}

/** `noNames`: names are looked for although nobody asks for them, in `others` too. The answers for `others` stand behind those for `texts`, and hold names alone. */
export async function findByMeaning(finder: Pick<MeaningFinder, 'find' | 'places'>, texts: readonly string[], asked: AskedByMeaning, { others = [], noNames = false, signal }: { others?: readonly string[]; noNames?: boolean; signal?: AbortSignal } = {}): Promise<FoundByMeaning[][]> {
  const asksNames = noNames || MEANING_KINDS.some((kind) => asked.has(kind))
  const asksPlaces = PLACE_MEANINGS.some((kind) => asked.has(kind))
  const nothing = () => texts.map(() => [])
  const [names, places] = await Promise.all([
    asksNames ? finder.find([...texts, ...others], signal) : nothing(),
    asksPlaces ? finder.places(texts, signal) : nothing(),
  ])
  return names.map((found, i) => outsideCodes(i < texts.length ? texts[i]! : others[i - texts.length]!, places[i]?.length ? joined(found, oneOfEach(places[i], asked), asked) : found))
}

/** Of what a word can be, the likeliest that the area does something with: `Kent` is a county and a town, and a rule for towns holds for it too. */
function oneOfEach(places: readonly FoundPlace[], asked: AskedByMeaning): FoundPlace[] {
  const out: FoundPlace[] = []
  for (const one of places) {
    const last = out.at(-1)
    if (asked.has(one.kind) && !(last && last.start === one.start && last.end === one.end)) out.push(one)
  }
  return out
}

/**
 * `Weber GmbH` is an organisation, and the Weber in it no person; so is a word that is hardly a name and surely a town. The other way round `Anna Weber` stays
 * somebody, whatever a part of the name can be. Nothing goes through because of it: the area must be as strict with the one as with the other.
 */
function joined(names: readonly FoundMeaning[], places: readonly FoundPlace[], asked: AskedByMeaning): FoundByMeaning[] {
  const strict = (kind: ContentShape): number => asked.strictWith?.(kind) ?? 0
  const over = (one: FoundByMeaning, other: FoundByMeaning) => one.start < other.end && other.start < one.end
  const isAround = (one: FoundByMeaning, other: FoundByMeaning) => one.start <= other.start && one.end >= other.end && one.end - one.start > other.end - other.start
  const isOther = (name: FoundMeaning, place: FoundPlace) => name.kind === 'name' && strict(place.kind) >= strict('name') && ((place.kind === 'organisation' && isAround(place, name)) || (name.isHardlyAName === true && place.start <= name.start && place.end >= name.end))
  const kept = names.filter((name) => !places.some((place) => isOther(name, place)))
  return [...kept, ...places.filter((place) => !kept.some((name) => asked.has(name.kind) && name.kind !== 'address' && over(name, place) && !isAround(place, name)))].sort((a, b) => a.start - b.start)
}
