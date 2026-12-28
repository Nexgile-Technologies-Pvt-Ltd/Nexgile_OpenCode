/** A page that could not reach the server asks again by itself: when, how often, and never two at a time. */
import { describe, expect, test } from 'bun:test'
import { specsProblem } from '../../specs-errors'
import { COMES_BACK_MS, isOutOfReach, keepAsking } from '../use-comes-back'

/** A tab whose timers run when the test says so. */
function aTab() {
  const window = new EventTarget()
  const document = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  const timers = new Set<{ ms: number; run(): void }>()
  return {
    place: {
      window,
      document,
      after(ms: number, run: () => void) {
        const timer = { ms, run }
        timers.add(timer)
        return () => void timers.delete(timer)
      },
    },
    waiting: () => [...timers].map((t) => t.ms),
    async tick() {
      for (const t of [...timers]) {
        timers.delete(t)
        t.run()
      }
      await Bun.sleep(0)
    },
    async show(state: 'visible' | 'hidden') {
      document.visibilityState = state
      document.dispatchEvent(new Event('visibilitychange'))
      await Bun.sleep(0)
    },
    async online() {
      window.dispatchEvent(new Event('online'))
      await Bun.sleep(0)
    },
  }
}

describe('a page that could not reach the server', () => {
  test('asks again after ten seconds, and ten seconds after each answer, also when that fails', async () => {
    const tab = aTab()
    let asked = 0
    const stop = keepAsking(async () => {
      asked++
      if (asked === 1) throw new Error('still away')
    }, tab.place)
    expect([asked, tab.waiting()]).toEqual([0, [COMES_BACK_MS]])
    await tab.tick()
    expect([asked, tab.waiting()]).toEqual([1, [COMES_BACK_MS]])
    await tab.tick()
    expect([asked, tab.waiting()]).toEqual([2, [COMES_BACK_MS]])
    stop()
    expect(tab.waiting()).toEqual([])
    await tab.online()
    await tab.show('visible')
    expect(asked).toBe(2)
  })

  test('asks at once when the network is back, and never twice at a time', async () => {
    const tab = aTab()
    let asked = 0
    let answer = () => {}
    const stop = keepAsking(() => {
      asked++
      return new Promise<void>((resolve) => {
        answer = resolve
      })
    }, tab.place)
    await tab.online()
    await tab.online()
    await tab.show('visible')
    // a server that takes long is not asked a second time meanwhile
    expect([asked, tab.waiting()]).toEqual([1, []])
    answer()
    await Bun.sleep(0)
    expect(tab.waiting()).toEqual([COMES_BACK_MS])
    stop()
  })

  test('asks nothing in a hidden tab, and at once when the person comes back to it', async () => {
    const tab = aTab()
    let asked = 0
    const stop = keepAsking(async () => void asked++, tab.place)
    await tab.show('hidden')
    await tab.tick()
    await tab.tick()
    expect(asked).toBe(0)
    await tab.show('visible')
    expect([asked, tab.waiting()]).toEqual([1, [COMES_BACK_MS]])
    stop()
  })

  test('is one that got no answer, too late an answer or "not now"; anything else is not asked again', () => {
    for (const code of ['network', 'timeout']) expect([code, isOutOfReach(specsProblem({ code, status: 0 }))]).toEqual([code, true])
    expect(isOutOfReach(specsProblem({ code: 'unavailable', status: 503 }))).toBe(true)
    for (const [code, status] of [['forbidden', 403], ['not_found', 404], ['rate_limited', 429], ['internal', 500]] as const) expect([code, isOutOfReach(specsProblem({ code, status }))]).toEqual([code, false])
    expect(isOutOfReach(null)).toBe(false)
  })
})
