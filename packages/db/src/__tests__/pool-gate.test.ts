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

  test('with 20,000 in the line, each turn takes as little time as with ten', async () => {
    const gate = new PoolGate(10, 60_000)
    const ask = async (of: string, turns: number): Promise<void> => {
      for (let n = 0; n < turns; n++) {
        const release = await gate.acquire('read', of)
        await null
        release()
      }
    }
    const timeOf = async (waiting: number, turns: number): Promise<number> => {
      const began = performance.now()
      await Promise.all(Array.from({ length: waiting }, (_, n) => ask(n % 4 === 0 ? 'small' : 'large', turns)))
      return performance.now() - began
    }
    const few = Math.max(50, await timeOf(20, 2_000))
    // as many turns in all. When each turn looked at the whole line, this took a hundred times as long
    expect(await timeOf(20_000, 2)).toBeLessThan(15 * few)
    expect([gate.inUse, gate.waiting]).toEqual([0, 0])
  })

  test('work that holds one and asks for another goes first, and the last connection is for it alone: as many at once as there are connections, and all get through', async () => {
    const gate = new PoolGate(10, 1_000, undefined, undefined, true)
    let most = 0
    const work = async (of: string): Promise<void> => {
      const mine = await gate.acquire('outer', of)
      // all that may begin hold theirs before the first one asks for another
      await Bun.sleep(5)
      const another = await gate.acquire('inner', of, true)
      most = Math.max(most, gate.inUse)
      await Bun.sleep(1)
      another()
      mine()
    }
    await Promise.all(Array.from({ length: 60 }, (_, n) => work(n % 3 === 0 ? 'small' : 'large')))
    expect([gate.inUse, gate.waiting, most]).toEqual([0, 0, 10])
  })

  test('whoever holds none leaves the last one free, and waits while only that one is free; a small pool keeps none', async () => {
    const gate = new PoolGate(8, 1_000, undefined, undefined, true)
    const held = await Promise.all(Array.from({ length: 7 }, () => gate.acquire('read')))
    const late = gate.acquire('read', 'later')
    const inner = await gate.acquire('inner', '', true)
    expect([gate.inUse, gate.waiting]).toEqual([8, 1])
    // one that holds one came after them and is before them
    const second = gate.acquire('inner', '', true)
    held.shift()!()
    ;(await second)()
    expect([gate.inUse, gate.waiting]).toEqual([7, 1])
    inner()
    held.push(await late)
    expect([gate.inUse, gate.waiting]).toEqual([7, 0])
    for (const one of held) one()
    expect(gate.inUse).toBe(0)
    const small = new PoolGate(7, 50, undefined, undefined, true)
    for (let n = 0; n < 7; n++) await small.acquire('read')
    expect(small.inUse).toBe(7)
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

  describe('when more ask than can be served in time', () => {
    /** Requests that come at once and ask the database four times each. What they got, and how many turns went to those that came to nothing. */
    async function crowd(gate: PoolGate, size: number, of: (n: number) => string = () => '') {
      const out = { served: [] as number[], sentAway: [] as Array<{ n: number; ms: number; message: string }>, lostTurns: 0 }
      await Promise.all(Array.from({ length: size }, async (_, n) => {
        const from = performance.now()
        let turns = 0
        try {
          await asOneRequest(2_000, async () => {
            for (; turns < 4; turns++) {
              const release = await gate.acquire('q', of(n))
              await Bun.sleep(5)
              release()
            }
          })
          out.served.push(n)
        } catch (err) {
          out.lostTurns += turns
          out.sentAway.push({ n, ms: performance.now() - from, message: (err as Error).message })
        }
      }))
      return out
    }

    test('whoever would come too late hears it at once, and those in the line are served to the end', async () => {
      const gate = new PoolGate(4, 150)
      // it has learnt how fast the line moves and how much a request asks
      await crowd(gate, 30)
      const { served, sentAway, lostTurns } = await crowd(gate, 400)
      // without it all 400 wait, get their first answers, and hardly anyone gets the last one
      // a sleep of 5 ms lasts up to 16 on Windows, so the line moves slower there
      expect(served.length).toBeGreaterThan(process.platform === 'win32' ? 5 : 10)
      expect(lostTurns).toBeLessThan(served.length / 2)
      const atOnce = sentAway.filter(({ message }) => /^No database connection will be free in time: \d+ wait already$/.test(message))
      expect(atOnce.length).toBeGreaterThan(300)
      expect(Math.max(...atOnce.map(({ ms }) => ms))).toBeLessThan(100)
      expect([gate.inUse, gate.waiting]).toEqual([0, 0])
      // and afterwards it is as it was
      expect((await crowd(gate, 8)).served).toHaveLength(8)
    })

    test('the line of one organisation sends nobody of another one away', async () => {
      const gate = new PoolGate(4, 150)
      await crowd(gate, 30)
      const { served, sentAway } = await crowd(gate, 400, (n) => (n % 100 === 99 ? 'small' : 'large'))
      expect(served.filter((n) => n % 100 === 99)).toHaveLength(4)
      expect(sentAway.length).toBeGreaterThan(300)
    })

    test('whoever is sent away comes again later and later while it goes on, and after a second when it begins', async () => {
      const gate = new PoolGate(1, 30, undefined, () => 1)
      const again = () => gate.acquire('late').then(() => null, (err: DbPoolTimeoutError) => err.againMs)
      const release = await gate.acquire('holder')
      const first = await again()
      await Bun.sleep(200)
      const later = await again()
      release()
      ;(await gate.acquire('next'))()
      const held = await gate.acquire('holder')
      const fresh = await again()
      held()
      expect(first).toBeWithin(1_000, 1_020)
      expect(later).toBeWithin(1_200, 1_400)
      expect(fresh).toBeWithin(1_000, 1_020)
    })

    test('work that nobody waits for, such as a job, stands in the line as ever', async () => {
      const gate = new PoolGate(1, 40)
      const release = await gate.acquire('holder')
      const jobs = Array.from({ length: 200 }, () => gate.acquire('job').catch((err: Error) => err.message))
      expect(gate.waiting).toBe(200)
      expect(new Set((await Promise.all(jobs)).map((said) => String(said).replace(/\d+/, 'n')))).toEqual(new Set(['No free database connection after n ms']))
      release()
    })
  })
})
