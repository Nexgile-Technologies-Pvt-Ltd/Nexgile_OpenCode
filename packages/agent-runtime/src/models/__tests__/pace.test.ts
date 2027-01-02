/** The line in front of a maker that takes only so many questions in a minute (#2215). The time here is made up, and goes on when everybody waits. */
import { describe, expect, test } from 'bun:test'
import { workFor } from '../../clock/index.ts'
import type { Clock } from '../../contracts/index.ts'
import { type Asks, type MyTurn, Pace, type Turn } from '../pace.ts'

const START = Date.parse('2027-01-02T09:00:00Z')
const [SECOND, MINUTE, HOUR] = [1_000, 60_000, 3_600_000]
const NO = { message: 'Too many.', forOperators: 'The maker said: too many.' }

/** Everybody who waits has a time. When nobody does anything else, it is the next of these times. */
class MadeUpTime implements Clock {
  private at = START
  private count = 0
  private readonly waiting = new Map<number, { until: number; goOn(): void }>()
  /** Since the beginning, in milliseconds. */
  get passed(): number {
    return this.at - START
  }

  now(): Date {
    return new Date(this.at)
  }

  waitUntil(time: Date, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason)
      if (time.getTime() <= this.at) return resolve()
      const id = ++this.count
      const end = () => (this.waiting.delete(id), reject(signal!.reason))
      this.waiting.set(id, { until: time.getTime(), goOn: () => (this.waiting.delete(id), signal?.removeEventListener('abort', end), resolve()) })
      signal?.addEventListener('abort', end, { once: true })
    })
  }

  sleep(ms: number): Promise<void> {
    return this.waitUntil(new Date(this.at + ms))
  }

  setBack(ms: number): void {
    this.at -= ms
  }

  /** Until `work` is done. */
  async through<T>(work: Promise<T>, mostMs = 48 * HOUR): Promise<T> {
    let isOver = false
    const ended = work.finally(() => void (isOver = true))
    ended.catch(() => {})
    for (;;) {
      await new Promise((resolve) => setImmediate(resolve))
      if (isOver) return ended
      const next = Math.min(...[...this.waiting.values()].map(({ until }) => until))
      if (next === Number.POSITIVE_INFINITY) throw new Error('Nobody waits for a time, and it is not done.')
      if (next - START > mostMs) throw new Error(`It is not done after ${mostMs / MINUTE} minutes.`)
      this.at = Math.max(this.at, next)
      for (const one of [...this.waiting.values()]) if (one.until <= this.at) one.goOn()
    }
  }
}

/** The same numbers each time. */
function randomOf(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648
    return state / 2_147_483_648
  }
}

interface Account {
  /** So much comes back in a minute, and so much can be there at once. */
  perMinute: number
  atOnce?: number
  /** A question that is refused counts as well. */
  countsRefused?: boolean
  /** It says how long to wait. */
  names?: boolean
  size?: () => number
}

class Maker {
  taken = 0
  refused = 0
  readonly takenAt: number[] = []
  private left: number
  private at: number

  constructor(private readonly time: MadeUpTime, public account: Account) {
    this.left = account.atOnce ?? account.perMinute
    this.at = time.passed
  }

  /** Null: taken. Else what it asks to wait. */
  async ask(): Promise<{ askedMs: number | null } | null> {
    await this.time.sleep(30)
    const { perMinute, atOnce = perMinute, countsRefused, names = true, size = () => 1 } = this.account
    this.left = Math.min(atOnce, this.left + ((this.time.passed - this.at) / MINUTE) * perMinute)
    this.at = this.time.passed
    const mine = size()
    if (this.left >= mine) {
      this.left -= mine
      this.taken++
      this.takenAt.push(this.at)
      return null
    }
    this.refused++
    const askedMs = names ? Math.ceil((mine - this.left) / perMinute * 60) * SECOND : null
    if (countsRefused) this.left = Math.max(-perMinute, this.left - mine)
    return { askedMs }
  }

