import { describe, expect, test } from 'bun:test'
import { DbPoolTimeoutError } from '../errors.ts'
import { PoolGate } from '../pool-gate.ts'
import { asOneRequest } from '../waited.ts'

describe('PoolGate', () => {
  test('admits up to max at once', async () => {
    const gate = new PoolGate(2, 1000)
    const a = await gate.acquire('a')
    await gate.acquire('b')
    expect(gate.inUse).toBe(2)
    let third = false
    const p = gate.acquire('c').then((r) => {
      third = true
      return r
    })
    await Bun.sleep(10)
    expect(third).toBe(false)
    expect(gate.waiting).toBe(1)
    a()
    await p
    expect(third).toBe(true)
    expect(gate.inUse).toBe(2)
    expect(gate.waiting).toBe(0)
  })

  test('a waiter gives up after acquireTimeoutMs with DbPoolTimeoutError', async () => {
    const gate = new PoolGate(1, 100)
    await gate.acquire('holder')
    const started = performance.now()
    const err = await gate.acquire('waiter.query').catch((e: unknown) => e)
    const waited = performance.now() - started
    expect(err).toBeInstanceOf(DbPoolTimeoutError)
    expect((err as DbPoolTimeoutError).reason).toBe('pool_timeout')
    expect((err as DbPoolTimeoutError).queryName).toBe('waiter.query')
    expect(waited).toBeGreaterThanOrEqual(95)
    expect(waited).toBeLessThan(400)
    expect(gate.waiting).toBe(0)
  })

  test('waiters are served in order', async () => {
    const gate = new PoolGate(1, 1000)
    const first = await gate.acquire('first')
    const order: string[] = []
    const b = gate.acquire('b').then((r) => (order.push('b'), r))
    const c = gate.acquire('c').then((r) => (order.push('c'), r))
    first()
    ;(await b)()
    ;(await c)()
    expect(order).toEqual(['b', 'c'])
    expect(gate.inUse).toBe(0)
  })

  test('a free connection goes to whoever holds the fewest, so one that asks for hundreds does not hold up the others', async () => {
    const gate = new PoolGate(6, 1000)
    // while nobody else waits it may have all of them
    const held = await Promise.all(Array.from({ length: 6 }, () => gate.acquire('start', 'large')))
    expect([gate.inUse, gate.waiting]).toEqual([6, 0])
    const order: string[] = []
    const ask = (of: string, n: number) => gate.acquire('read', of).then((release) => (order.push(`${of}${n}`), release))
    const all = [...Array.from({ length: 50 }, (_, n) => ask('large', n)), ask('small', 0), ask('small', 1), ask('tiny', 0)]
    const free = async () => {
      held.shift()!()
      await Bun.sleep(1)
    }
    // the small ones come first, although fifty were there before them, and take turns with each other
    for (let n = 0; n < 4; n++) await free()
    expect(order).toEqual(['small0', 'tiny0', 'small1', 'large0'])
    while (held.length > 0) await free()
    for (const one of all) (await one)()
    expect(order.slice(3)).toEqual(Array.from({ length: 50 }, (_, n) => `large${n}`))
    expect([gate.inUse, gate.waiting]).toEqual([0, 0])
  })

  test('releasing twice frees one slot only', async () => {
    const gate = new PoolGate(2, 1000)
    const a = await gate.acquire('a')
    await gate.acquire('b')
    a()
    a()
    expect(gate.inUse).toBe(1)
  })

  test('a timed-out waiter does not take a slot later', async () => {
    const gate = new PoolGate(1, 50)
    const holder = await gate.acquire('holder')
    await gate.acquire('late').catch(() => {})
    holder()
    expect(gate.inUse).toBe(0)
    const again = await gate.acquire('again')
    expect(gate.inUse).toBe(1)
    again()
  })

  test('reports in use and waiting on every change', async () => {
    const seen: Array<[number, number]> = []
    const gate = new PoolGate(1, 1000, (u, w) => seen.push([u, w]))
    const a = await gate.acquire('a')
    const p = gate.acquire('b')
    a()
    ;(await p)()
    expect(seen).toEqual([
      [1, 0],
      [1, 1],
      [1, 0],
      [0, 0],
    ])
  })

  test.each([[0], [-1], [1.5]])('pool size %p is refused', (max) => {
    expect(() => new PoolGate(max, 1000)).toThrow('pool size')
  })

  test('a request keeps its place for all that it asks, so many questions wait hardly longer than one', async () => {
    const gate = new PoolGate(1, 5_000)
    const order: string[] = []
    const ask = async (name: string, ms = 0) => {
      const release = await gate.acquire(name)
      order.push(name)
      if (ms) await Bun.sleep(ms)
      release()
    }
    const first = ask('first', 30)
    const request = asOneRequest(5_000, async () => {
      for (const n of [1, 2, 3]) {
        await ask(`request ${n}`, 5)
        // as the work between two questions
        await Bun.sleep(1)
      }
    })
    // they come later than the request, and before its second and third question
    const others = Array.from({ length: 20 }, async (_, n) => {
      await Bun.sleep(10)
      await ask(`other ${n}`, 5)
    })
    await Promise.all([first, request, ...others])
    expect(order.indexOf('request 3')).toBeLessThanOrEqual(5)
    expect(order.length).toBe(24)
  })

  test('a request that waited its most in all is told so at once, also when it waited twice at the same time; what it left running waits as ever', async () => {
    const gate = new PoolGate(1, 200)
    let left: Promise<unknown> | undefined
    const started = performance.now()
    const errors: unknown[] = []
    await asOneRequest(300, async () => {
      const release = await gate.acquire('holder')
      const ask = (name: string) => gate.acquire(name).catch((e: unknown) => void errors.push(e))
      await Promise.all([ask('a'), ask('b')])
      expect(performance.now() - started).toBeLessThan(290)
      await ask('c')
      const before = performance.now()
      await ask('d')
      expect(performance.now() - before).toBeLessThan(20)
      left = Bun.sleep(1).then(() => gate.acquire('left'))
      setTimeout(release, 50)
    })
    expect(performance.now() - started).toBeLessThan(450)
    expect(errors.map((err) => (err as DbPoolTimeoutError).queryName)).toEqual(['a', 'b', 'c', 'd'])
    ;((await left) as () => void)()
    expect([gate.inUse, gate.waiting]).toEqual([0, 0])
  })
})
