/**
 * A short tour of the app (LIB-5, docs/agents/tours.md) is data: some pages, and steps that each name a place on one of them and a sentence. `Guide` walks
 * it and `TourCard` shows it. Studio and the Console have their own tours, words and rights; what is here knows none of them.
 */

/** `Words` are the keys of texts, `Need` a right or a part of the app: the app says whether the person has it. */
export interface TourPage {
  /** `o/:org/studio/store`: what a part with a colon stands for can be anything, and an address that names the same part again has the same there. */
  address: string
  /** Stands on the page once it has read what it shows. Before that nothing is missing on it. */
  ready: string
}

export interface TourPlace<Words extends string> {
  /** A selector. */
  at: string
  says: Words
}

export interface TourStep<Words extends string, Need extends string> {
  /** In letters and `_`. It is kept with the person, so it stays. */
  id: string
  /** The name of the page on which it stands. */
  on: string
  /** The first one that is on the page. When none is, the step is left out. */
  places: readonly TourPlace<Words>[]
  needs?: Need
}

export interface Tour<Words extends string = string, Need extends string = string> {
  /** In letters and `_`, and it stays. */
  id: string
  title: Words
  /** In the offer: what it shows. */
  about: Words
  /** Whoever does not have it is not offered the tour, and does not find it under Help. */
  needs?: Need
  pages: Readonly<Record<string, TourPage>>
  /** At most seven. The first one stands where the tour is offered. */
  steps: readonly TourStep<Words, Need>[]
}

export type Parts = Readonly<Record<string, string>>

/** What the parts with a colon stand for in this address. Null: it is another page. */
export function partsOf(pattern: string, address: string): Parts | null {
  const [want, have] = [pattern.split('/'), address.split('/')]
  if (want.length !== have.length) return null
  const parts: Record<string, string> = {}
  for (const [i, part] of want.entries()) {
    const value = have[i]!
    if (value === '') return null
    if (part.startsWith(':')) parts[part.slice(1)] = value
    else if (part !== value) return null
  }
  return parts
}

/** The address with these parts. Null: one of them is not known. */
export function addressOf(pattern: string, parts: Parts): string | null {
  const filled = pattern.split('/').map((part) => (part.startsWith(':') ? parts[part.slice(1)] : part))
  return filled.includes(undefined) ? null : filled.join('/')
}
