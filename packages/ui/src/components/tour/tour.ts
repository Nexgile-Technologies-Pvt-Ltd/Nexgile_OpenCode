/**
 * A short tour of the app (LIB-5, docs/agents/tours.md) is data: some pages, and steps that each name a place on one of them and a sentence. `Guide` walks
 * it and `TourCard` shows it. Studio and the Console have their own tours, words and rights; what is here knows none of them.
 */

/** `Words` are the keys of texts, `Need` a right or a part of the app: the app says whether the person has it. */
export interface TourPage {
  /**
   * `o/:org/studio/store`: what a part with a colon stands for can be anything, and an address that names the same part again has the same there. With a query,
   * such as `?chat=:chat`, it is only a page that has these words in its query. Without one the query does not matter. With a star at its end, `work/:area/chat/*`, it is
   * every page below it too.
   */
  address: string
  /** What a part stands for while nobody knows it, such as `{ chat: 'new' }`. */
  usual?: Parts
  /** Stands on the page once it has read what it shows. Before that nothing is missing on it. */
  ready: string
}

export interface TourPlace<Words extends string> {
  /** A selector. */
  at: string
  says: Words
  /** There is nothing behind it to show, such as in a list that is empty: the tour ends with this step. */
  isEnd?: true
}

export interface TourStep<Words extends string, Need extends string> {
  /** In letters and `_`. It is kept with the person, so it stays. */
  id: string
  /** The name of the page on which it stands. */
  on: string
  /** The first one that is on the page. When none is, the step is left out. */
  places: readonly TourPlace<Words>[]
  /** The place leads to the page of the next step, such as the first line of a list, and "Next" presses it. It may only open something, and never change anything. */
  leads?: true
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

const cut = (address: string): [path: string[], query: Array<[name: string, value: string]>] => {
  const [path = '', query = ''] = address.split('?')
  return [path.split('/'), [...new URLSearchParams(query)]]
}

/** What the parts with a colon stand for in this address, and the star. Null: it is another page. */
export function partsOf(pattern: string, address: string): Parts | null {
  const [[want, asked], [have, query]] = [cut(pattern), cut(address)]
  if (want.at(-1) === '*') {
    const above = partsOf(want.slice(0, -1).join('/'), have.slice(0, want.length - 1).join('/'))
    return above && { ...above, '*': have.slice(want.length - 1).join('/') }
  }
  if (want.length !== have.length) return null
  const pairs = [...want.map((part, i) => [part, have[i]] as const), ...asked.map(([name, part]) => [part, query.find(([one]) => one === name)?.[1]] as const)]
  const parts: Record<string, string> = {}
  for (const [part, value] of pairs) {
    if (!value) return null
    if (part.startsWith(':')) parts[part.slice(1)] = value
    else if (part !== value) return null
  }
  return parts
}

/** The address with these parts. Null: one of them is not known. */
export function addressOf(pattern: string, parts: Parts): string | null {
  if (pattern.endsWith('/*')) {
    const above = addressOf(pattern.slice(0, -2), parts)
    return above && (parts['*'] ? `${above}/${parts['*']}` : above)
  }
  const names = [...pattern.matchAll(/(?<=[/=]|^):(\w+)/g)].map(([, name]) => name!)
  return names.some((name) => parts[name] === undefined) ? null : pattern.replace(/(?<=[/=]|^):(\w+)/g, (_, name: string) => parts[name]!)
}
