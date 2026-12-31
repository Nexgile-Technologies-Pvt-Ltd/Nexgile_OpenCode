/**
 * How far a number may move by itself (MSR-4). The agent writes a page in one go, so what it does in one sentence of a page
 * it does in most of them: forty criteria of one page say as little as one throw, not as much as forty. So the pages are
 * what chance draws here, and not the sentences (the estimate of a ratio over clusters).
 */
import type { Evidence } from '../count.ts'

/** What a page has of a number: how many count, and among how many. */
type Page = [n: number, of: number]

/** The same page for all its sentences; what stands on no page (a request, a planted mistake) is drawn on its own. */
const pageOf = (e: Evidence): string => e.page ?? e.pageName ?? `${e.id ?? ''} ${e.words}`

/**
 * For each part of a number how much its `n` varies between two runs of one program: a variance, so that parts add up.
 * `counted` holds the sentences that `n` counts. `among` holds those of `of`, where they are others (criteria for each
 * requirement). Null for a part with one page alone: a single throw does not say how far the next one goes.
 */
export function spreadsOf(runs: readonly string[], counted: readonly Evidence[], among: readonly Evidence[] = counted): Array<number | null> {
  return runs.map((run) => {
    const byPage = new Map<string, Page>()
    const add = (list: readonly Evidence[], place: 0 | 1, counts: (e: Evidence) => boolean) => {
      for (const e of list) {
        if (e.run !== run) continue
        const page = byPage.get(pageOf(e)) ?? [0, 0]
        if (counts(e)) page[place]++
        byPage.set(pageOf(e), page)
      }
    }
    add(counted, 0, (e) => e.counts)
    add(among, 1, () => true)
    const pages = [...byPage.values()]
    if (pages.length < 2) return null
    const sum = (of: (page: Page) => number) => pages.reduce((total, page) => total + of(page), 0)
    const share = sum(([n]) => n) / Math.max(1, sum(([, of]) => of))
    return (pages.length / (pages.length - 1)) * sum(([n, of]) => (n - share * of) ** 2)
  })
}
