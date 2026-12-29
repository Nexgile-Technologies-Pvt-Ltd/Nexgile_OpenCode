/** A page that could not reach the server asks again by itself: when, how often, and never two at a time. */
import { describe, expect, test } from 'bun:test'
import { specsProblem } from '../../specs-errors'
import { feedbackProblem } from '../../feedback/model'
import { testsProblem } from '../../tests/errors'
import { ANSWERS_MS, COMES_BACK_MS, isAnswering, isOutOfReach, keepAsking, onceAnswered } from '../use-comes-back'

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

describe('lists and panels that found no server', () => {
  test('one small question for all of them; each is read once, when the server answers', async () => {
    const tab = aTab()
    let isThere: boolean | Error = new Error('refused')
    let asked = 0
    const ask = async () => {
      asked++
      if (isThere instanceof Error) throw isThere
      return isThere
    }
    const read: string[] = []
    onceAnswered(() => void read.push('list'), tab.place, ask)
    const closed = onceAnswered(() => void read.push('closed panel'), tab.place, ask)
    onceAnswered(() => void read.push('panel'), tab.place, ask)
    expect(tab.waiting()).toEqual([ANSWERS_MS])
    await tab.tick()
    isThere = false // a proxy that answers for a server that is away
    await tab.tick()
    expect([asked, read]).toEqual([2, []])
    closed()
    isThere = true
    await tab.tick()
    expect([asked, read, tab.waiting()]).toEqual([3, ['list', 'panel'], []])
    // nobody waits any more: nothing is asked, also when the network comes back
    await tab.online()
    await tab.show('visible')
    expect(asked).toBe(3)
  })

  test('one that fails again waits anew, and the last one that goes ends the questions', async () => {
    const tab = aTab()
    const there = async () => true
    let read = 0
    const wait = (): (() => void) => onceAnswered(() => void read++, tab.place, there)
    wait()
    await tab.online()
    expect([read, tab.waiting()]).toEqual([1, []])
    const stop = wait()
    expect(tab.waiting()).toEqual([ANSWERS_MS])
    stop()
    stop()
    expect(tab.waiting()).toEqual([])
    await tab.online()
    expect(read).toBe(1)
  })

  test('are those whose reading nobody of ours answered: no form, nothing the server refused, nothing that took too long', () => {
    const says = (error: object) => [specsProblem(error), testsProblem(error), feedbackProblem(error)].map((p) => p.unanswered === true)
    const all = [true, true, true]
    const none = [false, false, false]
    expect(says({ code: 'unavailable', status: 502, method: 'GET' })).toEqual(all)
    expect(says({ code: 'network', status: 0, method: 'GET' })).toEqual(all)
    expect(says({ code: 'unavailable', status: 502, method: 'POST' })).toEqual(none)
    expect(says({ code: 'unavailable', status: 502 })).toEqual(none) // a download
    expect(says({ code: 'unavailable', status: 503, method: 'GET', requestId: 'req_1' })).toEqual(none)
    expect(says({ code: 'timeout', status: 0, method: 'GET' })).toEqual(none)
    expect(says({ code: 'internal', status: 500, method: 'GET', requestId: 'req_1' })).toEqual(none)
  })

  test('the question is one that the server answers to anybody, asked once; only a good answer counts', async () => {
    const calls: unknown[][] = []
    const server = (answer: () => Promise<unknown>) => ({ call: (...call: unknown[]) => (calls.push(call), answer()) }) as unknown as NonNullable<Parameters<typeof isAnswering>[0]>
    expect(await isAnswering(server(async () => ({ email: true, account: true })))).toBe(true)
    expect(await isAnswering(server(() => Promise.reject(new Error('502'))))).toBe(false)
    expect(calls).toEqual([['auth.methods', {}, { retry: false }], ['auth.methods', {}, { retry: false }]])
  })
})