  inMinute(minute: number): number {
    return this.takenAt.filter((at) => Math.floor(at / MINUTE) === minute).length
  }
}

const ANSWERS_MS = 1_000
type Came = 'answer' | 'refused' | Exclude<Turn, { kind: 'goes' }>

/** As the client asks: one turn, and what became of it. */
async function once(time: MadeUpTime, pace: Pace, maker: Maker, asks: Asks, signal?: AbortSignal): Promise<Came> {
  const turn = await pace.turn(asks, signal)
  if (turn.kind !== 'goes') return turn
  if (!turn.mine.sends()) return 'refused'
  const no = await maker.ask()
  if (no) {
    turn.mine.refused(no.askedMs, NO)
    return 'refused'
  }
  turn.mine.taken()
  await time.sleep(ANSWERS_MS)
  return 'answer'
}

/** As the step of an agent asks, which can wait for hours. */
async function until(time: MadeUpTime, pace: Pace, maker: Maker, run: string): Promise<void> {
  const asks: Asks = { run, isWatched: false, patienceMs: 20 * SECOND }
  for (;;) {
    const back = pace.comesBackIn(asks)
    if (back !== null) {
      await time.sleep(back)
      continue
    }
    const came = await once(time, pace, maker, asks)
    if (came === 'answer') return
    if (typeof came !== 'string' && came.kind !== 'left') await time.sleep(came.kind === 'shut' ? Math.max(10 * SECOND, came.ms) : came.ms)
  }
}

/** How long somebody in front of a screen waits. Null: they have heard that there is no answer. */
async function person(time: MadeUpTime, pace: Pace, maker: Maker): Promise<number | null> {
  const from = time.passed
  for (let times = 0; times < 6; times++) if ((await once(time, pace, maker, { run: 'chat', isWatched: true, patienceMs: 20 * SECOND })) === 'answer') return time.passed - from
  return null
}

const nameOf = (index: number): string => `run-${String(index).padStart(6, '0')}`

/** Runs of a workflow that all begin now, and somebody who asks a question at some moments. */
async function bulk(account: Account, { runs, calls = 3, paces = 1, seed = 1, asksAt = [] }: { runs: number; calls?: number; paces?: number; seed?: number; asksAt?: number[] }) {
  const time = new MadeUpTime()
  const maker = new Maker(time, account)
  const all = Array.from({ length: paces }, (_, index) => new Pace(time, randomOf(seed + index)))
  const ends = new Map<string, number>()
  const waited: Array<number | null> = []
  const work = Array.from({ length: runs }, (_, index) => workFor('bulk', async () => {
    for (let call = 0; call < calls; call++) await until(time, all[index % paces]!, maker, nameOf(index))
    ends.set(nameOf(index), time.passed)
  }))
  const people = asksAt.map((at) => workFor('chat', async () => (await time.sleep(at), waited.push(await person(time, all[0]!, maker)))))
  await time.through(Promise.all([...work, ...people]))
  return { time, maker, paces: all, ends, waited, lastMs: Math.max(...ends.values()) }
}

const gone = async (pace: Pace, asks: Partial<Asks> = {}, signal?: AbortSignal): Promise<MyTurn> => {
  const turn = await pace.turn({ run: null, isWatched: false, patienceMs: 20 * SECOND, ...asks }, signal)
  if (turn.kind !== 'goes') throw new Error(JSON.stringify(turn))
  return turn.mine
}
const refusedBy = async (pace: Pace, askedMs: number | null): Promise<void> => {
  const mine = await gone(pace)
  mine.sends()
  mine.refused(askedMs, NO)
}

