/** Work that takes much memory comes in a few at a time. */
import { describe, expect, test } from 'bun:test'
import { AtOnce } from '../index.ts'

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
