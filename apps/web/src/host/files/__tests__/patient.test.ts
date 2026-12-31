/** Asking until there is an answer (SHW-8): what is waited for, how long, and when it is asked again at once. */
import { afterEach, describe, expect, setSystemTime, spyOn, test } from 'bun:test'
import { createPatient, onBackAgain, passes } from '../patient'
import { platformError } from './storage'

function clock() {
  let time = 0
  const waits: number[] = []
  return { now: () => time, waits, pass: (ms: number) => { time += ms }, sleep: async (ms: number, signal: AbortSignal) => { signal.throwIfAborted(); waits.push(ms); time += ms } }
}
const signal = () => new AbortController().signal
const failure = (promise: Promise<unknown>) => promise.then(() => { throw new Error('expected a failure') }, (error: unknown) => error)

describe('what passes by itself', () => {
  test('the line, a server that is not there or starts again, too many at once, a sign-in that ended', () => {
    for (const [status, code] of [[0, 'network'], [0, 'timeout'], [503, 'unavailable'], [500, 'internal'], [429, 'rate_limited'], [401, 'unauthenticated']] as const) expect(passes(platformError(status, code))).toBe(true)
    for (const [status, code] of [[403, 'forbidden'], [404, 'not_found'], [409, 'conflict'], [413, 'payload_too_large'], [400, 'checksum_mismatch']] as const) expect(passes(platformError(status, code))).toBe(false)
    expect(passes(new Error('x'))).toBe(false)
  })
})

describe('ask', () => {
  test('waits a little longer each time, at most half a minute, and says since when the line is gone and when it is back', async () => {
    const time = clock()
    const line: Array<number | null> = []
    const patient = createPatient({ signal: signal(), now: time.now, sleep: time.sleep, random: () => 0.5, onLine: (since) => line.push(since) })
    let times = 0
    time.pass(500)
    expect(await patient.ask(async () => { if (++times < 9) throw platformError(0, 'network'); return 'here' })).toBe('here')
    expect(time.waits).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000])
    expect(line).toEqual([500, null])
  })

  test('too many at once: it waits as long as the server says, and the line is not gone', async () => {
    const time = clock()
    const line: unknown[] = []
    const busy: Array<number | null> = []
    const patient = createPatient({ signal: signal(), now: time.now, sleep: time.sleep, onLine: (since) => line.push(since), onBusy: (until) => busy.push(until) })
    let times = 0
    await patient.ask(async () => { if (++times === 1) throw platformError(429, 'rate_limited', { retryAfterSeconds: 42 }) })
    expect(time.waits).toEqual([42_000])
    expect(busy).toEqual([42_000, null])
    expect(line).toEqual([])
  })

  test('what does not pass is thrown at once; an error of the server itself after twelve times', async () => {
    const time = clock()
    const patient = createPatient({ signal: signal(), now: time.now, sleep: time.sleep })
    expect(await failure(patient.ask(async () => { throw platformError(403, 'forbidden') }))).toMatchObject({ code: 'forbidden' })
    expect(time.waits).toEqual([])
    let times = 0
    expect(await failure(patient.ask(async () => { times++; throw platformError(500, 'internal') }))).toMatchObject({ code: 'internal' })
    expect(times).toBe(13)
  })

  test('the network is back: the wait and the request of before end, and it is asked again at once', async () => {
    const patient = createPatient({ signal: signal(), random: () => 0.5 })
    let times = 0
    const waiting = patient.ask(async () => { if (++times === 1) throw platformError(0, 'network'); return times })
    await Bun.sleep(5)
    expect(times).toBe(1)
    patient.again()
    expect(await waiting).toBe(2)

    // A request that hangs, as one does after the computer slept
    const line: Array<number | null> = []
    const slept = createPatient({ signal: signal(), onLine: (since) => line.push(since) })
    let asked = 0
    const hanging = slept.ask((soon) => (++asked === 1 ? new Promise<string>((_, reject) => soon!.addEventListener('abort', () => reject(soon!.reason))) : Promise.resolve('here')))
    await Bun.sleep(1)
    slept.again(1234)
    expect(await hanging).toBe('here')
    expect(line).toEqual([1234, null])
  })

  test('the end of the signal ends it, also in the middle of a wait', async () => {
    const stop = new AbortController()
    const patient = createPatient({ signal: stop.signal })
    const waiting = failure(patient.ask(async () => { throw platformError(0, 'network') }))
    await Bun.sleep(5)
    stop.abort(new DOMException('Stopped', 'AbortError'))
    expect(await waiting).toMatchObject({ name: 'AbortError' })
    expect(await failure(patient.ask(async () => 'never'))).toMatchObject({ name: 'AbortError' })
  })
})

describe('when it is asked again at once', () => {
  const hadWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  afterEach(() => {
    setSystemTime()
    if (hadWindow) Object.defineProperty(globalThis, 'window', hadWindow)
    else delete (globalThis as { window?: unknown }).window
  })

  test('the browser has a network again, or the computer slept: then with the moment it fell asleep; not after it ended', () => {
    const page = new EventTarget()
    Object.defineProperty(globalThis, 'window', { value: page, configurable: true })
    let look = () => {}
    const ticks = spyOn(globalThis, 'setInterval').mockImplementation(((run: () => void) => { look = run; return 0 }) as never)
    try {
      setSystemTime(1_000_000)
      const told: Array<number | undefined> = []
      const end = onBackAgain((sleptSince) => told.push(sleptSince))
      page.dispatchEvent(new Event('online'))
      expect(told).toEqual([undefined])
      setSystemTime(1_005_000)
      look()
      expect(told, 'nothing happened').toEqual([undefined])
      setSystemTime(1_065_000)
      look()
      expect(told).toEqual([undefined, 1_005_000])
      end()
      page.dispatchEvent(new Event('online'))
      expect(told).toHaveLength(2)
    } finally {
      ticks.mockRestore()
    }
  })
})