describe('many runs at once', () => {
  test('300 invoices with three questions each take the time that the account needs, and somebody who asks meanwhile waits some seconds', async () => {
    const { maker, waited, lastMs } = await bulk({ perMinute: 60 }, { runs: 300, asksAt: [5, 7, 9, 11, 13].map((minute) => minute * MINUTE) })
    // 905 questions, 60 of them at once: 14 minutes at the least
    expect(lastMs).toBeLessThan(15.5 * MINUTE)
    // 240 of the first 300 are on their way at the same moment
    expect(maker.refused).toBeLessThan(240 + 40)
    expect(waited).toHaveLength(5)
    expect(Math.max(...waited.map((one) => one ?? HOUR))).toBeLessThan(6 * SECOND)
  })

  test('a maker that counts the questions that it refuses still gives most of what the account has', async () => {
    const { maker, waited, lastMs } = await bulk({ perMinute: 60, countsRefused: true }, { runs: 300, asksAt: [5, 9, 13].map((minute) => minute * MINUTE) })
    expect(lastMs).toBeLessThan(18 * MINUTE)
    expect(maker.refused).toBeLessThan(240 + 60)
    expect(Math.max(...waited.map((one) => one ?? HOUR))).toBeLessThan(15 * SECOND)
  })

  test.each([
    ['three in a minute', { perMinute: 3, atOnce: 1 }, 20, 20 / 3],
    ['one in a second, never more at once', { perMinute: 60, atOnce: 1 }, 200, 200 / 60],
    ['500 in a minute', { perMinute: 500 }, 3_000, 5],
    ['no word about how long to wait', { perMinute: 60, names: false }, 300, 4],
    ['a count of all questions, and no word about how long to wait', { perMinute: 60, countsRefused: true, names: false }, 300, 5],
  ] as Array<[string, Account, number, number]>)('an account with %s', async (_name, account, runs, atLeast) => {
    const { maker, lastMs } = await bulk(account, { runs, calls: 1 })
    expect(maker.taken).toBe(runs)
    expect(lastMs).toBeLessThan((atLeast * 1.6 + 1.5) * MINUTE)
  })

  test('an account that counts tokens, with questions of all sizes', async () => {
    const random = randomOf(7)
    const { maker, lastMs } = await bulk({ perMinute: 100_000, size: () => 200 + Math.floor(random() ** 4 * 20_000) }, { runs: 300 })
    expect(maker.taken).toBe(900)
    // about 4,200 tokens each: 37 minutes
    expect(lastMs).toBeLessThan(60 * MINUTE)
    expect(maker.refused).toBeLessThan(276 + 60)
  })

  test('three copies of the program share an account without a word between them', async () => {
    const { maker, lastMs, waited } = await bulk({ perMinute: 60 }, { runs: 300, paces: 3, asksAt: [5 * MINUTE, 9 * MINUTE] })
    expect(lastMs).toBeLessThan(18 * MINUTE)
    expect(maker.refused).toBeLessThan(240 + 60)
    expect(Math.max(...waited.map((one) => one ?? HOUR))).toBeLessThan(20 * SECOND)
  })

  test('a very small account that counts each question that it refuses is not asked again and again', async () => {
    const { maker, lastMs } = await bulk({ perMinute: 3, atOnce: 1, countsRefused: true }, { runs: 20, calls: 1 })
    expect(lastMs).toBeLessThan(30 * MINUTE)
    expect(maker.refused).toBeLessThan(19 + 40)
  })

  test('the run that began first ends first, but for some', async () => {
    const { ends } = await bulk({ perMinute: 60 }, { runs: 200 })
    const names = [...ends].toSorted((one, other) => one[1] - other[1]).map(([name]) => name)
    // on average, a run ends about where it began
    const off = names.map((name, index) => Math.abs(Number(name.slice(4)) - index))
    expect(off.reduce((sum, one) => sum + one, 0) / off.length).toBeLessThan(20)
  })

  test('an account gets a higher limit, and is used after some minutes. It gets a lower one, and nothing fails', async () => {
    const time = new MadeUpTime()
    const [maker, pace] = [new Maker(time, { perMinute: 60 }), new Pace(time, randomOf(3))]
    const work = Array.from({ length: 2_700 }, (_, index) => workFor('bulk', () => until(time, pace, maker, nameOf(index))))
    const changes = (async () => {
      await time.sleep(5 * MINUTE)
      maker.account = { perMinute: 200 }
      await time.sleep(10 * MINUTE)
      maker.account = { perMinute: 30 }
      await time.sleep(10 * MINUTE)
      maker.account = { perMinute: 2_000 }
    })()
    await time.through(Promise.all([...work, changes]))
    expect(maker.taken).toBe(2_700)
    expect(maker.inMinute(13)).toBeGreaterThan(120)
    expect(maker.inMinute(18)).toBeLessThan(40)
    // 2,640 of them were on their way at the same moment
    expect(maker.refused).toBeLessThan(2_640 + 80)
  })
})

