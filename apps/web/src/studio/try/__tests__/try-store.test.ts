/** The page's own look at a try (STU-10): when it asks, how the answers become one picture, and what it does without a connection. */
import { afterEach, describe, expect, test } from 'bun:test'
import type { StudioTryLook } from '@nexgile/platform-client'
import type { StudioClient } from '../../home-store'
import { IDS } from '../../../shell/__tests__/fake-fetch'
import { TryStore } from '../try-store'
import { DONE, look, result, said, step, tried, TRY } from './made-up'

const error = (status: number, code = 'internal', more: object = {}) => Object.assign(new Error(code), { status, code, ...more })
const settled = async () => { for (let turn = 0; turn < 10; turn++) await new Promise((resolve) => setTimeout(resolve, 0)) }
const stops: (() => void)[] = []
afterEach(() => { for (const stop of stops.splice(0)) stop() })

type Answer = StudioTryLook | Error | Promise<StudioTryLook>
/** Each question gets the next of the answers. The clock stands until the test moves it: `go` ends the pause. */
function setUp(answers: Answer[], { isHidden = () => false }: { isHidden?(): boolean } = {}) {
  const asked: number[] = []
  const pauses: { ms: number; end(): void }[] = []
  const signals: AbortSignal[] = []
  const client = {
    async call(route: string, { params, query }: { params: object; query: { after: number } }, { signal }: { signal: AbortSignal }) {
      expect([route, params]).toEqual(['studio.tries.look', { orgId: IDS.acme, projectId: IDS.beta, tryId: TRY }])
      asked.push(query.after)
      signals.push(signal)
      const answer = await (answers.shift() ?? Promise.withResolvers<never>().promise)
      if (answer instanceof Error) throw answer
      return answer
    },
  } as unknown as StudioClient
  const store = new TryStore({
    client, params: { orgId: IDS.acme, projectId: IDS.beta }, now: () => 5, isHidden,
    pause: (ms, signal) => new Promise((resolve) => { pauses.push({ ms, end: resolve }); signal.addEventListener('abort', () => resolve(), { once: true }) }),
  }, TRY)
  const start = () => { const stop = store.start(); stops.push(stop); return stop }
  const go = async () => { pauses.at(-1)!.end(); await settled() }
  return { store, asked, pauses, signals, answers, start, go, now: () => store.getSnapshot(), keys: () => store.getSnapshot().seen!.steps.map(({ key, state }) => `${key} ${state}`) }
}
const placed = (place: number, more: Parameters<typeof step>[0]) => ({ place, step: step(more) })

