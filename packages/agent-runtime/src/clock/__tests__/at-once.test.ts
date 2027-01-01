/** Work that takes much memory comes in a few at a time. */
import { describe, expect, test } from 'bun:test'
import { AtOnce, eachOf } from '../index.ts'

const settled = () => Bun.sleep(1)

describe('so many at the same time', () => {
  test('the others come in the order in which they asked, one for each that ends', async () => {
    const few = new AtOnce(2)
    const [inside, ends] = [[] as number[], new Map<number, () => void>()]
    for (let index = 0; index < 5; index++) void few.turn().then((end) => (inside.push(index), ends.set(index, end)))
    await settled()
    expect(inside).toEqual([0, 1])
    expect(few.now()).toBeNull()
    ends.get(1)!()
    // a second call lets nobody in, and nobody comes before those in the line
    ends.get(1)!()
    expect(few.now()).toBeNull()
    await settled()
    expect(inside).toEqual([0, 1, 2])
    for (const index of [0, 2]) ends.get(index)!()
    await settled()
    expect(inside).toEqual([0, 1, 2, 3, 4])
    for (const index of [3, 4]) ends.get(index)!()
    // it is empty again
    expect([few.now(), few.now(), few.now()].map((end) => end !== null)).toEqual([true, true, false])
  })
})

describe('something for each of many', () => {
  test('each has its turn once, in their order, and never more than so many at the same time', async () => {
    const begun: number[] = []
    let [inside, most] = [0, 0]
    await eachOf([1, 2, 3, 4, 5, 6, 7], 3, async (one) => {
      begun.push(one)
      most = Math.max(most, ++inside)
      await Bun.sleep(one % 3)
      inside--
    })
    expect([begun, most]).toEqual([[1, 2, 3, 4, 5, 6, 7], 3])
    await eachOf([], 3, () => Promise.reject(new Error('nobody')))
  })

  test('one fails: nothing else begins, what has begun comes to its end, and the first reason is told', async () => {
    const [begun, ended] = [[] as number[], [] as number[]]
    const all = eachOf([1, 2, 3, 4, 5], 2, async (one) => {
      begun.push(one)
      if (one === 1) throw new Error('the first')
      await Bun.sleep(5)
      ended.push(one)
      if (one === 2) throw new Error('the second')
    })
    await expect(all).rejects.toThrow('the first')
    expect([begun, ended]).toEqual([[1, 2], [2]])
  })
})
