import { describe, expect, test } from 'bun:test'
import { eachAtOnce } from '../at-once.ts'

describe('eachAtOnce', () => {
  test('keeps the order of the items, and has no more at a time than it may', async () => {
    let now = 0
    let most = 0
    const out = await eachAtOnce([30, 5, 20, 1, 10], 2, async (ms) => {
      most = Math.max(most, ++now)
      await Bun.sleep(ms)
      now--
      return ms * 2
    })
    expect(out).toEqual([60, 10, 40, 2, 20])
    expect(most).toBe(2)
    expect(await eachAtOnce([], 3, async () => 1)).toEqual([])
  })

  test('the first problem begins no other one, and is thrown when nothing goes on any more', async () => {
    const begun: number[] = []
    const ended: number[] = []
    const run = eachAtOnce([1, 2, 3, 4, 5], 2, async (item) => {
      begun.push(item)
      await Bun.sleep(item === 2 ? 5 : 40)
      ended.push(item)
      if (item <= 2) throw new Error(`no ${item}`)
    })
    // the one that came first, not the one that stands first
    await expect(run).rejects.toThrow('no 2')
    expect([begun, ended]).toEqual([[1, 2], [2, 1]])
  })
})
