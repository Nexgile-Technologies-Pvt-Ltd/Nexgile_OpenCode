import { afterEach, describe, expect, setSystemTime, test } from 'bun:test'
import { restUnseen, UNSEEN_MS } from '../out-of-sight'

/** A tab that somebody looks at, or not, and a clock that goes on with `pass`. */
function tab(seen = true) {
  const looks = new Set<() => void>()
  const timers = new Map<number, { fn: () => void; at: number }>()
  const said: string[] = []
  let [clock, last] = [0, 0]
  const rest = restUnseen({ sleep: () => void said.push('sleep'), wake: () => void said.push('wake') }, {
    sight: { isSeen: () => seen, onChange: (then) => (looks.add(then), () => void looks.delete(then)) },
    setTimer: (fn, ms) => (timers.set(++last, { fn, at: clock + ms }), last),
    clearTimer: (timer) => void timers.delete(timer as number),
  })
  return {
    rest, said, looks, timers,
    look: (to: boolean) => { seen = to; for (const then of looks) then() },
    pass: (ms: number) => { clock += ms; for (const [id, { fn, at }] of [...timers]) if (at <= clock) { timers.delete(id); fn() } },
  }
}

describe('what holds a stream for a page that nobody sees', () => {
  test('sleeps after a moment, and wakes as soon as somebody looks', () => {
    const t = tab()
    t.look(false)
    t.pass(UNSEEN_MS - 1)
    expect([t.said, t.rest.isAsleep()]).toEqual([[], false])
    t.pass(1)
    expect([t.said, t.rest.isAsleep()]).toEqual([['sleep'], true])
    // said again by the browser: nothing happens twice
    t.look(false)
    t.pass(UNSEEN_MS * 2)
    t.look(true)
    t.look(true)
    expect([t.said, t.rest.isAsleep()]).toEqual([['sleep', 'wake'], false])
  })

  test('on the way past it nothing happens', () => {
    const t = tab()
    for (let times = 0; times < 3; times++) {
      t.look(false)
      t.pass(UNSEEN_MS - 1)
      t.look(true)
    }
    t.pass(UNSEEN_MS * 2)
    expect([t.said, t.timers.size]).toEqual([[], 0])
  })

  test('opened behind another tab it sleeps from the start; stopped it waits for nothing', () => {
    const t = tab(false)
    expect(t.rest.isAsleep()).toBe(true)
    t.look(true)
    expect(t.said).toEqual(['wake'])
    t.look(false)
    t.rest.stop()
    expect([t.looks.size, t.timers.size]).toEqual([0, 0])
  })
})

describe('after the computer has slept', () => {
  afterEach(() => { setSystemTime() })

  test('a stream that somebody sees is closed and opened again; one that rests goes on resting, and one that was stopped is left alone', async () => {
    const [seen, hidden, stopped] = [tab(), tab(false), tab()]
    stopped.rest.stop()
    setSystemTime(new Date(Date.now() + 14 * 3_600_000))
    await Bun.sleep(2_100)
    expect([seen.said, hidden.said, stopped.said]).toEqual([['sleep', 'wake'], [], []])
    expect([seen.rest.isAsleep(), hidden.rest.isAsleep()]).toEqual([false, true])
    seen.rest.stop()
    hidden.rest.stop()
  })
})