describe('a try that runs', () => {
  test('is asked for once a second with the number of the last answer, and ends with its end', async () => {
    const { start, asked, pauses, go, now, keys } = setUp([
      look({ try: tried({ state: 'waiting', takenAt: null }) }),
      look({ steps: [placed(1, { key: 'read-letter', state: 'running', endedAt: null })], at: 4 }),
      look({ steps: [placed(1, { key: 'read-letter' }), placed(2, { key: 'invoice', state: 'running', endedAt: null })], at: 9 }),
      look({ try: tried(DONE), steps: [placed(2, { key: 'invoice' })], at: 11, result: result() }),
    ])
    expect(now()).toEqual({ seen: null, error: null })
    start()
    await settled()
    expect(now().seen).toMatchObject({ steps: [], isWhole: true, seenAt: 5, result: null, try: { state: 'waiting' } })
    await go()
    expect(keys()).toEqual(['read-letter running'])
    await go()
    // the whole step again takes the place of the one before
    expect(keys()).toEqual(['read-letter done', 'invoice running'])
    await go()
    expect(keys()).toEqual(['read-letter done', 'invoice done'])
    expect(now().seen!.result!.state).toBe('done')
    expect(asked).toEqual([0, 0, 4, 9])
    expect(pauses.map(({ ms }) => ms)).toEqual([1_000, 1_000, 1_000])
  })
  test('that somebody stops is looked at a few times more: only then it is known what it has cost', async () => {
    const STOPPED = { ...DONE, state: 'stopped' } as const
    const { start, store, asked, pauses, go, now, keys } = setUp([
      look({ steps: [placed(1, { key: 'read-letter', state: 'running', endedAt: null })], at: 4 }),
      look({ try: tried({ ...STOPPED, costUsd: '0' }), at: 4 }),
      error(500),
      look({ try: tried({ ...STOPPED, costUsd: '0.02' }), steps: [placed(1, { key: 'read-letter', state: 'canceled' })], at: 5 }),
      ...Array.from({ length: 3 }, () => look({ try: tried({ ...STOPPED, costUsd: '0.02' }), at: 5 })),
    ])
    start()
    await settled()
    await go()
    expect([now().seen!.try.state, now().seen!.try.costUsd, store.isAtRest]).toEqual(['stopped', '0', false])
    for (let turn = 0; turn < 4; turn++) await go()
    expect([now().seen!.try.costUsd, keys(), store.isAtRest]).toEqual(['0.02', ['read-letter canceled'], false])
    await go()
    expect(store.isAtRest).toBe(true)
    await go()
    expect(asked).toEqual([0, 4, 4, 4, 5, 5, 5])
    expect(pauses.map(({ ms }) => ms)).toEqual([1_000, 500, 2_000, 1_000, 2_500, 5_000])
  })
  test('steps stand in the order in which they began, also when an earlier one comes later', async () => {
    const { start, keys, go } = setUp([look({ steps: [placed(3, { key: 'c' }), placed(1, { key: 'a' })], at: 2 }), look({ steps: [placed(2, { key: 'b' })], at: 3 })])
    start()
    await settled()
    await go()
    expect(keys()).toEqual(['a done', 'b done', 'c done'])
  })
  test('a long one comes in parts without a pause, and is whole with the last', async () => {
    const last = Promise.withResolvers<StudioTryLook>()
    const { start, asked, pauses, now } = setUp([look({ try: tried(DONE), steps: [placed(1, { key: 'a' })], at: 4, more: true, result: result() }), last.promise])
    start()
    await settled()
    expect([asked, pauses.length, now().seen!.isWhole]).toEqual([[0, 4], 0, false])
    last.resolve(look({ try: tried(DONE), steps: [placed(2, { key: 'b' })], at: 6, result: result() }))
    await settled()
    expect([now().seen!.isWhole, now().seen!.steps.length, asked.length]).toEqual([true, 2, 2])
  })
  test('what was said comes whole each time, and `now` asks at once', async () => {
    const line = said(1, { do: 'go_on', step: 'rest' }, { heardAt: null })
    const { store, start, asked, now } = setUp([look(), look({ said: [line] })])
    start()
    await settled()
    store.now()
    await settled()
    expect(asked).toHaveLength(2)
    expect(now().seen!.said).toEqual([line])
  })
  test('is asked for less often while nobody looks at the page', async () => {
    const { start, pauses } = setUp([look()], { isHidden: () => true })
    start()
    await settled()
    expect(pauses[0]!.ms).toBe(5_000)
  })
})

