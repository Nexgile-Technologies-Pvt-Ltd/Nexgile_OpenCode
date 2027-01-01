/** A thousand pairs of columns that are put together by chance. Each side writes the same numbers in a way of its own, so the right answer is known. */
import { expect, test } from 'bun:test'
import { findRule } from '../find-rule.ts'
import { KeyReadingSchema } from '@nexgile/agent-spec/schema'
import { keyBy, readingOf } from '../rule.ts'
import { chance } from '../shape.ts'
import type { RawKey } from '../tried.ts'
import { numbers } from './pairs.ts'

const SEED = Number(process.env.SEED ?? 20_270_101)
const PAIRS = 1_000

test('the rule of a thousand pairs that are made by chance', () => {
  const next = chance(SEED)
  const of = <T>(all: readonly T[]): T => all[next(all.length)]!
  const wrong: unknown[] = []
  let refused = 0
  for (let pair = 0; pair < PAIRS; pair++) {
    const size = 60 + next(240)
    const wide = of([10_000, 100_000, 10_000_000, 2_000_000_000])
    const all = numbers(size, 1, wide, 1 + next(1e9))
    const isHex = next(6) === 0
    const core = (n: number) => (isHex ? (n * 65_537 + 10_000_019).toString(16) : String(n))
    /** One way to write a number. */
    const way = () => {
      const start = of(['', '', '', 'C-', 'K', 'DE-', 'cust/', 'A.B.', '2024-', '49'])
      const end = of(['', '', '', '', '-01', '.0', '/DE', ' X'])
      const length = of([0, 0, isHex ? 0 : 10, isHex ? 0 : 12])
      const isSmall = next(2) === 0
      return (n: number) => { const text = `${start}${core(n).padStart(length, '0')}${end}`; return isSmall ? text.toLowerCase() : text.toUpperCase() }
    }
    const [left, right] = [way(), way()]
    const without = next(4) === 0 ? Math.floor(size * 0.3) : 0
    const [lead, other] = [all.map((n): RawKey => [left(n)]), all.slice(without).map((n): RawKey => [right(n)]).reverse()]
    const found = findRule({ keys: lead, isKey: true }, { keys: other, isKey: true })
    const shown = () => ({ pair, lead: lead.at(-1)![0], other: right(all.at(-1)!), found })
    if (!found.ok) { refused++; wrong.push(shown()); continue }
    for (const { rule } of [found.lead, found.other]) expect(KeyReadingSchema.safeParse(readingOf(rule, ['a']).reading).error?.issues).toBeUndefined()
    const there = new Map(other.map((key) => [keyBy(found.other.rule, key)!, key[0]!]))
    // each key finds the one of its own number, and those without a partner find none
    if (all.some((n, at) => there.get(keyBy(found.lead.rule, [left(n)])!) !== (at < without ? undefined : right(n)))) wrong.push(shown())
  }
  if (wrong.length > 0) console.log(wrong.length, refused, JSON.stringify(wrong.slice(0, 8), null, 1))
  expect(wrong.length).toBeLessThanOrEqual(PAIRS / 100)
  expect(wrong.length - refused).toBe(0)
}, 60_000)
