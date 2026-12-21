/**
 * HND-01 step 2.5: one caller's requests that `/mcp` runs at once (inflight.ts): places up to the setting, the others
 * wait in order holding nothing, a wait that is too long or a line that is too long is refused, a client that went
 * away leaves the line, and callers do not share places.
 */
import { describe, expect, test } from 'bun:test'
import { InflightLimiter, InflightRefusal } from '../inflight.ts'

const tick = () => new Promise((r) => setTimeout(r, 0))

describe('InflightLimiter', () => {
  test('lets `max` requests of a caller run, and the others in the order they came as places are given back', async () => {
    const l = new InflightLimiter(2)
    const order: number[] = []
    const releases: Array<() => void> = []
    const all = [1, 2, 3, 4, 5].map((n) =>
      l.acquire('grant:a').then((release) => {
        order.push(n)
        releases.push(release)
      }),
    )
    await tick()
    expect(order).toEqual([1, 2])
    expect(l.running('grant:a')).toBe(2)
    expect(l.waiting('grant:a')).toBe(3)
    releases[0]!()
    await tick()
    expect(order).toEqual([1, 2, 3])
    // a place given back twice counts once
    releases[0]!()
    await tick()
    expect(order).toEqual([1, 2, 3])
    expect(l.running('grant:a')).toBe(2)
    releases[1]!()
    releases[2]!()
    await Promise.all(all)
    expect(order).toEqual([1, 2, 3, 4, 5])
    releases[3]!()
    releases[4]!()
    expect(l.running('grant:a')).toBe(0)
    expect(l.size).toBe(0)
  })

  test("callers do not share places: one answer's burst leaves another caller's request running", async () => {
    const l = new InflightLimiter(1)
    const first = await l.acquire('turn:a')
    const waiting = l.acquire('turn:a')
    const other = await l.acquire('grant:b')
    expect(l.running('grant:b')).toBe(1)
    other()
    first()
    ;(await waiting)()
    expect(l.size).toBe(0)
  })

  test('a request that waits too long is refused (timeout) and leaves the line', async () => {
    const l = new InflightLimiter(1, 20)
    const held = await l.acquire('grant:a')
    const err = await l.acquire('grant:a').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(InflightRefusal)
    expect((err as InflightRefusal).reason).toBe('timeout')
    expect(l.waiting('grant:a')).toBe(0)
    held()
    expect(l.size).toBe(0)
  })

  test('past `maxWaiting` waiting requests, one more is refused at once (queue_full)', async () => {
    const l = new InflightLimiter(1, 10_000, 2)
    const held = await l.acquire('grant:a')
    const a = l.acquire('grant:a')
    const b = l.acquire('grant:a')
    const err = await l.acquire('grant:a').catch((e: unknown) => e)
    expect((err as InflightRefusal).reason).toBe('queue_full')
    held()
    ;(await a)()
    ;(await b)()
    expect(l.size).toBe(0)
  })

  test('a request whose client went away leaves the line; the next one gets the place', async () => {
    const l = new InflightLimiter(1)
    const held = await l.acquire('grant:a')
    const gone = new AbortController()
    const left = l.acquire('grant:a', gone.signal).catch((e: unknown) => e)
    const next = l.acquire('grant:a')
    gone.abort(new Error('client closed'))
    expect(((await left) as Error).message).toBe('client closed')
    expect(l.waiting('grant:a')).toBe(1)
    held()
    ;(await next)()
    expect(l.size).toBe(0)
    // a request whose client is already gone does not take a place
    const err = await l.acquire('grant:a', AbortSignal.abort(new Error('gone'))).catch((e: unknown) => e)
    expect((err as Error).message).toBe('gone')
    expect(l.size).toBe(0)
  })

  test('the setting must be a whole number of at least 1', () => {
    expect(() => new InflightLimiter(0)).toThrow()
    expect(() => new InflightLimiter(1.5)).toThrow()
  })
})
