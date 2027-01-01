/** DOR-2: calls that wait for the next change of a thread (follow.ts), with a made-up channel of the database. */
import { afterEach, describe, expect, test } from 'bun:test'
import { FOLLOW_CHANNEL, ThreadFollowers, WAITING_PER_CALLER } from '../follow.ts'

const never = new AbortController().signal
/** Longer than a test may take: whoever waits this long was not woken. */
const LONG = 60_000

function world() {
  const heard: Array<{ channel: string; tell(id: string): void; again(): void }> = []
  const state = { isDraining: false, isAway: false, unlistened: 0, warned: 0 }
  const followers = new ThreadFollowers({
    db: {
      listen: async (channel: string, onNotify: (payload: string) => void, o?: { onListen?: () => void }) => {
        if (state.isAway) throw new Error('the database is away')
        heard.push({ channel, tell: onNotify, again: () => o?.onListen?.() })
        return { unlisten: async () => void (state.unlistened += 1) }
      },
    } as never,
    logger: { warn: () => void (state.warned += 1) } as never,
    isDraining: () => state.isDraining,
  })
  all.push(followers)
  return { followers, heard, state, tell: (id: string) => heard.at(-1)!.tell(id) }
}
const all: ThreadFollowers[] = []
afterEach(async () => {
  for (const one of all.splice(0)) await one.close()
})

describe('a call that waits', () => {
  test('ends at the change of its thread, not at one of another, all on one connection', async () => {
    const { followers, heard, tell } = world()
    const [a, b, c] = await Promise.all([followers.join('x', 't1'), followers.join('y', 't1'), followers.join('x', 't2')])
    expect(heard.map((h) => h.channel)).toEqual([FOLLOW_CHANNEL])
    const ended: string[] = []
    const waits = [a.next(LONG, never).then((is) => ended.push(`a ${is}`)), b.next(LONG, never).then((is) => ended.push(`b ${is}`))]
    const other = c.next(30, never).then((is) => ended.push(`c ${is}`))
    tell('t3')
    await Bun.sleep(5)
    expect(ended).toEqual([])
    tell('t1')
    await Promise.all(waits)
    expect(ended).toEqual(['a true', 'b true'])
    await other
    expect(ended.at(-1)).toBe('c false')
  })

  test('hears of a change between its looks, once', async () => {
    const { followers, tell } = world()
    const one = await followers.join('x', 't1')
    tell('t1')
    tell('t1')
    expect(await one.next(LONG, never)).toBe(true)
    expect(await one.next(5, never)).toBe(false)
    expect(await one.next(0, never)).toBe(false)
  })

  test('ends when the caller hangs up, before and while it waits', async () => {
    const { followers } = world()
    const one = await followers.join('x', 't1')
    const caller = new AbortController()
    const waits = one.next(LONG, caller.signal)
    caller.abort()
    expect(await waits).toBe(false)
    expect(await one.next(LONG, caller.signal)).toBe(false)
  })

  test('ends when the program ends, and looks again after the connection was made anew', async () => {
    const { followers, heard, state } = world()
    const one = await followers.join('x', 't1')
    const again = one.next(LONG, never)
    heard[0]!.again()
    expect(await again).toBe(true)
    const waits = one.next(LONG, never)
    state.isDraining = true
    expect(await waits).toBe(false)
    expect(await one.next(LONG, never)).toBe(false)
  })

  test('goes on without the channel: it waits its time, and the next one tries again', async () => {
    const { followers, heard, state, tell } = world()
    state.isAway = true
    const one = await followers.join('x', 't1')
    expect([await one.next(5, never), state.warned, heard.length]).toEqual([false, 1, 0])
    state.isAway = false
    await followers.join('x', 't1')
    const waits = one.next(LONG, never)
    tell('t1')
    expect(await waits).toBe(true)
  })
})

describe('the numbers', () => {
  test('of one caller are limited, those of another are not; one that left makes room, and leaves once only', async () => {
    const { followers, state } = world()
    const mine = await Promise.all(Array.from({ length: WAITING_PER_CALLER }, (_, i) => followers.join('x', `t${i % 7}`)))
    await expect(followers.join('x', 't1')).rejects.toMatchObject({ code: 'rate_limited' })
    const other = await followers.join('y', 't1')
    mine[0]!.leave()
    mine[0]!.leave()
    expect(followers.count).toBe(WAITING_PER_CALLER)
    mine[0] = await followers.join('x', 't1')
    await expect(followers.join('x', 't1')).rejects.toMatchObject({ code: 'rate_limited' })
    for (const one of [...mine, other]) one.leave()
    expect(followers.count).toBe(0)
    await followers.close()
    expect(state.unlistened).toBe(1)
  })
})
