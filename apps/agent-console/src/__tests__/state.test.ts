import { describe, expect, jest, spyOn, test } from 'bun:test'
import { ApiError, Unreachable, type Answered, type Client } from '../api/client.ts'
import { Address, areaPath, pathAtWork, placeOf, workPath } from '../state/address.ts'
import { Answers } from '../state/answers.ts'
import { Connection } from '../state/connection.ts'
import { createConsole } from '../state/console.tsx'
import { createMemory, languageCookie } from '../state/storage.ts'

const WELL: Answered = { reached: true, signedOut: false, build: 'b1' }
const AWAY: Answered = { reached: false, signedOut: false, build: null }
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** As much of a window as the address needs. */
function windowAt(url: string) {
  const steps = [new URL(url)]
  const states: unknown[] = [null]
  let at = 0
  let popped: () => void = () => undefined
  return {
    steps: () => steps.map(({ pathname, search }) => pathname + search),
    back() {
      at--
      popped()
    },
    on() {
      at++
      popped()
    },
    get location() {
      return steps[at]! as unknown as Location
    },
    scrollY: 0,
    history: {
      get state() {
        return states[at]
      },
      pushState: (state: unknown, _: string, to: string) => void (steps.splice(++at, Infinity, new URL(to, steps[0])), states.splice(at, Infinity, state)),
      replaceState: (state: unknown, _: string, to?: string) => void ((states[at] = state), to !== undefined && (steps[at] = new URL(to, steps[0]))),
    } as unknown as History,
    addEventListener: ((_: string, listener: () => void) => void (popped = listener)) as Window['addEventListener'],
    removeEventListener: (() => undefined) as Window['removeEventListener'],
  }
}

describe('the connection', () => {
  test('away since the first request without an answer; then it asks by itself, and says once that the Runtime is back', async () => {
    let now = 1000
    let left = 3
    let probes = 0
    let backs = 0
    const connection: Connection = new Connection({ build: 'b1', firstMs: 2, longestMs: 4, now: () => now, probe: async () => (probes++, connection.heard(left-- > 0 ? AWAY : WELL)) })
    connection.onBack(() => backs++)
    connection.heard(WELL)
    expect(backs).toBe(0)
    connection.heard(AWAY)
    now = 5000
    connection.heard(AWAY)
    expect(connection.get().awaySince).toBe(1000)
    await sleep(80)
    expect(connection.get().awaySince).toBeNull()
    expect({ probes, backs }).toEqual({ probes: 4, backs: 1 })
    connection.close()
  })
  test('the waits get longer, up to the longest, and are short again after an answer', async () => {
    const waits: number[] = []
    // the time that it asks for, and not the time that a busy machine takes
    const timer = spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms: number) => {
      if (ms === 500_000) return 0 // only says it on the page
      waits.push(ms)
      if (waits.length < 6) queueMicrotask(run)
      return waits.length
    }) as unknown as typeof setTimeout)
    try {
      const connection: Connection = new Connection({ build: '', firstMs: 8, longestMs: 32, saidAfterMs: 500_000, probe: async () => (waits.length === 5 && connection.heard(WELL), connection.heard(AWAY)) })
      connection.heard(AWAY)
      for (let i = 0; i < 100; i++) await Promise.resolve()
      connection.close()
    } finally {
      timer.mockRestore()
    }
    // each is up to a quarter shorter or longer, so that not all pages ask at once
    expect(waits.map((ms) => [8, 16, 32].find((wait) => ms >= wait * 0.75 && ms <= wait * 1.25))).toEqual([8, 16, 32, 32, 32, 8])
  })
  test('the page says it only when it has been away for a while, each time anew, and takes it back at once', async () => {
    let now = 1000
    const connection = new Connection({ build: 'b1', firstMs: 60_000, saidAfterMs: 20, now: () => now, probe: async () => undefined })
    const told: Array<number | null> = []
    connection.subscribe(() => told.push(connection.get().saidSince))
    // one request got lost, twice, and both times the next one is answered
    for (const answer of [AWAY, WELL, AWAY, WELL]) connection.heard(answer)
    await sleep(40)
    expect(told).toEqual([null, null, null, null])
    connection.heard(AWAY)
    now = 9000
    connection.heard({ ...AWAY, isBetween: true })
    expect(connection.get()).toMatchObject({ awaySince: 1000, saidSince: null })
    await sleep(40)
    expect(connection.get()).toMatchObject({ awaySince: 1000, saidSince: 1000, isBetween: true })
    connection.heard(AWAY)
    expect(connection.get().saidSince).toBe(1000)
    connection.heard(WELL)
    expect(connection.get()).toMatchObject({ awaySince: null, saidSince: null })
    connection.heard(AWAY)
    expect(connection.get()).toMatchObject({ awaySince: 9000, saidSince: null })
    // a page that is gone says nothing any more
    connection.close()
    await sleep(40)
    expect(connection.get().saidSince).toBeNull()
  })
  test('while it is away, the page knows whether something in between answers in its place, and each change of that is told', () => {
    const connection = new Connection({ build: 'b1', firstMs: 60_000, now: () => 1000, probe: async () => undefined })
    const told: boolean[] = []
    connection.subscribe(() => told.push(connection.get().isBetween))
    for (const answer of [AWAY, AWAY, { ...AWAY, isBetween: true }, { ...AWAY, isBetween: true }, AWAY, { ...AWAY, isBetween: true }, WELL, WELL]) connection.heard(answer)
    expect(told).toEqual([false, true, false, true, false])
    expect(connection.get()).toEqual({ awaySince: null, saidSince: null, isBetween: false, signedOut: false, isOldPage: false })
    connection.close()
  })
  test('a session that is over stays known while the Runtime is away, and goes on after a sign-in', () => {
    let backs = 0
    const connection = new Connection({ build: 'b1', firstMs: 60_000, probe: async () => undefined })
    connection.onBack(() => backs++)
    connection.heard({ ...WELL, signedOut: true, build: null })
    expect(connection.get().signedOut).toBe(true)
    connection.heard(AWAY)
    expect(connection.get()).toMatchObject({ signedOut: true })
    connection.heard(WELL)
    expect(connection.get()).toEqual({ awaySince: null, saidSince: null, isBetween: false, signedOut: false, isOldPage: false })
    expect(backs).toBe(1)
    connection.close()
  })
  test('when one address alone does not get through, what is shown is not asked for again and again: each time waits longer, and all is as before once it is well for a while', () => {
    let now = 0
    const backs: number[] = []
    let timers: Array<{ at: number; run(): void }> = []
    const later = spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms: number) => {
      timers.push({ at: now + ms, run })
      return timers.at(-1)
    }) as unknown as typeof setTimeout)
    const never = spyOn(globalThis, 'clearTimeout').mockImplementation(((timer: unknown) => (timers = timers.filter((one) => one !== timer))) as unknown as typeof clearTimeout)
    try {
      const connection: Connection = new Connection({ build: '', now: () => now, probe: async () => undefined })
      let isCut = true
      // the page: it asks one address that gets through and one that does not, as soon as it hears that the Runtime is back
      const page = () => {
        if (backs.length > 500) throw new Error('It asks again and again')
        connection.heard(isCut ? AWAY : WELL)
        connection.heard(WELL)
      }
      connection.onBack(() => (backs.push(now), page()))
      const goOn = (until: number) => {
        for (;;) {
          const next = timers.toSorted((a, b) => a.at - b.at)[0]
          if (!next || next.at > until) break
          timers = timers.filter((one) => one !== next)
          now = next.at
          next.run()
        }
        now = until
      }
      page()
      goOn(70_000)
      expect(backs).toEqual([0, 1000, 3000, 7000, 15_000, 30_000, 45_000, 60_000])
      // the next one is due at 75 seconds: it is the last, because the address gets through again
      isCut = false
      goOn(200_000)
      expect(backs.slice(8)).toEqual([75_000])
      connection.heard(AWAY)
      now = 201_000
      connection.heard(WELL)
      connection.heard(AWAY)
      connection.heard(WELL)
      goOn(210_000)
      expect(backs.slice(9)).toEqual([201_000, 202_000])
      // away when its time comes: it is said with the next answer, and not before
      connection.heard(AWAY)
      now = 210_500
      connection.heard(WELL)
      connection.heard(AWAY)
      now = 211_000
      connection.heard(WELL)
      connection.heard(AWAY)
      goOn(230_000)
      expect(backs.slice(11)).toEqual([210_500])
      connection.heard(WELL)
      expect(backs.slice(12)).toEqual([230_000])
      connection.close()
    } finally {
      later.mockRestore()
      never.mockRestore()
    }
  })
  test('another build makes the page old for good; an answer without a build, and the development server, do not', () => {
    const connection = new Connection({ build: 'b1', probe: async () => undefined })
    connection.heard({ ...WELL, build: null })
    expect(connection.get().isOldPage).toBe(false)
    connection.heard({ ...WELL, build: 'b2' })
    connection.heard(WELL)
    expect(connection.get().isOldPage).toBe(true)
    const inDevelopment = new Connection({ build: '', probe: async () => undefined })
    inDevelopment.heard({ ...WELL, build: 'b2' })
    expect(inDevelopment.get().isOldPage).toBe(false)
  })
  test('somebody who comes back to the page does not wait, and asks nothing when all is well', async () => {
    let probes = 0
    const connection: Connection = new Connection({ build: '', firstMs: 60_000, probe: async () => (probes++, connection.heard(WELL)) })
    connection.askNow()
    expect(probes).toBe(0)
    connection.heard(AWAY)
    connection.askNow()
    connection.askNow()
    await sleep(1)
    expect(probes).toBe(1)
    expect(connection.get().awaySince).toBeNull()
    connection.close()
  })
})

