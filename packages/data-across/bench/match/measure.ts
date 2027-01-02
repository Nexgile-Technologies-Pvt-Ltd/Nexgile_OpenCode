/**
 * How many pairs are right, on made-up lists whose truth is known.
 *
 *   bun packages/data-across/bench/match/measure.ts                    three lists of 4,000 and 4,000
 *   bun packages/data-across/bench/match/measure.ts --seeds 1,2 --left 20000 --right 20000 --both 15000 --show 10
 */
import { parseArgs } from 'node:util'
import { type Borders, cleanRecord, decide, type FoundPair, outcomesOf } from '../../src/match/index.ts'
import { makeLists, type MadeLists, type Trap } from './lists.ts'

export interface Measured {
  /** Pairs that the program takes by itself, and how many of them are right. */
  sure: number
  sureRight: number
  /** Pairs at which somebody should look, and how many of them are right. */
  look: number
  lookRight: number
  /** True pairs of the lists. */
  truth: number
  /** Of them found as sure or to look at, with the right partner. */
  found: number
  precision: number
  recall: number
  ms: number
}
export function score({ left, right, truth }: MadeLists, pairs: readonly FoundPair[], ms: number): Measured {
  const isRight = (pair: FoundPair): boolean => truth.get(left[pair.left]![0]) === right[pair.right]![0]
  const sure = pairs.filter(({ result }) => result === 'same')
  const look = pairs.filter(({ result }) => result === 'look')
  const [sureRight, lookRight] = [sure.filter(isRight).length, look.filter(isRight).length]
  return { sure: sure.length, sureRight, look: look.length, lookRight, truth: truth.size, found: sureRight + lookRight, precision: sure.length === 0 ? 1 : sureRight / sure.length, recall: truth.size === 0 ? 1 : (sureRight + lookRight) / truth.size, ms: Math.round(ms) }
}
export function measure(lists: MadeLists, borders?: Borders): { measured: Measured; pairs: FoundPair[]; learned: ReturnType<typeof decide>['learned'] } {
  const begun = performance.now()
  const { pairs, learned } = decide(lists.left.map(cleanRecord), lists.right.map(cleanRecord), { borders })
  return { measured: score(lists, pairs, performance.now() - begun), pairs, learned }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { seeds: { type: 'string', default: '1,2,3' }, left: { type: 'string', default: '4000' }, right: { type: 'string', default: '4000' }, both: { type: 'string', default: '3000' }, people: { type: 'string', default: '0.35' }, born: { type: 'boolean', default: false }, show: { type: 'string', default: '0' }, curve: { type: 'boolean', default: false } } })
  const bins = new Map<number, [all: number, right: number]>()
  for (const seed of values.seeds.split(',').map(Number)) {
    const lists = makeLists({ seed, left: Number(values.left), right: Number(values.right), both: Number(values.both), people: Number(values.people), withBorn: values.born })
    const { measured, pairs, learned } = measure(lists)
    console.log(`seed ${seed}: sure ${measured.sureRight} of ${measured.sure} right (${(100 * measured.precision).toFixed(2)} %), to look at ${measured.look} (${measured.lookRight} right), found ${measured.found} of ${measured.truth} (${(100 * measured.recall).toFixed(2)} %), ${measured.ms} ms, partnered ${learned.partnered.toFixed(3)}, nearby ${learned.nearby.toFixed(3)}`)
    const { left, right, truth, traps } = lists
    for (const pair of pairs) {
      const bin = Math.min(19, Math.floor(pair.sure * 20))
      const [all, good] = bins.get(bin) ?? [0, 0]
      bins.set(bin, [all + 1, good + (truth.get(left[pair.left]![0]) === right[pair.right]![0] ? 1 : 0)])
    }
    const show = Number(values.show)
    if (show > 0) {
      const say = (row: readonly (string | null)[] | undefined) => (row ?? []).map((value) => value ?? '·').join(' | ')
      console.log('— sure and wrong')
      for (const pair of pairs.filter((one) => one.result === 'same' && truth.get(left[one.left]![0]) !== right[one.right]![0]).slice(0, show)) console.log(`${pair.sure.toFixed(3)} ${traps.get(left[pair.left]![0])}\n   ${say(left[pair.left])}\n   ${say(right[pair.right])}\n   true: ${say(right.find(([key]) => key === truth.get(left[pair.left]![0])))}\n   ${JSON.stringify(outcomesOf(pair.pattern))}`)
      console.log('— not found')
      const found = new Set(pairs.map((pair) => `${left[pair.left]![0]} ${right[pair.right]![0]}`))
      const missed = left.filter(([key]) => truth.has(key) && !found.has(`${key} ${truth.get(key)}`))
      const count = new Map<Trap, number>()
      for (const [key] of missed) count.set(traps.get(key)!, (count.get(traps.get(key)!) ?? 0) + 1)
      console.log(Object.fromEntries(count))
      for (const row of missed.slice(0, show)) console.log(`${traps.get(row[0])}\n   ${say(row)}\n   ${say(right.find(([key]) => key === truth.get(row[0])))}`)
    }
  }
  if (values.curve) for (const [bin, [all, good]] of [...bins].sort(([a], [b]) => a - b)) console.log(`${(bin / 20).toFixed(2)}–${((bin + 1) / 20).toFixed(2)}: ${good} of ${all} right (${((100 * good) / all).toFixed(0)} %)`)
}
