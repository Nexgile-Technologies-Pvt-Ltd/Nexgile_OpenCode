/**
 * Which pages of a run a planted mistake belongs to (MSR-3): an agent gives its pages names of its own, so the feature of the
 * answer sheet is seldom one of them. By the words of the mistake, where the name of a page counts most and a long page does
 * not come first for its length. It is a hint for somebody who looks, and no number is made of it.
 */
import type { Mistake, RunPage } from './shape.ts'

const wordsIn = (text: string): string[] =>
  (text.toLowerCase().match(/[\p{L}\p{N}]+(?:[.,]\p{N}+)*/gu) ?? []).filter((w) => w.length > 3 || /\p{N}/u.test(w)).map((w) => w.replace(/(?:ing|ation|ion|ies|ied|ed|es|al|s|e|y)$/u, ''))

/** The names of at most `most` pages of features, the nearest first. */
export function nearestPages(pages: readonly RunPage[], mistake: Mistake, alsoCalled: readonly string[] = [], most = 3): string[] {
  const read = pages
    .filter((p) => p.kind === 'feature')
    .map((p) => {
      const times = new Map<string, number>()
      const all = wordsIn(p.markdown)
      for (const w of all) times.set(w, (times.get(w) ?? 0) + 1)
      return { name: p.name, named: new Set(wordsIn(p.name)), times, long: all.length }
    })
  const usual = Math.max(1, read.reduce((sum, p) => sum + p.long, 0) / Math.max(1, read.length))
  const asked = new Set(wordsIn([mistake.title, mistake.what, mistake.feature].join(' ')))
  const beside = new Set(wordsIn([...alsoCalled, ...mistake.sources.map((s) => s.words)].join(' ')).filter((w) => !asked.has(w)))
  /** A word that stands on few pages says more than one that stands on all. */
  const rare = (has: (p: (typeof read)[number]) => boolean) => {
    const of = read.filter(has).length
    return of === 0 ? 0 : Math.log(1 + read.length / of)
  }
  const weights = [...asked, ...beside].map((w) => ({ w, times: asked.has(w) ? 2 : 1, inName: rare((p) => p.named.has(w)), inText: rare((p) => p.times.has(w)) }))
  return read
    .map((p) => ({
      name: p.name,
      near: weights.reduce((sum, { w, times, inName, inText }) => {
        const n = p.times.get(w) ?? 0
        return sum + times * ((p.named.has(w) ? 2 * inName : 0) + inText * ((n * 2.2) / (n + 1.2 * (0.25 + (0.75 * p.long) / usual))))
      }, 0),
    }))
    .filter((p) => p.near > 0)
    .sort((a, b) => b.near - a.near || (a.name < b.name ? -1 : 1))
    .slice(0, most)
    .map((p) => p.name)
}
