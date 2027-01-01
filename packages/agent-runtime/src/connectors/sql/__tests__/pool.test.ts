/** Connections that are used again, with doubles that count. */
import { describe, expect, test } from 'bun:test'
import type { Session } from '../driver.ts'
import { SessionPool } from '../pool.ts'

class Double implements Session {
  usable = true
  destroyed = 0
  read = () => Promise.reject(new Error('not used'))
  inspect = () => Promise.reject(new Error('not used'))
  catalog = () => Promise.reject(new Error('not used'))
  describe = () => Promise.reject(new Error('not used'))
  tryToWrite = () => Promise.reject(new Error('not used'))
  change = () => Promise.reject(new Error('not used'))
  destroy(): void {
    this.destroyed++
    this.usable = false
  }
}

const never = new AbortController().signal

function poolOf(atOnce: number, open?: () => Promise<Session>) {
  const opened: Double[] = []
  const pool = new SessionPool(atOnce, open ?? (async () => {
    const session = new Double()
    opened.push(session)
    return session
  }))
  return { pool, opened }
}

describe('the pool of connections', () => {
  test('never uses more at the same time, serves in the order of the questions, and uses them again', async () => {
    const { pool, opened } = poolOf(2)
    let running = 0
    let most = 0
    const order: number[] = []
    await Promise.all(Array.from({ length: 20 }, (_, index) => pool.use(never, async () => {
      order.push(index)
      most = Math.max(most, ++running)
      await Bun.sleep(1)
      running--
    })))
    expect({ most, opened: opened.length }).toEqual({ most: 2, opened: 2 })
    expect(order).toEqual(order.toSorted((a, b) => a - b))
  })

  test('a run that asks ten things at once does not keep another one waiting, and its own are answered in their order', async () => {
    const { pool } = poolOf(2)
    const order: string[] = []
    const ask = (who: string, n: number) => pool.use(never, async () => { order.push(`${who}${n}`); await Bun.sleep(5) }, Infinity, who)
    await Promise.all([...Array.from({ length: 10 }, (_, n) => ask('a', n)), ask('b', 0), ask('c', 0), ask('b', 1)])
    // both places were free for the first one, and from then on nobody waits behind more than one of its own
    expect(order.slice(0, 5)).toEqual(['a0', 'a1', 'b0', 'a2', 'c0'])
    expect(order.filter((one) => one.startsWith('a'))).toEqual(Array.from({ length: 10 }, (_, n) => `a${n}`))
    expect(order).toHaveLength(13)
    // and one that stopped waiting, or ended with a mistake, counts for nobody any more
    const gone = new AbortController()
    const release = Promise.withResolvers<void>()
    const both = [pool.use(never, () => release.promise, Infinity, 'x'), pool.use(never, () => release.promise.then(() => Promise.reject(new Error('broken'))), Infinity, 'x').catch(() => null)]
    const left = pool.use(gone.signal, async () => 'never', Infinity, 'y').catch(() => 'left')
    const last = ['x', 'y'].map((who) => pool.use(never, async () => order.push(who), Infinity, who))
    gone.abort(new Error('gone'))
    expect(await left).toBe('left')
    release.resolve()
    await Promise.all([...both, ...last])
    expect(order.slice(-2).toSorted()).toEqual(['x', 'y'])
  })

  test('a reader whose turn does not come in time is told so, and the one behind still gets the connection', async () => {
    const { pool, opened } = poolOf(1)
    const over = Promise.withResolvers<void>()
    const long = pool.use(never, () => over.promise)
    const late = pool.use(never, async () => 'read', 30).catch((error: unknown) => error)
    const patient = pool.use(never, async () => 'read', 5_000)
    expect(pool.now()).toEqual({ open: 1, waiting: 2 })
    expect(await late).toMatchObject({ kind: 'not_sent', code: 'too_many_calls', message: 'The database was not asked: 1 read was open, and the connection takes no more at a time. Its turn did not come within 30 milliseconds.' })
    over.resolve()
    await long
    expect(await patient).toBe('read')
    // one that nobody uses is open still
    expect(pool.now()).toEqual({ open: 1, waiting: 0 })
    // a free connection needs no wait
    expect(await pool.use(never, async () => 'read', 0)).toBe('read')
    expect(opened).toHaveLength(1)
  })

  test('no connection is with two readers', async () => {
    const { pool } = poolOf(3)
    const busy = new Set<Session>()
    await Promise.all(Array.from({ length: 60 }, () => pool.use(never, async (session) => {
      expect(busy.has(session)).toBe(false)
      busy.add(session)
      await Bun.sleep(Math.random() * 2)
      busy.delete(session)
    })))
  })

  test('one that did not end well is thrown away, and the next reader gets a new one', async () => {
    const { pool, opened } = poolOf(1)
    await pool.use(never, async (session) => { (session as Double).usable = false })
    expect(opened[0]!.destroyed).toBe(1)
    await pool.use(never, async (session) => expect(session).toBe(opened[1]!))
    expect(opened.map(({ destroyed }) => destroyed)).toEqual([1, 0])
    // one that broke while nobody used it
    opened[1]!.usable = false
    await pool.use(never, async (session) => expect(session).toBe(opened[2]!))
  })

  test('a mistake of the work or of the opening frees the place', async () => {
    const { pool } = poolOf(1)
    await expect(pool.use(never, () => Promise.reject(new Error('work')))).rejects.toThrow('work')
    expect(await pool.use(never, async () => 'next')).toBe('next')
    let count = 0
    const broken = poolOf(1, () => (count++ === 0 ? Promise.reject(new Error('opening')) : Promise.resolve(new Double()))).pool
    await expect(broken.use(never, async () => 'a')).rejects.toThrow('opening')
    expect(await broken.use(never, async () => 'b')).toBe('b')
  })

  test('a reader that waits too long leaves the line, and nobody after it loses its place', async () => {
    const { pool } = poolOf(1)
    const release = Promise.withResolvers<void>()
    const first = pool.use(never, () => release.promise)
    const controller = new AbortController()
    const second = pool.use(controller.signal, async () => 'second')
    const third = pool.use(never, async () => 'third')
    controller.abort(new Error('too long'))
    await expect(second).rejects.toThrow('too long')
    release.resolve()
    await first
    expect(await third).toBe('third')
    expect(await pool.use(never, async () => 'fourth')).toBe('fourth')
  })

  test('closing ends what nobody uses at once, and the rest after its read', async () => {
    const { pool, opened } = poolOf(2)
    await Promise.all([pool.use(never, () => Bun.sleep(1)), pool.use(never, () => Bun.sleep(1))])
    const release = Promise.withResolvers<void>()
    const started = Promise.withResolvers<void>()
    const running = pool.use(never, () => {
      started.resolve()
      return release.promise
    })
    await started.promise
    pool.close()
    expect(opened.map(({ destroyed }) => destroyed).toSorted()).toEqual([0, 1])
    release.resolve()
    await running
    expect(opened.map(({ destroyed }) => destroyed)).toEqual([1, 1])
    await expect(pool.use(never, async () => 'late')).rejects.toMatchObject({ kind: 'not_sent', code: 'closed' })
  })
})