describe('without an answer', () => {
  test('keeps what it knows, waits longer each time, and forgets the trouble with the next answer', async () => {
    const { start, pauses, go, now } = setUp([look({ steps: [placed(1, { key: 'a' })], at: 1 }), error(502), error(500), Object.assign(new TypeError('no connection')), look({ at: 1 })])
    start()
    await settled()
    for (let count = 0; count < 3; count++) await go()
    expect(now().seen!.steps).toHaveLength(1)
    expect(now().error).toBeInstanceOf(TypeError)
    expect(pauses.map(({ ms }) => ms)).toEqual([1_000, 2_000, 4_000, 8_000])
    await go()
    expect([now().error, pauses.at(-1)!.ms]).toEqual([null, 1_000])
  })
  test('never waits longer than half a minute', async () => {
    const { start, pauses, go } = setUp(Array.from({ length: 8 }, () => error(503)))
    start()
    await settled()
    for (let count = 0; count < 7; count++) await go()
    expect(pauses.map(({ ms }) => ms)).toEqual([2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000, 30_000])
  })
  test('too many questions: waits as long as the service says', async () => {
    const { start, pauses } = setUp([error(429, 'rate_limited', { retryAfterSeconds: 17 })])
    start()
    await settled()
    expect(pauses[0]!.ms).toBe(17_000)
  })
  test('asks no more when nobody will ever answer: signed out, not allowed or deleted', async () => {
    for (const status of [401, 403, 404]) {
      const { start, pauses, now, store, answers, asked } = setUp([error(status, 'not_found')])
      start()
      await settled()
      expect([pauses.length, now().seen, (now().error as { status: number }).status]).toEqual([0, null, status])
      // the person can still ask by hand
      answers.push(look({ try: tried(DONE) }))
      store.now()
      await settled()
      expect([asked.length, now().error, now().seen?.try.state]).toEqual([2, null, 'done'])
    }
  })
})

test('a page that is left asks no more and takes no late answer; coming back goes on where it was', async () => {
  const late = Promise.withResolvers<StudioTryLook>()
  const { start, asked, signals, now, answers } = setUp([look({ steps: [placed(1, { key: 'a' })], at: 3 }), late.promise])
  const stop = start()
  await settled()
  expect(now().seen!.steps).toHaveLength(1)
  stop()
  await settled()
  expect(asked).toEqual([0])
  const again = start()
  await settled()
  expect(asked).toEqual([0, 3])
  again()
  expect(signals[1]!.aborted).toBe(true)
  late.resolve(look({ try: tried(DONE), at: 9 }))
  await settled()
  expect(now().seen!.try.state).toBe('running')
  answers.push(look({ try: tried(DONE), at: 9 }))
  start()
  await settled()
  expect([asked, now().seen!.try.state]).toEqual([[0, 3, 3], 'done'])
})

describe('all of a try at once', () => {
  test('comes when the last part is here, also after a lost connection, and nothing is asked after it', async () => {
    const { store, asked, go } = setUp([
      look({ try: tried(DONE), steps: [placed(1, { key: 'read-letter' })], at: 4, more: true }), error(503), look({ try: tried(DONE), steps: [placed(2, { key: 'invoice' })], at: 9 }),
    ])
    const whole = store.readWhole(new AbortController().signal)
    await settled()
    await go()
    expect((await whole)!.steps.map(({ key }) => key)).toEqual(['read-letter', 'invoice'])
    await settled()
    expect(asked).toEqual([0, 4, 4])
  })
  test('is null when nobody can read it any more, or nobody waits for it', async () => {
    expect(await setUp([error(404, 'not_found')]).store.readWhole(new AbortController().signal)).toBeNull()
    const stop = new AbortController()
    const { store, signals } = setUp([])
    const whole = store.readWhole(stop.signal)
    stop.abort()
    expect(await whole).toBeNull()
    expect(signals[0]!.aborted).toBe(true)
  })
  test('is null for somebody who had left before, and nothing is asked any more', async () => {
    const { store, asked, signals } = setUp([])
    expect(await store.readWhole(AbortSignal.abort())).toBeNull()
    await settled()
    expect(asked.length).toBeLessThanOrEqual(1)
    expect(signals.every(({ aborted }) => aborted)).toBe(true)
  })
  test('is an error at once for somebody who sits before it, and nothing is asked behind their back', async () => {
    const { store, asked } = setUp([error(503), look({ try: tried(DONE), at: 4 })])
    await expect(store.readWhole(new AbortController().signal, { isAwaited: true })).rejects.toMatchObject({ status: 503 })
    await settled()
    expect(asked).toEqual([0])
    expect(await setUp([error(404, 'not_found')]).store.readWhole(new AbortController().signal, { isAwaited: true })).toBeNull()
  })
})