describe('what the Runtime answered last', () => {
  /** Each question waits until the test answers it. */
  function asked(saysItIsOver?: boolean, now = () => 77) {
    const open: Array<{ answer(value: unknown): void; fail(err: unknown): void }> = []
    const answers = new Answers((() => new Promise((answer, fail) => open.push({ answer, fail }))) as Client, now, saysItIsOver)
    return { answers, open, key: Answers.key('me.get', undefined) }
  }
  test('of two answers, that to the later question counts', async () => {
    const { answers, open, key } = asked()
    const first = answers.ask('me.get', undefined)
    const second = answers.ask('me.get', undefined)
    open[1]!.answer('new')
    await second
    open[0]!.answer('old')
    await first
    expect(answers.get(key)).toEqual({ data: 'new', at: 77, heardAt: 77, error: null, isLoading: false, isLost: false })
  })
  test('the voice waits for what the page asks right after a change, and for nothing else', async () => {
    let [now, held] = [0, 0]
    const open: Array<() => void> = []
    const answers = new Answers((() => new Promise<void>((answer) => open.push(answer))) as unknown as Client, () => now, false, () => {
      held += 1
      return () => void (held -= 1)
    })
    const asks = [answers.ask('me.get', undefined)]
    expect(held).toBe(0)
    answers.changed()
    now = 1000
    asks.push(answers.ask('me.get', undefined), answers.ask('me.get', undefined))
    // a test of another system takes long, and says itself what came of it
    asks.push(answers.ask('me.get', undefined, 60_000))
    expect(held).toBe(2)
    now = 1001
    asks.push(answers.ask('me.get', undefined))
    expect(held).toBe(2)
    for (const answer of open) answer()
    await Promise.all(asks)
    expect(held).toBe(0)
  })
  test('the page knows what holds when all that it has asked since the last change has its answer, and waits for nothing else', async () => {
    const { answers, open, key } = asked()
    answers.subscribe(key, () => {})
    void answers.ask('me.get', undefined)
    await new Promise((done) => setTimeout(done, 2))
    answers.changed()
    // what was asked before the change says nothing of it
    expect(answers.isCatchingUp()).toBe(false)
    await answers.whatHolds(60_000)
    void answers.ask('me.get', undefined)
    expect(answers.isCatchingUp()).toBe(true)
    // and nobody looks at this one
    void answers.ask('inbox.count', { params: { area: 'finance' } })
    const went: string[] = []
    const knows = answers.whatHolds(60_000).then(() => went.push('knows'))
    open[0]!.answer('before')
    await Promise.resolve()
    expect(went).toEqual([])
    open[1]!.answer('now')
    await knows
    expect([answers.get(key).data, answers.isCatchingUp()]).toEqual(['now', false])
    // a test of another system says nothing of a change either
    void answers.ask('me.get', undefined, 60_000)
    expect(answers.isCatchingUp()).toBe(false)
    open[3]!.answer('now')
    // on a slow line nobody waits for ever
    void answers.ask('me.get', undefined)
    await answers.whatHolds(5)
  })
  test('whoever asked first waits for the answer to the later question too', async () => {
    const { answers, open, key } = asked()
    const went: string[] = []
    const first = answers.ask('me.get', undefined).then(() => went.push('first'))
    const second = answers.ask('me.get', undefined).then(() => went.push('second'))
    open[0]!.answer('old')
    await new Promise((done) => setTimeout(done))
    expect(went).toEqual([])
    expect(answers.get(key).data).toBeUndefined()
    open[1]!.answer('new')
    await Promise.all([first, second])
    expect(answers.get(key).data).toBe('new')
    // nobody waits for an answer that was there before
    const [third, fourth] = [answers.ask('me.get', undefined), answers.ask('me.get', undefined)]
    open[3]!.fail(new Error('cut off'))
    await fourth
    open[2]!.answer('late')
    await third
    expect(answers.get(key)).toMatchObject({ data: 'new', isLost: true })
  })
  test('a page that nobody signs in to hears that its session is over, and keeps what it had; every other page stays behind the question to sign in', async () => {
    const isOver = new ApiError(401, 'not_signed_in', 'Ask for a code first.', [], 'r-1')
    for (const saysItIsOver of [true, false]) {
      const { answers, open, key } = asked(saysItIsOver)
      for (const act of [() => open[0]!.answer('page'), () => open[1]!.fail(isOver)]) {
        const question = answers.ask('me.get', undefined)
        act()
        await question
      }
      expect(answers.get(key)).toEqual({ data: 'page', at: 77, heardAt: 77, error: saysItIsOver ? isOver : null, isLoading: false, isLost: false })
    }
  })
  test('when something is in another state, what else stands on the page asks again, a busy page not more than every five seconds', async () => {
    jest.useFakeTimers()
    try {
      let ticks = 10_000
      const asks: string[] = []
      const said: Record<string, unknown> = {
        'case_tests.get': { id: 't-1', state: 'asked', open: { count: 1 } },
        'quality.runs': { runs: [{ run: 'r-1', caseTest: { id: 't-1', state: 'asked' } }] },
        'releases.changes': {}, 'inbox.count': { count: 1 }, 'box.get': { state: 'open' },
      }
      const answers = new Answers((async (id: string) => {
        asks.push(id)
        return said[id]
      }) as unknown as Client, undefined, false, undefined, () => ticks)
      const ask = (id: string, timeoutMs?: number) => answers.ask(id as 'box.get', undefined, timeoutMs)
      const look = (id: string) => answers.subscribe(Answers.key(id as 'box.get', undefined), () => {})
      for (const id of Object.keys(said)) if (id !== 'box.get') look(id)
      // one that takes long, and one of a page that nobody looks at any more
      await ask('releases.changes', 90_000)
      for (const id of ['quality.runs', 'inbox.count', 'box.get', 'case_tests.get']) await ask(id)
      const asksAfter = async (ms: number): Promise<string[]> => {
        asks.length = 0
        ticks += ms
        jest.advanceTimersByTime(ms)
        for (let n = 0; n < 10; n++) await Promise.resolve()
        return asks.toSorted()
      }

      // the same once more, another number, and a thing that is new: nothing has moved on
      said['case_tests.get'] = { id: 't-1', state: 'asked', open: { count: 2 }, next: { id: 't-2', state: 'sent' } }
      ticks += 10_000
      await ask('case_tests.get')
      expect(await asksAfter(1)).toEqual([])

      said['case_tests.get'] = { id: 't-1', state: 'sent', open: { count: 2 } }
      said['quality.runs'] = { runs: [{ run: 'r-1', caseTest: { id: 't-1', state: 'sent' } }] }
      ticks += 10_000
      await ask('case_tests.get')
      expect(await asksAfter(1)).toEqual(['inbox.count', 'quality.runs'])
      // that they say it now too is no news for the one that began
      expect((await asksAfter(30_000)).filter((id) => id !== 'case_tests.get')).toEqual([])

      // steps that follow each other: at once for the first one, and once more when the last one is heard
      const step = async (state: string) => {
        said['case_tests.get'] = { id: 't-1', state }
        await ask('case_tests.get')
      }
      ticks += 10_000
      await step('a')
      expect(await asksAfter(1)).toEqual(['inbox.count', 'quality.runs'])
      for (const state of ['b', 'c', 'd']) {
        ticks += 1000
        jest.advanceTimersByTime(1000)
        await step(state)
      }
      expect(await asksAfter(1000)).toEqual([])
      expect(await asksAfter(1000)).toEqual(['inbox.count', 'quality.runs'])
      expect(await asksAfter(60_000)).toEqual([])
    } finally {
      jest.useRealTimers()
    }
  })
  test('after a press all that was asked for before it is asked for again, also what is on its way, and once more a second later; the pieces of a file are no press', async () => {
    jest.useFakeTimers()
    try {
      let ticks = 10_000
      const asks: string[] = []
      const open: (() => void)[] = []
      let isSlow = false
      let isAnswered = true
      const holds: number[] = []
      const answers = new Answers((async (id: string) => {
        asks.push(id)
        if (isSlow && id === 'inbox.count') await new Promise<void>((done) => open.push(done))
        return {}
      }) as unknown as Client, () => ticks, false, () => () => void holds.push(ticks), () => ticks, () => isAnswered)
      const ask = (id: string) => answers.ask(id as 'box.get', undefined)
      for (const id of ['quality.runs', 'case_tests.list', 'inbox.count']) {
        answers.subscribe(Answers.key(id as 'box.get', undefined), () => {})
        await ask(id)
      }
      // of a page that nobody looks at any more
      await ask('box.get')
      const pass = async (ms: number): Promise<string[]> => {
        asks.length = 0
        ticks += ms
        jest.advanceTimersByTime(ms)
        for (let n = 0; n < 10; n++) await Promise.resolve()
        return asks.toSorted()
      }
      ticks += 10_000
      answers.changed(true)
      expect(await pass(6000)).toEqual([])

      // what the button asks for itself is not asked for twice, and only that holds back what is read out
      answers.changed()
      ticks += 1
      await ask('quality.runs')
      expect(holds).toHaveLength(1)
      expect(await pass(1)).toEqual(['case_tests.list', 'inbox.count'])
      // what the Runtime does only after it has said yes
      expect(await pass(900)).toEqual([])
      expect(await pass(100)).toEqual(['case_tests.list', 'inbox.count', 'quality.runs'])
      expect(holds).toHaveLength(1)
      expect(await pass(60_000)).toEqual([])

      // it was asked before the press and answers after it: that may be of before
      isSlow = true
      void ask('inbox.count')
      ticks += 1
      answers.changed()
      expect(await pass(1)).toEqual(['case_tests.list', 'quality.runs'])
      open[0]!()
      expect(await pass(1)).toEqual(['inbox.count'])
      isSlow = false
      open[1]!()

      // one press right after the other: what the page asks for comes a second later, and not after each press
      const all = ['case_tests.list', 'inbox.count', 'quality.runs']
      for (const ms of [2000, 2000]) await pass(ms)
      answers.changed()
      expect(await pass(1)).toEqual(all)
      ticks += 1
      answers.changed()
      expect(await pass(500)).toEqual([])
      answers.changed()
      expect(await pass(400)).toEqual([])
      expect(await pass(200)).toEqual(all)
      expect(await pass(1000)).toEqual(all)
      expect(await pass(60_000)).toEqual([])

      // the press found nobody signed in, or no Runtime: the page asks when it is there again, and not before
      isAnswered = false
      answers.changed()
      expect(await pass(60_000)).toEqual([])
      isAnswered = true
      answers.changed()
      expect(await pass(1)).toEqual(all)
    } finally {
      jest.useRealTimers()
    }
  })
  test('"Try again" beside one part asks for every part on the page that ended with a mistake of the Runtime, and for nothing else', async () => {
    const asks: string[] = []
    const failing = new Map<string, unknown>()
    const answers = new Answers((async (id: string, input: unknown, { timeoutMs }: { timeoutMs?: number }) => {
      asks.push([id, JSON.stringify(input ?? null), timeoutMs].join(' ').trim())
      const error = failing.get(id)
      if (error !== undefined) throw error
      return 'well'
    }) as unknown as Client)
    const params = { area: 'finance' }
    const look = (id: 'box.get' | 'grpc.look' | 'runs.in_trouble' | 'inbox.count') => answers.subscribe(Answers.key(id, { params }), () => {})
    failing.set('box.get', new ApiError(500, 'internal', '', [], 'n-1')).set('grpc.look', new ApiError(503, 'internal', '', [], 'n-2')).set('runs.in_trouble', new ApiError(403, 'forbidden', '', [], null)).set('inbox.count', new Unreachable(false))
    look('box.get')
    look('runs.in_trouble')
    look('inbox.count')
    const leave = look('grpc.look')
    await answers.ask('box.get', { params }, 90_000)
    for (const id of ['grpc.look', 'runs.in_trouble', 'inbox.count'] as const) await answers.ask(id, { params })
    expect(answers.get(Answers.key('box.get', { params })).error?.status).toBe(500)

    // a part that is away says nothing by itself. Once a sentence about each mistake stands there, the page has nothing to add
    let told = 0
    const off = answers.watch(() => told++)
    const errorOf = (id: string) => answers.get(Answers.key(id as 'box.get', { params })).error
    expect(answers.unsaid()).toBe(errorOf('box.get'))
    const [first, second] = [answers.says(errorOf('box.get')), answers.says(errorOf('box.get'))]
    expect(answers.unsaid()).toBe(errorOf('grpc.look'))
    const third = answers.says(errorOf('grpc.look'))
    expect(answers.unsaid()).toBeNull()
    first()
    expect(answers.unsaid()).toBeNull()
    second()
    expect(answers.unsaid()).toBe(errorOf('box.get'))
    third()
    expect(told).toBe(6)
    // where the page would be stands why it is not there, and how to ask again: a second sentence about its parts would say the same once more
    const whole = answers.says(errorOf('grpc.look'), true)
    expect(answers.unsaid()).toBeNull()
    whole()
    expect(answers.unsaid()).toBe(errorOf('box.get'))
    expect(told).toBe(8)
    off()

    // a no stays a no, and what got no answer at all waits for the connection
    failing.clear()
    asks.length = 0
    const input = JSON.stringify({ params })
    await answers.askFailed()
    expect(asks.toSorted()).toEqual([`box.get ${input} 90000`, `grpc.look ${input}`])
    expect(answers.get(Answers.key('box.get', { params }))).toMatchObject({ data: 'well', error: null })
    expect(answers.unsaid()).toBeNull()

    // nobody looks at it any more; and what is on its way already is asked again only when a mistake comes of it
    failing.set('box.get', new ApiError(500, 'internal', '', [], 'n-3')).set('grpc.look', new ApiError(500, 'internal', '', [], 'n-4'))
    await answers.ask('box.get', { params })
    await answers.ask('grpc.look', { params })
    leave()
    asks.length = 0
    const coming = answers.ask('box.get', { params })
    await answers.askFailed()
    await coming
    expect(asks).toEqual([`box.get ${input}`, `box.get ${input}`])
    expect(answers.get(Answers.key('box.get', { params })).error?.status).toBe(500)
  })
  test('"Try again" asks once for the part beside it, also when the mistake stays', async () => {
    let asks = 0
    const answers = new Answers((() => (asks++, Promise.reject(new ApiError(500, 'internal', '', [], 'n-1')))) as unknown as Client)
    answers.subscribe(Answers.key('me.get', undefined), () => {})
    const ask = () => answers.ask('me.get', undefined)
    await ask()
    await answers.askFailed(ask)
    expect(asks).toBe(2)
  })
  test('"Try again" holds for the whole page, also for the parts whose mistake comes only after the press', async () => {
    const waiting: Array<{ id: string; answer(data: unknown): void; fail(status: number): void }> = []
    const client = ((id: string) => new Promise((answer, fail) => waiting.push({ id, answer, fail: (status) => fail(new ApiError(status, 'internal', '', [], 'n-1')) }))) as unknown as Client
    const answers = new Answers(client)
    const params = { area: 'finance' }
    const [box, grpc, me] = [Answers.key('box.get', { params }), Answers.key('grpc.look', { params }), Answers.key('me.get', undefined)]
    for (const key of [box, grpc, me]) answers.subscribe(key, () => {})
    const all = [answers.ask('box.get', { params }), answers.ask('grpc.look', { params }), answers.ask('me.get', undefined)]
    waiting[0]!.fail(500)
    await all[0]
    expect(answers.get(box).error?.status).toBe(500)

    const pressed = answers.askFailed()
    expect(waiting.map(({ id }) => id)).toEqual(['box.get', 'grpc.look', 'me.get', 'box.get'])
    // both were asked before the press. Of a no there is nothing to ask again
    waiting[1]!.fail(503)
    waiting[2]!.fail(403)
    await all[2]
    await Bun.sleep(1)
    expect(waiting.map(({ id }) => id)).toEqual(['box.get', 'grpc.look', 'me.get', 'box.get', 'grpc.look'])
    expect(answers.get(grpc)).toMatchObject({ error: null, isLoading: true })
    expect(answers.get(me).error?.status).toBe(403)
    waiting[3]!.answer('box')
    // the second answer is the one that counts, and nobody asks a third time by themselves
    waiting[4]!.fail(500)
    await Promise.all([pressed, all[1]])
    expect(waiting).toHaveLength(5)
    expect(answers.get(box)).toMatchObject({ data: 'box', error: null })
    expect(answers.get(grpc)).toMatchObject({ isLoading: false, error: { status: 500 } })
  })
  test('an answer is fresh for a moment, but not when something was changed since', async () => {
    let now = 1_000
    const answers = new Answers((async () => 'page') as unknown as Client, () => now)
    const key = Answers.key('me.get', undefined)
    expect(answers.isFresh(key, 2_000)).toBe(false)
    await answers.ask('me.get', undefined)
    now = 3_000
    expect(answers.isFresh(key, 2_000)).toBe(true)
    expect(answers.isFresh(key, 1_999)).toBe(false)
    answers.changed()
    expect(answers.isFresh(key, 2_000)).toBe(false)
    now = 3_001
    await answers.ask('me.get', undefined)
    expect(answers.isFresh(key, 2_000)).toBe(true)
  })
  test('whatever a page changes makes what the Console has read before old, also when no answer came', async () => {
    let status = 204
    const console = createConsole({ base: 'https://tools.example.com/agents/', build: 'b1', window: windowAt('https://tools.example.com/agents/'), fetch: async (_url, { method }) => (method === 'GET' ? Response.json({ id: 'p1' }) : new Response(null, { status })) })
    const key = Answers.key('me.get', undefined)
    for (status of [204, 502]) {
      await console.answers.ask('me.get', undefined)
      await Bun.sleep(2)
      expect(console.answers.isFresh(key, 60_000)).toBe(true)
      await console.client('sign_in.end').catch(() => undefined)
      expect(console.answers.isFresh(key, 60_000)).toBe(false)
      await Bun.sleep(2)
    }
  })
  test('a page that asks with a POST has changed nothing: it asks once, and not because it has asked', async () => {
    const asked: string[] = []
    const { answers, client } = createConsole({
      base: 'https://tools.example.com/agents/', build: 'b1', window: windowAt('https://tools.example.com/agents/'),
      fetch: async (url, { method }) => {
        asked.push(`${method} ${new URL(url).pathname.split('/').at(-1)}`)
        return Response.json({ id: 'p1' })
      },
    })
    const look = { params: { place: 'a', invitation: 'i' }, body: { number: 1, secret: 's' } }
    answers.subscribe(Answers.key('outside_page.look', look), () => {})
    await answers.ask('outside_page.look', look)
    await Bun.sleep(2_200)
    expect(asked).toEqual(['POST look'])
    // what somebody types is looked at while they type
    await client('schedules.look', { params: { area: 'a' }, body: { name: 'n', value: null } })
    // and a page that opens asks a server what it offers, without a press
    await client('mcp_servers.look_again', { params: { area: 'a', connection: 'c' } })
    await client('start_lists.check', { params: { area: 'a' }, body: { start: 's', columns: ['c'], lines: [{ line: 2, cells: ['1'] }] } })
    await Bun.sleep(1_200)
    expect(asked).toEqual(['POST look', 'POST look', 'POST look', 'POST check'])
    // a press is another thing: at once, and a second later
    await client('sign_in.end')
    await Bun.sleep(1_200)
    expect(asked).toEqual(['POST look', 'POST look', 'POST look', 'POST check', 'POST sign-out', 'POST look', 'POST look'])
  })
  test('every request says for whom the page is drawn, except the question who is signed in: also after somebody else has signed in', async () => {
    // an id with such letters is one that no header takes as it is
    let id = 'ميا 王 🧾'
    const asked: Array<string | null> = []
    const { client, openStream, answers } = createConsole({
      base: 'https://tools.example.com/agents/', build: 'b1', window: windowAt('https://tools.example.com/agents/'),
      fetch: async (url, { headers, method }) => {
        asked.push(`${method} ${new URL(url).pathname.split('/').at(-1)} ${new Headers(headers).get('x-runtime-person')}`)
        return url.includes('/events') ? new Response('', { headers: { 'content-type': 'text/event-stream' } }) : method === 'GET' ? Response.json({ id, areas: [] }) : new Response(null, { status: 204 })
      },
    })
    await client('sign_in.end')
    await answers.ask('me.get', undefined)
    id = 'max'
    await answers.ask('me.get', undefined)
    await client('sign_in.end')
    await openStream('conversations.events', { params: { area: 'a', conversation: 'c' } }, { signal: new AbortController().signal })
    // the Runtime answers who is signed in to every page, whatever it says
    const first = encodeURIComponent('ميا 王 🧾')
    expect(asked).toEqual(['POST sign-out null', 'GET me null', `GET me ${first}`, `POST sign-out ${first}`, `GET events ${first}`])
  })
  test('it is known whether an answer is still on its way, so that a page that asks again and again waits for a slow one', async () => {
    const { answers, open, key } = asked()
    expect(answers.isAsked(key)).toBe(false)
    const [first, second] = [answers.ask('me.get', undefined), answers.ask('me.get', undefined)]
    open[1]!.answer('new')
    await second
    expect(answers.isAsked(key)).toBe(true)
    open[0]!.fail(new Unreachable(false))
    await first
    expect(answers.isAsked(key)).toBe(false)
  })
  test('another part of a page waits for the answer that is on its way, but not when something was changed since it was asked, nor for a question that a later one has overtaken', async () => {
    let now = 1_000
    const { answers, open, key } = asked(false, () => now)
    expect(answers.isComing(key)).toBe(false)
    const first = answers.ask('me.get', undefined)
    now = 1_060
    expect([answers.isComing(key), answers.isComing(key, 60), answers.isComing(key, 59)]).toEqual([true, true, false])
    answers.changed()
    expect(answers.isComing(key)).toBe(false)
    now = 1_061
    const second = answers.ask('me.get', undefined)
    expect(answers.isComing(key)).toBe(true)
    open[1]!.answer('new')
    await second
    // the first one is still open, and its answer will not count
    expect([answers.isAsked(key), answers.isComing(key)]).toEqual([true, false])
    open[0]!.fail(new Unreachable(false))
    await first
    // without an answer it is over too: whoever comes then asks again
    now = 1_100
    const third = answers.ask('me.get', undefined)
    open[2]!.fail(new Unreachable(false))
    await third
    expect(answers.isComing(key)).toBe(false)
  })
  test('of several parts that show the same answer again and again one asks, also after its answer is there, but not for what was so before a change', async () => {
    let now = 0
    const answers = new Answers((async () => 'page') as unknown as Client, Date.now, false, undefined, () => now)
    const key = Answers.key('runs.list', undefined)
    expect(answers.wasAsked(key, 30_000)).toBe(false)
    await answers.ask('runs.list', undefined)
    now = 29_999
    expect([answers.wasAsked(key, 30_000), answers.wasAsked(key, 1_500), answers.wasAsked(Answers.key('inbox.list', undefined), 30_000)]).toEqual([true, false, false])
    now = 30_000
    expect(answers.wasAsked(key, 30_000)).toBe(false)
    await answers.ask('runs.list', undefined)
    now = 30_001
    answers.changed()
    expect(answers.wasAsked(key, 30_000)).toBe(false)
  })
  test('a part that waits longer than others takes the answer that is on its way when that one waits as long', async () => {
    const { answers, open, key } = asked()
    const short = answers.ask('me.get', undefined)
    expect([answers.isComing(key), answers.isComing(key, Infinity, 90_000)]).toEqual([true, false])
    const long = answers.ask('me.get', undefined, 90_000)
    expect([answers.isComing(key), answers.isComing(key, Infinity, 90_000), answers.isComing(key, Infinity, 90_001)]).toEqual([true, true, false])
    open[1]!.answer('new')
    await long
    open[0]!.answer('old')
    await short
    expect(answers.get(key).data as unknown).toBe('new')
  })
  test('without an answer, and after the session ended, what was there stays with its age; after a refusal it is gone', async () => {
    const { answers, open, key } = asked()
    const ask = async (how: (one: (typeof open)[number]) => void) => {
      const question = answers.ask('me.get', undefined)
      how(open.at(-1)!)
      await question
      return answers.get(key)
    }
    await ask((one) => one.answer('known'))
    expect(await ask((one) => one.fail(new Unreachable(false)))).toEqual({ data: 'known', at: 77, heardAt: 77, error: null, isLoading: false, isLost: true })
    expect(await ask((one) => one.fail(new ApiError(401, 'not_signed_in', '', [], null)))).toMatchObject({ data: 'known', error: null })
    const forbidden = new ApiError(403, 'forbidden', '', [], null)
    expect(await ask((one) => one.fail(forbidden))).toEqual({ data: undefined, at: null, heardAt: 77, error: forbidden, isLoading: false, isLost: false })
    expect(await ask((one) => one.answer('again'))).toMatchObject({ data: 'again', error: null })
  })
  test('an answer that does not come is lost until one comes, also while the page asks again', async () => {
    const { answers, open, key } = asked()
    expect(answers.get(key).isLost).toBe(false)
    const first = answers.ask('me.get', undefined)
    expect(answers.get(key).isLost).toBe(false)
    open[0]!.fail(new Unreachable(false))
    await first
    expect(answers.get(key)).toMatchObject({ data: undefined, error: null, isLost: true })
    const second = answers.ask('me.get', undefined)
    expect(answers.get(key)).toMatchObject({ isLoading: true, isLost: true })
    open[1]!.answer('here')
    await second
    expect(answers.get(key)).toMatchObject({ data: 'here', isLost: false })
  })
  test('a page that asks again keeps the first of the same refusals, with its number; another one, and the same one after an answer, are new', async () => {
    const { answers, open, key } = asked()
    const no = async (status: number, code: string, requestId: string, reason: string | null = null) => {
      const question = answers.ask('me.get', undefined)
      open.at(-1)!.fail(new ApiError(status, code, `Said at ${requestId}`, [], requestId, reason))
      await question
      return answers.get(key).error?.requestId
    }
    expect(await no(404, 'not_found', 'r1')).toBe('r1')
    const first = answers.get(key).error
    expect(await no(404, 'not_found', 'r2')).toBe('r1')
    // the same object: nothing on the page is drawn anew
    expect(answers.get(key).error).toBe(first)
    expect(await no(403, 'forbidden', 'r3')).toBe('r3')
    expect(await no(403, 'forbidden', 'r4', 'other_area')).toBe('r4')
    expect(await no(500, 'internal', 'r5')).toBe('r5')
    expect(await no(503, 'internal', 'r6')).toBe('r6')
    const answered = answers.ask('me.get', undefined)
    open.at(-1)!.answer('known')
    await answered
    expect(await no(503, 'internal', 'r7')).toBe('r7')
    // the Runtime went away in between, which says nothing about its no
    const away = answers.ask('me.get', undefined)
    open.at(-1)!.fail(new Unreachable(false))
    await away
    expect(await no(503, 'internal', 'r8')).toBe('r7')
  })
  test('the same input has the same place, another input another one', () => {
    expect(Answers.key('area.get', { params: { area: 'a' } })).toBe(Answers.key('area.get', { params: { area: 'a' } }))
    expect(Answers.key('area.get', { params: { area: 'a' } })).not.toBe(Answers.key('area.get', { params: { area: 'b' } }))
    expect(Answers.key('me.get', undefined)).toBe(Answers.key('me.get', {}))
  })
  test('a question that takes longer than others waits longer, and the others as long as always', async () => {
    const waits: unknown[] = []
    const answers = new Answers((async (_id: string, _input: unknown, options: unknown) => void waits.push(options)) as unknown as Client)
    await answers.ask('me.get', undefined, 150_000)
    await answers.ask('me.get', undefined)
    expect(waits).toEqual([{ timeoutMs: 150_000 }, {}])
  })
  test('of many pages, those that nobody looks at are forgotten, and those that are open stay', async () => {
    const answers = new Answers((async (_: string, input: { params: { area: string } }) => input.params.area) as unknown as Client)
    const input = (n: number) => ({ params: { area: `a${n}` } })
    const key = (n: number) => Answers.key('area.get', input(n))
    answers.subscribe(key(0), () => undefined)
    for (let n = 0; n < 150; n++) await answers.ask('area.get', input(n))
    expect(answers.get(key(0)).data as unknown).toBe('a0')
    expect(answers.get(key(1)).data).toBeUndefined()
    expect(answers.get(key(149)).data as unknown).toBe('a149')
  })
})

