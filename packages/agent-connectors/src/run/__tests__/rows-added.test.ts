import { describe, expect, test } from 'bun:test'
import { marksAdded, rowsAdded } from '../rows-added.ts'

/** The new rows themselves. */
const added = (before: string, now: string): string => rowsAdded([...before], [...now]).map((at) => now[at]).join('')

describe('which rows of a list are new', () => {
  test.each([
    ['nothing', 'abc', 'abc', ''],
    ['one at the end', 'abc', 'abcx', 'x'],
    ['the first ones of an empty list', '', 'xy', 'xy'],
    ['one at the beginning', 'abc', 'xabc', 'x'],
    ['one in the middle', 'abc', 'abxc', 'x'],
    ['several in several places', 'abc', 'xaybcz', 'xyz'],
    ['one more of the same', 'aab', 'aaab', 'a'],
    ['the same row once more at the end', 'abc', 'abca', 'a'],
    ['all are gone', 'abc', '', ''],
    ['one is gone', 'abc', 'ac', ''],
    ['one was changed', 'abc', 'aXc', ''],
    ['all were changed', 'abc', 'XYZ', ''],
    ['the last one was changed, and one came behind it', 'abc', 'abXy', 'y'],
    ['one was changed, and one came at the end', 'abc', 'Xbcy', 'y'],
    ['one is gone, and one came somewhere else', 'abc', 'bcy', 'y'],
    ['one is gone, and one came before it', 'abcd', 'xabc', 'x'],
    ['sorted', 'abcd', 'dcba', ''],
    ['sorted, with a new one', 'abcd', 'dxcba', 'x'],
    ['sorted, and one was changed', 'abcd', 'dXba', ''],
    ['sorted, with the same row several times', 'aabbc', 'cabab', ''],
    ['sorted, with one more of the same', 'aabbc', 'cababa', 'a'],
  ])('%s', (_, before, now, wanted) => expect(added(before, now)).toBe(wanted))

  test('whatever comes and goes: without a change of a row, exactly the new ones are told, wherever they stand', () => {
    let seed = 7
    const random = (below: number) => (seed = (seed * 48_271) % 2_147_483_647) % below
    for (let time = 0; time < 2_000; time++) {
      const before = Array.from({ length: random(12) }, (_, at) => `old ${at}`)
      const now = before.slice()
      const come = Array.from({ length: random(5) }, (_, at) => `new ${at}`)
      for (const one of come) now.splice(random(now.length + 1), 0, one)
      expect(rowsAdded(before, now).map((at) => now[at]!).sort()).toEqual(come)
      // moved in any order, they are the same rows
      const mixed = now.map((one) => [random(1_000_000), one] as const).sort(([a], [b]) => a - b).map(([, one]) => one)
      expect(rowsAdded(before, mixed).map((at) => mixed[at]!).sort()).toEqual(come)
    }
  })

  test('never more rows than have come beyond those that were there, and each one is no old one', () => {
    let seed = 11
    const random = (below: number) => (seed = (seed * 48_271) % 2_147_483_647) % below
    const some = () => Array.from({ length: random(9) }, () => 'abcde'[random(5)]!)
    for (let time = 0; time < 5_000; time++) {
      const [before, now] = [some(), some()]
      const found = rowsAdded(before, now)
      expect(found).toEqual([...new Set(found)].sort((a, b) => a - b))
      expect(found.length).toBeGreaterThanOrEqual(now.length - before.length)
      expect(found.length).toBeLessThanOrEqual(now.length)
      if (before.length === 0) expect(found).toHaveLength(now.length)
      if (now.length === 0 || before.join() === now.join()) expect(found).toEqual([])
    }
  })

  test('with a mark of its own for each row, only one that was not there is new, wherever it stands and whatever went', () => {
    const added = (before: string, now: string) => marksAdded([...before], [...now]).map((at) => now[at]).join('')
    expect([added('abc', 'abc'), added('abc', 'cxa'), added('abc', 'xyz'), added('', 'ab'), added('abc', ''), added('ab', 'aab'), added('aab', 'ab')]).toEqual(['', 'x', 'xyz', 'ab', '', 'a', ''])
  })

  test('a long list costs next to nothing', () => {
    const before = Array.from({ length: 20_000 }, (_, at) => `row ${at}`)
    const now = [...before.map((one, at) => (at % 7 === 0 ? `${one} changed` : one)).reverse(), 'new']
    const start = performance.now()
    expect(rowsAdded(before, now)).toEqual([20_000])
    expect(rowsAdded(Array(20_000).fill('same'), [...Array(10_000).fill('same'), 'new', ...Array(10_000).fill('same')])).toEqual([10_000])
    expect(rowsAdded(['x', ...Array(20_000).fill('same'), 'y'], ['z', ...Array(20_000).fill('same'), 'w', 'v'])).toEqual([20_002])
    expect(performance.now() - start).toBeLessThan(2_000)
  })
})