describe('whose turn it is', () => {
  /** A line in which one turn comes each second, and the first one just now. */
  async function lineOf(time: MadeUpTime): Promise<Pace> {
    const pace = new Pace(time, () => 0.5)
    for (let count = 0; count < 60; count++) {
      const mine = await gone(pace)
      mine.sends()
      mine.taken()
    }
    await refusedBy(pace, SECOND)
    return pace
  }

  test('people first, and of five turns one is for the others. Then each workflow in turn, and in each the oldest run', async () => {
    const time = new MadeUpTime()
    const pace = await lineOf(time)
    const order: string[] = []
    const asks = (whom: string, run: string, isWatched = false) => workFor(whom, async () => {
      const turn = await pace.turn({ run, isWatched, patienceMs: HOUR })
      order.push(run)
      if (turn.kind === 'goes') (turn.mine.sends(), turn.mine.taken())
    })
    const all = [asks('invoices', 'i3'), asks('invoices', 'i1'), asks('invoices', 'i2'), asks('leave', 'l1'), ...['p1', 'p2', 'p3', 'p4', 'p5', 'p6'].map((run) => asks('chat', run, true))]
    await time.through(Promise.all(all))
    expect(order).toEqual(['p1', 'p2', 'p3', 'p4', 'i1', 'p5', 'p6', 'l1', 'i2', 'i3'])
  })

  test('whoever does not need it any more goes, and the next one has the turn', async () => {
    const time = new MadeUpTime()
    const pace = await lineOf(time)
    const stop = new AbortController()
    const [first, second] = [pace.turn({ run: 'a', isWatched: false, patienceMs: HOUR }, stop.signal), pace.turn({ run: 'b', isWatched: false, patienceMs: HOUR })]
    stop.abort()
    expect(await first).toEqual({ kind: 'left' })
    expect((await time.through(second)).kind).toBe('goes')
    expect(time.passed).toBeLessThanOrEqual(SECOND)
    expect(await pace.turn({ run: 'c', isWatched: true, patienceMs: HOUR }, AbortSignal.abort())).toEqual({ kind: 'left' })
    expect(pace.state()).toBeNull()
  })

  test('with less patience than the line is long, it hears when to come back, and counts as waiting until then', async () => {
    const time = new MadeUpTime()
    const pace = await lineOf(time)
    const waiting = Array.from({ length: 1_000 }, (_, index) => workFor('bulk', () => pace.turn({ run: nameOf(index), isWatched: false, patienceMs: HOUR })))
    await time.through(time.sleep(1_500))
    const late = workFor('bulk', () => pace.comesBackIn({ run: nameOf(1_500), isWatched: false, patienceMs: 20 * SECOND }))!
    expect(late).toBeGreaterThan(5 * SECOND)
    expect(late).toBeLessThanOrEqual(20 * SECOND)
    // one has had its turn, and this one is counted though it does not stand here
    expect(pace.state()).toMatchObject({ waiting: 1_000 })
    // somebody in front of a screen stands before all of them
    expect(workFor('chat', () => pace.comesBackIn({ run: 'chat', isWatched: true, patienceMs: 20 * SECOND }))).toBeNull()
    await time.through(Promise.all(waiting))
    // who did not come back is forgotten
    await time.through(time.sleep(10 * MINUTE))
    expect(pace.state()).toBeNull()
  })
})

