/** What one preview may use (SHW-1): the shared count that a copy takes in shares, and the places of what is open at once. */
import { describe, expect, test } from 'bun:test'
import { Places, previewsAtOnce, SharedCount } from '../limits.ts'

/** The shared counter of all copies, by the clock of the test. */
function shared(clock: { now: number }) {
  const windows = new Map<string, { count: number; resetAt: number }>()
  const state = { asked: 0 }
  return {
    state,
    store: {
      async hit(key: string, limit: number, windowSeconds: number) {
        state.asked += 1
        await Promise.resolve()
        let window = windows.get(key)
        if (!window || window.resetAt <= clock.now) windows.set(key, (window = { count: 0, resetAt: clock.now + windowSeconds * 1000 }))
        window.count += 1
        return { allowed: window.count <= limit, remaining: Math.max(0, limit - window.count), resetAt: window.resetAt }
      },
    },
  }
}

describe('SharedCount', () => {
  const of = { limit: 100, windowSeconds: 60, share: 10 }

  test('two copies together get no more than the limit, and most requests do not ask the shared counter', async () => {
    const clock = { now: 1_000_000 }
    const { store, state } = shared(clock)
    const copies = [new SharedCount('r', store, () => clock.now, of), new SharedCount('r', store, () => clock.now, of)]
    let taken = 0
    for (let i = 0; i < 300; i++) if ((await copies[i % 2]!.take('p', 1)) === null) taken += 1
    expect(taken).toBe(100)
    expect(state.asked).toBeLessThanOrEqual(12)
  })

  test('whoever is refused reads when it goes on, and it does go on', async () => {
    const clock = { now: 1_000_000 }
    const count = new SharedCount('r', shared(clock).store, () => clock.now, of)
    for (let i = 0; i < 100; i++) expect(await count.take('p', 1)).toBeNull()
    clock.now += 20_000
    expect(await count.take('p', 1)).toBe(40)
    clock.now += 40_001
    expect(await count.take('p', 1)).toBeNull()
  })

  test('many at once ask one time, and none is counted twice', async () => {
    const clock = { now: 1_000_000 }
    const { store, state } = shared(clock)
    const count = new SharedCount('r', store, () => clock.now, of)
    const answers = await Promise.all(Array.from({ length: 150 }, () => count.take('p', 1)))
    expect(answers.filter((one) => one === null).length).toBe(100)
    expect(state.asked).toBeLessThanOrEqual(12)
  })

  test('one preview that used everything takes nothing from another', async () => {
    const clock = { now: 1_000_000 }
    const count = new SharedCount('r', shared(clock).store, () => clock.now, of)
    while ((await count.take('p', 5)) === null);
    expect(await count.take('q', 5)).toBeNull()
  })

  test('what is larger than a share is taken whole, and small ones do not slip through after the end', async () => {
    const clock = { now: 1_000_000 }
    const count = new SharedCount('b', shared(clock).store, () => clock.now, of)
    expect(await count.take('p', 95)).toBeNull()
    expect(await count.take('p', 0)).toBeNull()
    expect(await count.take('p', 30)).not.toBeNull()
    let small = 0
    for (let i = 0; i < 20; i++) if ((await count.take('p', 1)) === null) small += 1
    expect(small).toBe(5)
    expect(await count.take('p', 0)).toBe(60)
    clock.now += 61_000
    expect(await count.take('p', 1)).toBeNull()
  })
})

describe('Places', () => {
  const nobodyLeft = new AbortController().signal

  test('so many for one and so many for all; a place that is given back twice counts once', () => {
    const places = new Places({ mine: 2, all: 3 })
    const first = places.take('p')!
    expect(places.take('p')).not.toBeNull()
    expect(places.take('p')).toBeNull()
    expect(places.take('q')).not.toBeNull()
    expect(places.take('r')).toBeNull()
    first()
    first()
    expect(places.take('r')).not.toBeNull()
    expect(places.take('r')).toBeNull()
  })

  test('whoever waits gets the next place, the first one first, and one whose own are taken lets others go before', async () => {
    const places = new Places({ mine: 1, all: 2, waitMs: 5_000 })
    const p = places.take('p')!
    const q = places.take('q')!
    const came: string[] = []
    const wait = async (id: string, name: string) => {
      const place = await places.wait(id, nobodyLeft)
      came.push(name)
      return place!
    }
    const secondOfP = wait('p', 'second of p')
    const r = wait('r', 'r')
    q()
    const ofR = await r
    expect(came).toEqual(['r'])
    p()
    const ofP = await secondOfP
    expect(came).toEqual(['r', 'second of p'])
    ofR()
    ofP()
    expect(places.take('p')).not.toBeNull()
  })

  test('nobody waits for ever, and one who went away takes no place', async () => {
    const places = new Places({ mine: 1, all: 1, waitMs: 30 })
    const place = places.take('p')!
    expect(await places.wait('p', nobodyLeft)).toBeNull()
    const gone = new AbortController()
    const left = new Places({ mine: 1, all: 1, waitMs: 60_000 })
    const held = left.take('p')!
    const waits = left.wait('p', gone.signal)
    gone.abort()
    expect(await waits).toBeNull()
    held()
    place()
    expect(left.take('p')).not.toBeNull()
    expect(places.take('p')).not.toBeNull()
  })
})

test('the previews take half of the requests that Bun sends at once, and the usual half when nothing or nonsense is set', () => {
  expect(previewsAtOnce({ BUN_CONFIG_MAX_HTTP_REQUESTS: '16384' })).toBe(8_192)
  for (const value of [undefined, '', '0', '-5', 'many', '1.5']) expect(previewsAtOnce({ BUN_CONFIG_MAX_HTTP_REQUESTS: value })).toBe(128)
})
