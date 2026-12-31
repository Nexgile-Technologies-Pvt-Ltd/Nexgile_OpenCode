/**
 * Made-up nights of one program (MSR-4), as far apart as two real runs of one commit were on 30 December 2026: the pages of
 * a night are drawn from the pages that those two runs wrote. `two-runs-of-one-program.json` holds of each page how many
 * sentences counted among how many, and no word of it.
 */
import { depthNumber, type Evidence } from '../../specs-depth/count.ts'
import { withSpread } from '../../specs-depth/nights/night.ts'
import type { Night } from '../../specs-depth/nights/shape.ts'
import { NUMBER_IDS, type NumberId } from '../../specs-depth/targets.ts'
import { madeUpNight } from './nights.ts'
import real from './two-runs-of-one-program.json'

type Page = [n: number, of: number]
type OfPages = keyof typeof real.pages
type Whole = keyof typeof real.whole

/** The same numbers for the same seed, between 0 and 1. */
export function dice(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let x = Math.imul(state ^ (state >>> 15), 1 | state)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return ((x ^ (x >>> 14)) >>> 0) / 4_294_967_296
  }
}

const mean = (of: readonly number[]) => of.reduce((a, b) => a + b, 0) / of.length
const oneOf = <T>(list: readonly T[], roll: () => number): T => list[Math.floor(roll() * list.length)]!
const bell = (roll: () => number) => Math.sqrt(-2 * Math.log(1 - roll())) * Math.cos(2 * Math.PI * roll())
/** How many of something rare there are in a run that has `rate` of them on the average. */
function rare(rate: number, roll: () => number): number {
  let [n, left] = [0, roll()]
  while (left > Math.exp(-rate)) {
    left *= roll()
    n++
  }
  return n
}

/** `change` gives a page another number of sentences that count, as a worse program would. */
export function nightLikeThose(at: string, roll: () => number, change: (id: NumberId, page: Page) => Page = (_id, page) => page): Night {
  const evidence = new Map<NumberId, Evidence[]>()
  const sentences = (run: string, page: number, howMany: number, counting: number): Evidence[] => Array.from({ length: howMany }, (_, i) => ({ counts: i < counting, words: String(i), run, page: `${run} ${page}` }))
  const parts = (id: OfPages) => {
    const [a, b] = real.pages[id] as unknown as Array<Record<string, Page[]>>
    return Object.keys(a!).map((run) => {
      const both = [...a![run]!, ...b![run]!]
      const pages = Array.from({ length: oneOf([a![run]!, b![run]!], roll).length }, () => change(id, oneOf(both, roll)))
      const isRatio = id === 'criteriaPerRequirement'
      evidence.set(id, [...(evidence.get(id) ?? []), ...pages.flatMap(([n, of], p) => sentences(run, p, of, isRatio ? of : n))])
      if (isRatio) evidence.set('criteria', [...(evidence.get('criteria') ?? []), ...pages.flatMap(([n], p) => sentences(run, p, n, n))])
      return { run, n: pages.reduce((sum, [n]) => sum + n, 0), of: pages.reduce((sum, [, of]) => sum + of, 0) }
    })
  }
  const whole = (id: Whole): number => {
    const [a, b] = real.whole[id] as [number, number]
    // half the difference of two runs, times the root of two, is how far one of them is from the middle
    return id === 'cost' || id === 'time' ? mean([a, b]) + (bell(roll) * Math.abs(a - b)) / Math.SQRT2 : rare(mean([a, b]), roll)
  }
  const night = madeUpNight({ at })
  const number = (id: NumberId): Night['numbers'][NumberId] => {
    if (id in real.whole) return depthNumber(id, [{ run: 'shop', n: whole(id as Whole), of: null }], [])
    if (!(id in real.pages)) return night.numbers[id]
    return withSpread(id, depthNumber(id, parts(id as OfPages), []), (of) => evidence.get(of) ?? [])
  }
  return { ...night, numbers: Object.fromEntries(NUMBER_IDS.map((id) => [id, number(id)])) }
}

/** So many nights of one program, one after the other. */
export const nightsLikeThose = (count: number, roll: () => number): Night[] => Array.from({ length: count }, (_, i) => nightLikeThose(new Date(Date.parse('2027-01-20T02:14:00Z') + i * 86_400_000).toISOString(), roll))