describe('the address', () => {
  test('names the area, the page and what is on it, below the path of the Runtime', () => {
    for (const base of ['/', '/agents/', '/tools/agents/']) {
      expect(placeOf(base, base)).toEqual({ kind: 'start' })
      expect(placeOf(`${base}areas/finance`, base)).toEqual({ kind: 'area', area: 'finance', page: '', rest: [] })
      expect(placeOf(`${base}areas/finance/inbox/a%2F1/x/`, base)).toEqual({ kind: 'area', area: 'finance', page: 'inbox', rest: ['a/1', 'x'] })
      expect(placeOf(`${base}signed-in`, base)).toEqual({ kind: 'signed_in' })
      expect(placeOf(`${base}answer/finance`, base, '#a.1.b')).toEqual({ kind: 'outside', area: 'finance', link: 'a.1.b' })
      expect(placeOf(`${base}answer/s%C3%BCd%2Fost/`, base)).toEqual({ kind: 'outside', area: 'süd/ost', link: '' })
      expect(placeOf(`${base}work`, base)).toEqual({ kind: 'work', area: '', page: '', rest: [] })
      expect(placeOf(`${base}work/finance/cases/asked/a%2F1/`, base)).toEqual({ kind: 'work', area: 'finance', page: 'cases', rest: ['asked', 'a/1'] })
      for (const path of ['areas', 'inbox', 'signed-in/x', 'answer', 'answer/finance/x', 'areas/%E0%A4%A']) expect(placeOf(base + path, base)).toEqual({ kind: 'unknown' })
    }
    expect(placeOf('/agents', '/agents/')).toEqual({ kind: 'start' })
    expect(placeOf('/agents-2/areas/finance', '/agents/')).toEqual({ kind: 'unknown' })
  })
  test('what is written into it comes out again', () => {
    for (const parts of [['finance', 'inbox', 'a/b?c#d'], ['ä ö', 'runs', '100%']]) expect(placeOf(`/agents/${areaPath(parts[0]!, ...parts.slice(1))}`, '/agents/')).toEqual({ kind: 'area', area: parts[0]!, page: parts[1]!, rest: parts.slice(2) })
  })

  test('a program that wrote the address anew: a sign behind the area or the page, capital letters, words that count, and a "#" that came with the path', () => {
    const inbox = { kind: 'area' as const, area: 'finance', page: 'inbox', rest: [] }
    for (const more of ['.', ').', '%3E', '”', '%C2%A0', '%3Futm_source%3Dmail', '&amp;x=1']) expect([more, placeOf(`/areas/finance/inbox${more}`, '/')]).toEqual([more, inbox])
    for (const more of [',', '%3F', '%22']) expect(placeOf(`/areas/finance${more}`, '/')).toEqual({ ...inbox, page: '' })
    expect(placeOf('/areas/Finance/INBOX', '/')).toEqual(inbox)
    const answer = { kind: 'outside' as const, area: 'finance', link: 'a-1.1.b_2.yes' }
    for (const path of ['finance%23a-1.1.b_2.yes', 'finance%23a-1.1.b_2.yes/']) expect(placeOf(`/agents/answer/${path}`, '/agents/')).toEqual(answer)
    expect(placeOf('/agents/answer/finance', '/agents/', '#a-1.1.b_2.yes')).toEqual(answer)
  })

  test('on the pages for employees, each way of the Console leads to the same thing there, or nowhere', () => {
    const leads = (path: string) => pathAtWork(path, 'finance')
    expect(['/', 'areas/finance', 'areas/finance/inbox', 'areas/finance/inbox/i1?x=1', 'areas/finance/runs/r1', 'areas/finance/runs?state=done', 'areas/finance/starts/refunds.desk', 'areas/finance/conversations/c%2F1'].map(leads)).toEqual([
      'work/finance', 'work/finance', 'work/finance/cases/asked', 'work/finance/cases/asked/i1?x=1', 'work/finance/cases/r1', 'work/finance/cases?state=done', 'work/finance/forms/refunds.desk', 'work/finance/chat/c%2F1',
    ])
    expect(leads('work/sales/chat')).toBe('work/sales/chat')
    // what only the Console has, another area, and what stands inside of a run
    for (const path of ['areas/finance/overview', 'areas/finance/agents/a/b', 'areas/finance/inbox/unknown/u1', 'areas/finance/runs/r1/actions/a1', 'areas/finance/access', 'areas/sales/inbox', 'areas']) expect([path, leads(path)]).toEqual([path, null])
  })
  test('a way that leads nowhere is not gone, and the same way in the Console is', () => {
    const at = (path: string) => {
      const window = windowAt(`https://tools.example.com/agents/${path}`)
      return { window, address: new Address({ base: '/agents/', window }) }
    }
    const work = at(workPath('finance', 'chat'))
    work.address.go('areas/finance/access')
    work.address.go('areas/finance/runs/r1')
    expect(work.window.steps()).toEqual(['/agents/work/finance/chat', '/agents/work/finance/cases/r1'])
    const console = at('areas/finance/inbox')
    console.address.go('areas/finance/runs/r1')
    expect(console.window.steps()).toEqual(['/agents/areas/finance/inbox', '/agents/areas/finance/runs/r1'])
  })

  test('a link with a sign too many, or in capital letters, still names its entry; every other part stays as it is', () => {
    const id = '0199a3c1-7f2e-7abc-8def-0123456789ab'
    const restOf = (...parts: string[]) => {
      const place = placeOf(`/areas/finance/inbox/${parts.join('/')}`, '/')
      return place.kind === 'area' ? place.rest : place
    }
    for (const more of ['.', ',', ')', '%3E', '%3E.', '%20', '%0D%0A', '%22', '%E2%80%9C', '%E2%80%9D.', '%C2%BB', '*', '_', ']', '%3Futm_source=chat', '&utm=1', '%23part', '%3Cbr%3E', '...']) expect([more, restOf(id + more)]).toEqual([more, [id]])
    expect(restOf(id.toUpperCase())).toEqual([id])
    expect(restOf('unknown', `${id.toUpperCase()}.`)).toEqual(['unknown', id])
    expect(restOf(id, 'actions', `${id})`)).toEqual([id, 'actions', id])
    // these are other names, also when an id is their beginning
    for (const other of [`${id}-2`, `${id}a`, `${id}%2Fbook`, `${id}:letter`, `${id}.letter`, `x${id}`, id.slice(1), 'approval%20of%20x.', 'REFUND.', '%2E']) expect([other, restOf(other)]).toEqual([other, [decodeURIComponent(other)]])
  })

  test('a step forward, a replaced one and one back; the same page twice is one step', () => {
    const window = windowAt('https://tools.example.com/agents/')
    const address = new Address({ base: '/agents/', window })
    let changes = 0
    address.subscribe(() => changes++)
    address.go('areas/finance/overview', { replace: true })
    expect(address.hasMoved).toBe(false)
    address.go('areas/finance/access')
    address.go('areas/finance/access')
    expect(address.hasMoved).toBe(true)
    expect(window.steps()).toEqual(['/agents/areas/finance/overview', '/agents/areas/finance/access'])
    window.back()
    expect(address.get()).toMatchObject({ page: 'overview' })
    expect(changes).toBe(4)
  })
  test('after "back", it knows to which page the person had gone from there, also over several pages', () => {
    const window = windowAt('https://tools.example.com/agents/areas/finance/runs?state=done')
    const address = new Address({ base: '/agents/', window })
    address.go('areas/finance/runs/a')
    expect(address.cameBackFrom).toBeNull()
    address.go('areas/finance/runs/b')
    window.back()
    expect(address.cameBackFrom).toBe('/agents/areas/finance/runs/b')
    window.back()
    expect(address.cameBackFrom).toBe('/agents/areas/finance/runs/a')
    // forward again, to a page from which they had gone on, and to the last one
    window.on()
    expect(address.cameBackFrom).toBe('/agents/areas/finance/runs/b')
    window.on()
    expect(address.cameBackFrom).toBeNull()
    window.back()
    address.go('areas/finance/access')
    expect(address.cameBackFrom).toBeNull()
  })
  test('after "back", it knows which one of several links to the same page was pressed', () => {
    const window = windowAt('https://tools.example.com/agents/areas/finance/releases')
    const address = new Address({ base: '/agents/', window })
    address.go('areas/finance/releases/a', { nth: 1 })
    expect(address.cameBackBy).toBe(0)
    address.go('areas/finance/runs/b')
    window.back()
    expect([address.cameBackFrom, address.cameBackBy]).toEqual(['/agents/areas/finance/runs/b', 0])
    window.back()
    expect([address.cameBackFrom, address.cameBackBy]).toEqual(['/agents/areas/finance/releases/a', 1])
  })
  test('what somebody opened on a page is there again after "back" and "forward", and not on a new visit or for another question', () => {
    const window = windowAt('https://tools.example.com/agents/areas/finance/models')
    const address = new Address({ base: '/agents/', window })
    expect(address.kept('models')).toBeUndefined()
    address.keep('models', 120)
    address.keep('roles', 40)
    address.go('areas/finance/models/a')
    expect(address.kept('models')).toBeUndefined()
    window.back()
    expect([address.kept('models'), address.kept('roles')]).toEqual([120, 40])
    address.go('areas/finance/models?maker=a', { replace: true })
    expect(address.kept('models')).toBeUndefined()
    window.on()
    address.go('areas/finance/models')
    expect(address.kept('models')).toBeUndefined()
  })
  test('what a page does later than its person leads on only while they are still on it', () => {
    const window = windowAt('https://tools.example.com/agents/areas/finance/inbox/a1')
    const address = new Address({ base: '/agents/', window })
    const ofPage = address.ofPage()
    // what stands behind the "?" is the same page
    ofPage.go('areas/finance/inbox/a1?tab=2')
    address.go('areas/finance/runs')
    ofPage.go('areas/finance/inbox')
    ofPage.go('areas/finance/inbox', { replace: true })
    expect(window.steps()).toEqual(['/agents/areas/finance/inbox/a1', '/agents/areas/finance/inbox/a1?tab=2', '/agents/areas/finance/runs'])
    expect(ofPage.get()).toMatchObject({ page: 'runs' })
    expect(ofPage.here()).toBe('/areas/finance/runs')
    // back on it they have it anew: nothing takes them to another entry, and what is gone leads up to its list
    window.back()
    ofPage.go('areas/finance/inbox/a2')
    expect(ofPage.here()).toBe('/areas/finance/inbox/a1?tab=2')
    ofPage.go('areas/finance/inbox?said=gone')
    expect(ofPage.here()).toBe('/areas/finance/inbox?said=gone')
  })
  test('who has come back to a form and begun with the next one is not taken to the list', () => {
    const window = windowAt('https://tools.example.com/agents/areas/finance/requests/new')
    const address = new Address({ base: '/agents/', window })
    const [leadOn, ofPage] = [address.wayOn(), address.ofPage()]
    address.go('areas/finance/requests')
    window.back()
    expect(leadOn('areas/finance/requests')).toBe(false)
    ofPage.go('areas/finance/requests')
    expect(address.here()).toBe('/areas/finance/requests/new')
    expect(address.wayOn()('areas/finance/requests')).toBe(true)
    expect(address.here()).toBe('/areas/finance/requests')
  })
  test('it counts the pages that were opened, and another question is the same page', () => {
    const window = windowAt('https://tools.example.com/agents/areas/finance/inbox/a1')
    const address = new Address({ base: '/agents/', window })
    address.go('areas/finance/inbox/a1?tab=2')
    expect(address.pages).toBe(0)
    address.go('areas/finance/runs')
    window.back()
    expect(address.pages).toBe(2)
  })
  test('where a sign-in comes back to', () => {
    expect(new Address({ base: '/agents/', window: windowAt('https://tools.example.com/agents') }).here()).toBe('/')
    expect(new Address({ base: '/agents/', window: windowAt('https://tools.example.com/agents/areas/finance/inbox?tab=2') }).here()).toBe('/areas/finance/inbox?tab=2')
  })
})

