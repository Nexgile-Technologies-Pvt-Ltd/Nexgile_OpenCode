/** The line in front of a maker that takes only so many questions in a minute (#2215). The time here is made up, and goes on when everybody waits. */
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
      if (this.at > 1000 && this.at < 20*MINUTE) console.log((this.at/1000).toFixed(1), 'taken, left', this.left.toFixed(1))
      return null
    }
    this.refused++
    if (this.at > 1000 && this.at < 20*MINUTE) console.log((this.at/1000).toFixed(1), 'refused, left', this.left.toFixed(1))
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



for (const n of [1_000, 10_000, 50_000]) {
  const time = new MadeUpTime()
  const pace = new Pace(time, () => 0.5)
  for (let i = 0; i < 60; i++) { const t = await pace.turn({ run: null, isWatched: false, patienceMs: 1 }); if (t.kind === 'goes') { t.mine.sends(); i < 59 ? t.mine.taken() : t.mine.refused(1000, NO) } }
  await time.through(time.sleep(1100))
  const first = await pace.turn({ run: 'a', isWatched: false, patienceMs: 1000 }); if (first.kind === 'goes') { first.mine.sends(); first.mine.taken() }
  const t0 = performance.now()
  for (let i = 0; i < n; i++) workFor('bulk', () => pace.comesBackIn({ run: nameOf(i), isWatched: false, patienceMs: 1 }))
  const t1 = performance.now()
  for (let i = 0; i < 100; i++) workFor('bulk', () => pace.comesBackIn({ run: nameOf(i * 7), isWatched: false, patienceMs: 1 }))
  console.log(n, 'all', (t1 - t0).toFixed(0), 'ms; one more', ((performance.now() - t1) / 100).toFixed(2), 'ms', JSON.stringify(pace.state()))
}
