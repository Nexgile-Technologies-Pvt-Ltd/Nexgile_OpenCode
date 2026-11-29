import { describe, expect, test } from 'bun:test'
import { DbPoolTimeoutError } from '../errors.ts'
import { PoolGate } from '../pool-gate.ts'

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
})