describe('what the browser remembers', () => {
  test('across tabs when it may, and within the tab when the browser forbids it or is full', () => {
    const kept = new Map<string, string>()
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) }
    createMemory(() => storage).set('area', 'finance')
    expect(createMemory(() => storage).get('area')).toBe('finance')
    const forbidden = createMemory(() => {
      throw new DOMException('The operation is insecure.', 'SecurityError')
    })
    expect(forbidden.get('area')).toBeNull()
    forbidden.set('area', 'sales')
    expect(forbidden.get('area')).toBe('sales')
    const full = createMemory(() => ({ ...storage, setItem: () => { throw new DOMException('full', 'QuotaExceededError') } }))
    full.set('area', 'legal')
    expect(full.get('area')).toBe('legal')
  })
  test('a tab keeps the area that it went to, also when another tab went to another one', () => {
    const kept = new Map<string, string>()
    const storage = () => ({ getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) })
    const [one, two] = [createMemory(storage), createMemory(storage)]
    one.set('area', 'finance')
    two.set('area', 'sales')
    expect(one.get('area')).toBe('finance')
  })
  test('the Runtime hears the language for the pages that it shows itself, below its own path only', () => {
    expect(languageCookie('/', 'de', false)).toBe('nexgile_console_language=de; Path=/; Max-Age=31536000; SameSite=Lax')
    expect(languageCookie('/agents/', 'en', true)).toBe('nexgile_console_language=en; Path=/agents; Max-Age=31536000; SameSite=Lax; Secure')
  })
})
