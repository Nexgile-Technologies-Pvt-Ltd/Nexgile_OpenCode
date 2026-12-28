import { expect, test } from 'bun:test'
import { ENTRIES_OF_GROUP, firstGroups, inOrder, inOwnOrder, secondGroups, type RankEntry } from '../index.ts'

const claims = (count: number) => Array.from({ length: count }, (_, number) => ({ number, text: `Claim ${number}` }))
const mixed = <T>(list: readonly T[], seed: number): T[] => list.map((one, at) => ({ one, by: Math.imul(at + 1, seed * 2_654_435_761 + 1) >>> 0 })).sort((a, b) => a.by - b.by).map(({ one }) => one)
const pointsOf = (entries: readonly RankEntry[], of: (at: number) => number) => new Map(entries.map(({ at }) => [at, of(at)]))

test('each entry is looked at twice, 100 of them in at most 15 calls', () => {
  for (const [count, most] of [[1, 1], [2, 2], [20, 2], [21, 5], [50, 7], [100, 11], [5_000, 501]] as const) {
    const entries = inOwnOrder(claims(count))
    const first = firstGroups(entries)
    const second = secondGroups(entries, pointsOf(entries, (at) => at % 101))
    expect(first.length + second.length).toBeLessThanOrEqual(most)
    for (const look of [first, ...(count > 1 ? [second] : [])]) {
      expect(look.flat().map(({ at }) => at).toSorted((a, b) => a - b)).toEqual(claims(count).map(({ number }) => number))
      expect(Math.max(...look.map((group) => group.length))).toBeLessThanOrEqual(ENTRIES_OF_GROUP + 1)
    }
  }
  expect([firstGroups([]), secondGroups([], new Map()), inOrder([], [])]).toEqual([[], [], []])
})

test('the groups are the same in whatever order the list came', () => {
  const list = claims(50)
  const texts = (items: readonly { number: number }[]) => firstGroups(inOwnOrder(items as never)).map((group) => group.map(({ at }) => items[at]!.number))
  const once = texts(list)
  for (let seed = 1; seed <= 10; seed++) expect(texts(mixed(list, seed))).toEqual(once)
  // the order of the fields is no difference either
  expect(texts(mixed(list, 3).map(({ number, text }) => ({ text, number })))).toEqual(once)
})

test('those that came out near to each other stand together in the second look, the least first', () => {
  const entries = inOwnOrder(claims(40))
  const groups = secondGroups(entries, pointsOf(entries, (at) => at))
  expect(groups.map((group) => group.map(({ at }) => at))).toEqual([Array.from({ length: 10 }, (_, at) => at), Array.from({ length: 20 }, (_, at) => at + 10), Array.from({ length: 10 }, (_, at) => at + 30)])
})

test('a group has not more text than a model reads well, and an entry that is longer stands alone', () => {
  const long = (size: number) => ({ text: 'x'.repeat(size) })
  const sizes = firstGroups([...Array.from({ length: 3 }, (_, at) => ({ at, size: 30_000 })), { at: 3, size: 200_000 }, { at: 4, size: 10 }]).map((group) => group.map(({ at }) => at))
  expect(sizes).toEqual([[0, 1], [2], [3], [4]])
  expect(inOwnOrder([long(5)])[0]!.size).toBe(JSON.stringify(long(5)).length)
})

test('the best comes first, and the same score is the same place', () => {
  const entries: RankEntry[] = [{ at: 2, size: 1 }, { at: 0, size: 1 }, { at: 1, size: 1 }, { at: 3, size: 1 }]
  const ranked = inOrder(entries, [new Map([[0, 80], [1, 90], [2, 80], [3, 10]]), new Map([[0, 91], [1, 100], [2, 91], [3, 11]])])
  expect(ranked).toEqual([{ place: 1, before: 2, share: 0.95 }, { place: 2, before: 3, share: 0.855 }, { place: 2, before: 1, share: 0.855 }, { place: 4, before: 4, share: 0.105 }])
})

test('two that are the same in every field stay as they came', () => {
  const entries = inOwnOrder([{ a: 1 }, { b: 1 }, { a: 1 }])
  const same = entries.filter(({ at }) => at !== 1).map(({ at }) => at)
  expect(same).toEqual([0, 2])
})
