/** Which messages the model reads word for word, and which ones go into the summary (CHT-5). */
import { describe, expect, test } from 'bun:test'
import { fitHistory, MOST_BEFORE, type PastTurn, roomFor } from '../window.ts'

const turns = (sizes: readonly number[], waiting: readonly number[] = []): PastTurn[] => sizes.map((size, index) => ({ number: index + 1, size, waits: waiting.includes(index + 1) }))
const numbers = (some: readonly PastTurn[]): number[] => some.map(({ number }) => number)
const fit = (all: PastTurn[], how: { last?: number; isSummed?: boolean; most?: number } = {}) => {
  const { near, older } = fitHistory(all, { last: 8, isSummed: true, ...how })
  return { near: numbers(near), older: numbers(older) }
}
const from = (first: number, last: number): number[] => Array.from({ length: last - first + 1 }, (_, index) => first + index)

describe('what goes to the model word for word', () => {
  test('everything, while there is room for it', () => {
    expect(fit([])).toEqual({ near: [], older: [] })
    expect(fit(turns([100]))).toEqual({ near: [1], older: [] })
    expect(fit(turns(Array(8).fill(100)))).toEqual({ near: from(1, 8), older: [] })
  })

  test('a summary is made for several messages at once: not each new message has to pay for one', () => {
    expect(fit(turns(Array(11).fill(100)))).toEqual({ near: from(1, 11), older: [] })
    expect(fit(turns(Array(12).fill(100)))).toEqual({ near: from(5, 12), older: from(1, 4) })
  })

  test('when they are long, fewer than the package wants', () => {
    expect(fit(turns([20_000, 20_000, 1_000]))).toEqual({ near: [3], older: [1, 2] })
    expect(fit(turns([15_000, 15_000, 10_000]))).toEqual({ near: [1, 2, 3], older: [] })
    // after the summary the messages have half of the room, so that the next ones fit too
    expect(fit(turns([15_000, 15_000, 9_000, 9_000]))).toEqual({ near: [3, 4], older: [1, 2] })
  })

  test('the newest one goes in any case', () => {
    expect(fit(turns([500, 90_000]))).toEqual({ near: [2], older: [1] })
    expect(fit(turns([90_000]))).toEqual({ near: [1], older: [] })
    expect(fit(turns([500, 90_000]), { isSummed: false })).toEqual({ near: [2], older: [1] })
  })

  test('one whose answer waits for a person stays, wherever it stands, because a summary would not hear how it ends', () => {
    expect(fit(turns(Array(14).fill(100), [2]))).toEqual({ near: [2, ...from(7, 14)], older: [1, ...from(3, 6)] })
    // but not hundreds of them
    const many = fit(turns(Array(40).fill(100), from(1, 30)))
    expect(many.near.filter((number) => number <= 30)).toEqual(from(21, 30))
  })

  test('without a summary exactly as many as the package says, and the others are left out', () => {
    expect(fit(turns(Array(8).fill(100)), { isSummed: false })).toEqual({ near: from(1, 8), older: [] })
    expect(fit(turns(Array(9).fill(100)), { isSummed: false })).toEqual({ near: from(2, 9), older: [1] })
    expect(fit(turns(Array(9).fill(100), [1]), { isSummed: false, last: 1 })).toEqual({ near: [9], older: from(1, 8) })
  })

  test('at every size: none is lost, none is there twice, the order stays, the room holds, and nothing newer is left out for something older', () => {
    let seed = 7
    const next = (below: number): number => (seed = (seed * 48_271) % 2_147_483_647) % below
    for (let round = 0; round < 4_000; round++) {
      const all = Array.from({ length: next(70) }, (_, index): PastTurn => ({ number: index + 1, size: next(5) === 0 ? next(24_000) : next(1_500), waits: next(12) === 0 }))
      const how = { last: 1 + next(50), isSummed: next(3) > 0, most: next(2) === 0 ? MOST_BEFORE : 1 + next(30_000) }
      const { near, older } = fitHistory(all, how)
      expect([...near, ...older].toSorted((a, b) => a.number - b.number)).toEqual(all)
      expect([numbers(near), numbers(older)]).toEqual([numbers(near).toSorted((a, b) => a - b), numbers(older).toSorted((a, b) => a - b)])
      if (all.length > 0) expect(near).toContain(all.findLast((turn) => !how.isSummed || !turn.waits) ?? all.at(-1)!)
      const words = near.filter((turn) => !how.isSummed || !turn.waits)
      const size = near.reduce((sum, turn) => sum + turn.size, 0)
      expect(size <= how.most || words.length <= 1).toBe(true)
      expect(words.length).toBeLessThanOrEqual(how.last + (how.isSummed ? 3 : 0))
      const oldest = words[0]?.number ?? 0
      expect(older.every((turn) => turn.number < oldest || (turn.waits && how.isSummed))).toBe(true)
    }
  })
})

describe('the room of each message', () => {
  const texts = (...sizes: Array<[number, number]>) => sizes.map(([said, answer]) => [{ length: said }, { length: answer }] as const)

  test('is all of it, while there is room', () => {
    expect(roomFor([])).toEqual([])
    expect(roomFor(texts([100, 200], [15_000, 10], [10, 20_000], [5, 5]))).toEqual([[100, 200], [15_000, 10], [10, 20_000], [5, 5]])
  })

  test('for the last one is all of it in any case, and the others keep a beginning and an end', () => {
    expect(roomFor(texts([100_000, 30_000]))).toEqual([[100_000, 30_000]])
    expect(roomFor(texts([20_000, 10], [100_000, 5]))).toEqual([[12_000, 10], [100_000, 5]])
  })

  test('before it, the newer ones come first', () => {
    // 12,000 for each of the two long ones and 20 for the last one are gone before anybody gets more
    expect(roomFor(texts([30_000, 0], [20_000, 0], [10, 10]))).toEqual([[12_000 + 7_980, 0], [20_000, 0], [10, 10]])
    expect(roomFor(texts([30_000, 0], [90_000, 0], [10, 10]))).toEqual([[12_000, 0], [12_000 + 15_980, 0], [10, 10]])
  })
})
