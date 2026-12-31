/**
 * Two runs beside each other (MSR-4): what got better and worse, and the pages that changed most, line by line.
 * `bun run specs:depth compare <a> <b>` tells the first in the terminal and writes both as one HTML file.
 */
import { diffLines, sideBySideRows, type SideBySideRow } from '../../packages/shared/src/artifacts/version-diff.ts'
import { nameKey } from './count.ts'
import { changesOf, type Change } from './nights/change.ts'
import { PRODUCT_TITLES, type CountedProduct, type Night } from './nights/shape.ts'
import { KINDS_WITH_REQUIREMENTS, requirementsOf } from './read-page.ts'
import type { RunExport, RunPage } from './shape.ts'

/** Of so many words that two pages have, this share has to be the same, or they are two pages and not one with another name */
const SAME_PAGE = 0.35
/** Or this share of the words of their names: "Match an invoice with its order", "Matching an invoice with its order" */
const SAME_NAME = 0.7
/** So many pages stand side by side */
export const PAGES_SHOWN = 12

export interface PagePair {
  product: CountedProduct
  /** Null: the page is only in the other run */
  before: RunPage | null
  after: RunPage | null
  /** Words that are in one of both only */
  changed: number
  /** How many criteria it has in each run */
  criteria: [number, number]
}

export interface Comparison {
  before: Night
  after: Night
  changes: Change[]
  /** The pages that changed most first, those that stayed the same left out. Null when a run's pages are not on this machine. */
  pages: PagePair[] | null
  same: number
}

export type Written = Partial<Record<CountedProduct, RunExport>>

const wordsOf = (text: string): Map<string, number> => {
  const out = new Map<string, number>()
  for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) out.set(word, (out.get(word) ?? 0) + 1)
  return out
}
type Words = ReadonlyMap<string, number>
const size = (words: Words) => [...words.values()].reduce((a, b) => a + b, 0)
const shared = (a: Words, b: Words) => [...a].reduce((sum, [word, n]) => sum + Math.min(n, b.get(word) ?? 0), 0)

/**
 * Which page of one run is which of the other: by its name and place, by its name, else the one whose name or text
 * says most of the same. */
export function pairPages(before: readonly RunPage[], after: readonly RunPage[]): Array<[RunPage | null, RunPage | null]> {
  const pairs: Array<[RunPage | null, RunPage | null]> = []
  let olds = [...before]
  let news = [...after]
  const take = (key: (p: RunPage) => string) => {
    const byKey = new Map<string, RunPage[]>()
    for (const p of olds) byKey.set(key(p), [...(byKey.get(key(p)) ?? []), p])
    const taken = new Set<RunPage>()
    news = news.filter((p) => {
      const old = byKey.get(key(p))?.shift()
      if (!old) return true
      taken.add(old)
      pairs.push([old, p])
      return false
    })
    olds = olds.filter((p) => !taken.has(p))
  }
  take((p) => [p.kind, ...p.path, p.name].map(nameKey).join('\n'))
  take((p) => [p.kind, p.name].map(nameKey).join('\n'))
  const inWords = (of: (p: RunPage) => string) => new Map([...olds, ...news].map((p): [RunPage, Words] => [p, wordsOf(of(p))]))
  const names = inWords((p) => p.name)
  const words = inWords((p) => `${p.name} ${p.markdown}`)
  const share = (x: Words, y: Words) => (2 * shared(x, y)) / Math.max(1, size(x) + size(y))
  const alike = olds.flatMap((a) =>
    news.filter((b) => b.kind === a.kind || [a, b].every((p) => KINDS_WITH_REQUIREMENTS.has(p.kind))).map((b) => {
      const byName = share(names.get(a)!, names.get(b)!)
      return { a, b, share: Math.max(share(words.get(a)!, words.get(b)!), byName >= SAME_NAME ? byName : 0) }
    }),
  )
  const done = new Set<RunPage>()
  for (const { a, b, share } of alike.toSorted((p, q) => q.share - p.share)) {
    if (share < SAME_PAGE || done.has(a) || done.has(b)) continue
    done.add(a).add(b)
    pairs.push([a, b])
  }
  return [...pairs, ...olds.filter((p) => !done.has(p)).map((p): [RunPage, null] => [p, null]), ...news.filter((p) => !done.has(p)).map((p): [null, RunPage] => [null, p])]
}

const criteriaOf = (page: RunPage | null): number => (page ? requirementsOf(page).reduce((sum, r) => sum + r.criteria.length, 0) : 0)

export function comparePages(before: Written, after: Written): { pages: PagePair[]; same: number } {
  const all = (Object.keys(PRODUCT_TITLES) as CountedProduct[]).flatMap((product) => {
    const [a, b] = [before[product], after[product]].map((e) => e?.pages.filter((p) => !p.starter) ?? null)
    // a product that one run did not write is no page that went away
    if (!a || !b) return []
    return pairPages(a, b).map(([x, y]): PagePair => {
      const [u, v] = [wordsOf(x?.markdown ?? ''), wordsOf(y?.markdown ?? '')]
      return { product, before: x, after: y, changed: size(u) + size(v) - 2 * shared(u, v), criteria: [criteriaOf(x), criteriaOf(y)] }
    })
  })
  const isSame = (p: PagePair) => p.before !== null && p.after !== null && p.before.markdown === p.after.markdown
  const nameOf = (p: PagePair) => (p.after ?? p.before)!.name
  return { same: all.filter(isSame).length, pages: all.filter((p) => !isSame(p)).toSorted((p, q) => q.changed - p.changed || (nameOf(p) < nameOf(q) ? -1 : 1)) }
}

export function compareNights(before: Night, after: Night, written: [Written, Written] | null): Comparison {
  return { before, after, changes: changesOf(before, after), ...(written ? comparePages(...written) : { pages: null, same: 0 }) }
}

/** The lines of a pair as the two columns show them. */
export const rowsOf = (p: PagePair): SideBySideRow[] => sideBySideRows(diffLines(p.before?.markdown ?? '', p.after?.markdown ?? ''))
