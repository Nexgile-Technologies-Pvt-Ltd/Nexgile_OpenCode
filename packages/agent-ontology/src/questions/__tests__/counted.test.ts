/** How many fixed numbers are not above the one of a row, out of texts of digits. What a database makes of it: `working-days-tests.ts` of the Runtime. */
import { expect, test } from 'bun:test'
import { countedInTexts } from '../counted.ts'

/** The same expression for a program, so that each number can be tried: `(case when a then b when c then d else e end)` is `(a ? b : c ? d : e)` there. */
const asProgram = (sorted: readonly number[]): ((n: number) => number) => {
  const sql = countedInTexts('n', sorted, (text, from, length) => `digits('${text}', ${from}, ${length})`)
  const program = sql.replaceAll('(case when ', '(').replaceAll(' when ', ' : ').replaceAll(' then ', ' ? ').replaceAll(' else ', ' : ').replaceAll(' end)', ')')
  const digits = (text: string, from: number, length: number): number => {
    const found = text.slice(from - 1, from - 1 + length)
    if (from < 1 || found.length !== length) throw new Error(`There is nothing at ${from} of "${text}".`)
    return Number(found)
  }
  return new Function('digits', 'floor', `return (n) => ${program}`)(digits, Math.floor) as (n: number) => number
}
let seed = 7
const random = (below: number): number => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return Math.floor((seed / 2_147_483_648) * below) }

test('each number from before the first one to behind the last one is counted as somebody counts who looks at all of them', () => {
  const lists: number[][] = [[5], [5, 6], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [100, 9_999], [1, 2, 3, 4_000, 4_001, 90_000]]
  for (let n = 0; n < 60; n++) lists.push([...new Set(Array.from({ length: 1 + random(120) }, () => random(n % 2 === 0 ? 400 : 5_000)))].sort((a, b) => a - b))
  for (const sorted of lists) {
    const counted = asProgram(sorted)
    const wrong: number[] = []
    const end = sorted.at(-1)! + 3
    for (let n = sorted[0]! - 3; n <= end; n += end > 6_000 ? 7 : 1) if (counted(n) !== sorted.filter((one) => one <= n).length) wrong.push(n)
    for (const one of sorted) for (const n of [one - 1, one, one + 1]) if (counted(n) !== sorted.filter((other) => other <= n).length) wrong.push(n)
    expect([sorted, wrong]).toEqual([sorted, []])
  }
})

test('hundreds of them are a few texts, and a row looks at two or three of them', () => {
  const sorted = Array.from({ length: 400 }, (_, at) => 36_526 + at * 37 + (at % 5))
  const sql = countedInTexts('n', sorted, (text, from, length) => `digits('${text}', ${from}, ${length})`)
  const texts = [...sql.matchAll(/'(\d+)'/g)].map(([, text]) => text!)
  expect([texts.length <= 7, Math.max(...texts.map((text) => text.length)) <= 1_000, sql.length < 6_000]).toEqual([true, true, true])
})