describe('what a maker says', () => {
  test('until the first no, nobody waits, and an hour after the last one nobody does again', async () => {
    const time = new MadeUpTime()
    const pace = new Pace(time, () => 0.5)
    for (let count = 0; count < 500; count++) (await gone(pace)).sends()
    expect([pace.hasLine, time.passed]).toEqual([false, 0])
    await refusedBy(pace, null)
    expect(pace.hasLine).toBe(true)
    await time.through(time.sleep(HOUR - MINUTE))
    await gone(pace)
    expect(pace.hasLine).toBe(true)
    await time.through(time.sleep(2 * MINUTE))
    await gone(pace)
    expect(pace.hasLine).toBe(false)
  })

  test('a question that has its turn and did not leave yet hears of a no that came meanwhile', async () => {
    const pace = new Pace(new MadeUpTime(), () => 0.5)
    const [one, other] = [await gone(pace), await gone(pace)]
    one.sends()
    one.refused(5 * SECOND, NO)
    expect(other.sends()).toBe(false)
  })

  test('nothing is taken: one asks after a pause that grows, the others hear it at once with the words of the maker', async () => {
    const time = new MadeUpTime()
    const pace = new Pace(time, () => 0.5)
    const pauses: number[] = []
    for (let count = 0; count < 8; count++) {
      const from = time.passed
      const mine = await time.through(gone(pace, { patienceMs: HOUR }))
      pauses.push(time.passed - from)
      mine.sends()
      mine.refused(null, NO)
    }
    expect(pauses).toEqual([0, 1_000, 4_000, 10_000, 20_000, 30_000, 60_000, 60_000])
    expect(pace.takesSome).toBe(false)
    expect(await pace.turn({ run: 'a', isWatched: false, patienceMs: 20 * SECOND })).toEqual({ kind: 'shut', ms: 60_000, said: NO })
    // nobody knows when it comes back, so the step waits as for every model that is away
    expect(pace.comesBackIn({ run: 'a', isWatched: false, patienceMs: 20 * SECOND })).toBeNull()
  })

  test('after a pause only one asks, and the others wait for what it hears', async () => {
    const time = new MadeUpTime()
    const [maker, pace] = [new Maker(time, { perMinute: 0.0001, atOnce: 1, names: false }), new Pace(time, () => 0.5)]
    const came = Array.from({ length: 50 }, (_, index) => once(time, pace, maker, { run: nameOf(index), isWatched: false, patienceMs: 20 * SECOND }))
    await time.through(Promise.all(came))
    // one was taken, 49 were on their way at the same moment
    expect([maker.taken, maker.refused]).toEqual([1, 49])
    const again = Array.from({ length: 50 }, (_, index) => once(time, pace, maker, { run: nameOf(index), isWatched: false, patienceMs: 20 * SECOND }))
    await time.through(Promise.all(again))
    expect(maker.refused).toBeLessThanOrEqual(53)
  })

  test('an account whose money is used up asks for a day: after an hour, somebody tries it', async () => {
    const time = new MadeUpTime()
    const pace = new Pace(time, () => 0.5)
    await refusedBy(pace, 24 * HOUR)
    expect(await pace.turn({ run: 'a', isWatched: false, patienceMs: 20 * SECOND })).toMatchObject({ kind: 'shut', ms: HOUR })
  })

  test('somebody sets the clock of the machine back by a day, and the line goes on', async () => {
    const time = new MadeUpTime()
    const pace = new Pace(time, () => 0.5)
    await refusedBy(pace, 2 * SECOND)
    const first = pace.turn({ run: 'a', isWatched: false, patienceMs: 20 * SECOND })
    time.setBack(24 * HOUR)
    const from = performance.now()
    // a pause is over when its time has passed on the machine (`pause`)
    expect((await first).kind).toBe('goes')
    expect(performance.now() - from).toBeLessThan(4 * SECOND)
  }, 10_000)
})
