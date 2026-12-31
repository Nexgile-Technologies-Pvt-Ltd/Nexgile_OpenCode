import { describe, expect, test } from 'bun:test'
import { ReadOnce, SAME_MOMENT_MS } from '../read-once'

describe('one question for two that ask the same a moment apart', () => {
  const setUp = () => {
    let now = 0
    let asked = 0
    const once = new ReadOnce<number>(() => now)
    return { once, ask: async () => ++asked, pass: (ms: number) => (now += ms), asked: () => asked }
  }

  test('the second one gets the answer of the first, also when it is there already', async () => {
    const { once, ask, pass, asked } = setUp()
    const client = {}
    const [first, second] = [once.read(client, 'SHOP', ask), once.read(client, 'SHOP', ask)]
    expect(await Promise.all([first, second])).toEqual([1, 1])
    pass(SAME_MOMENT_MS - 1)
    expect(await once.read(client, 'SHOP', ask)).toBe(1)
    expect(asked()).toBe(1)
  })
  test('later, of another project and by another client it is asked again', async () => {
    const { once, ask, pass } = setUp()
    const client = {}
    expect(await once.read(client, 'SHOP', ask)).toBe(1)
    expect(await once.read(client, 'DESK', ask)).toBe(2)
    expect(await once.read({}, 'SHOP', ask)).toBe(3)
    pass(SAME_MOMENT_MS)
    expect(await once.read(client, 'SHOP', ask)).toBe(4)
  })
  test('after a change it is asked again, and the old answer does not take the place of the new one', async () => {
    const { once, ask } = setUp()
    const client = {}
    const old = once.read(client, 'SHOP', ask)
    once.forget(client, 'SHOP')
    once.forget(client, 'DESK')
    expect(await Promise.all([old, once.read(client, 'SHOP', ask), once.read(client, 'SHOP', ask)])).toEqual([1, 2, 2])
  })
  test('an answer that did not come is told to both, and the next one asks again at once', async () => {
    const { once, ask } = setUp()
    const client = {}
    const fail = () => Promise.reject(new Error('no connection'))
    const both = await Promise.allSettled([once.read(client, 'SHOP', fail), once.read(client, 'SHOP', fail)])
    expect(both.map((one) => one.status)).toEqual(['rejected', 'rejected'])
    expect(await once.read(client, 'SHOP', ask)).toBe(1)
  })
})
