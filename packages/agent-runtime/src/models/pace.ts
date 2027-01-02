/**
 * So many questions in a minute as the account at the maker of a model takes (#2215). Every account has such a limit, in questions or in tokens, for each model. A maker says no with 429, and many count
 * that question too. When everybody asks on after that, each by themselves, the account gives nothing for minutes, whoever came last has the answer first, and a person who waits for one sentence stands behind
 * the thousand invoices of the night.
 *
 * So after the first 429 all questions of this program to this model stand in one line, and go at the speed that the maker takes. Nobody has to write that speed down: it is measured. It rises slowly while
 * nothing is refused, and falls with each 429. Somebody in front of a screen goes first, then each workflow has its turns, and of one workflow the run that began first. Until the first 429, and an hour
 * after the last one, there is no line.
 *
 * Several programs of a Runtime each measure what the account leaves for them.
 */
import { ByTurns, forWhom, pause } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'

/** The pauses after one, two and more questions that were refused, with none taken in between, when the maker names none. */
const PAUSES_MS = [1_000, 4_000, 10_000, 20_000, 30_000, 60_000]
/** A maker that has taken nothing for so long has more than a limit for a minute: its account is used up for the day, or nobody has paid. */
const TAKES_WITHIN_MS = 2 * 60_000
/** Whether a question is taken, a maker says long before the model writes. After so long without a no, the others go on. */
const LOOK_MS = 3_000
/** A maker that asks for more is asked after this all the same. */
const LONGEST_MS = 60 * 60_000
const FORGOTTEN_MS = 60 * 60_000

const MINUTE_S = 60
/** In a second. The smallest accounts take three questions in a minute, and less than one in a minute is none. */
const LEAST = 1 / MINUTE_S
const LEAST_AT_FIRST = 0.1
const FASTEST = 1_000
/** Nobody has asked for so many seconds: then so many of their questions may go at once. */
const SAVED_S = 5
/** While the speed is looked for, it doubles in so many seconds, and with no less than some questions. After the first no there, it looks once more, slowly. */
const DOUBLES_S = { fast: 3, slow: 30 }
const DOUBLES_WITH = 2
/** How much the speed rises in a second, by how long nothing was refused. An account that takes more than before is found out in some minutes. */
const RISES = [{ afterMs: 300_000, by: 0.02 }, { afterMs: 120_000, by: 0.005 }, { afterMs: 0, by: 0.0005 }]
/** What is left of the speed after a question was refused, and when the one before it was refused just now. */
const SLOWER_FIRST = { fast: 0.5, slow: 0.8 }
const SLOWER = 0.9
const SLOWER_AGAIN = 0.7
const JUST_NOW_MS = 15_000
/** Of five turns, one is for the work that nobody looks at. */
const PEOPLE_IN_A_ROW = 4

/** Whoever does not wait here comes back after this. No more than ten come back in a second, however many wait, and each of them within the hour: the account may take more by then. */
const BACK = { leastMs: 1_000, mostMs: 10 * 60_000, longestMs: 60 * 60_000, apartMs: 100, whileLookingMs: 20_000, earlierMs: 15_000 }
/** Who is not back so long after their time does not come any more. */
const GONE_AFTER_MS = 2 * 60_000
const FORGETS_EVERY_MS = 10_000

export interface Asks {
  /** The run that asks. Their names have the order in which they began. */
  run: string | null
  /** Somebody sits in front of a screen and waits for the answer. */
  isWatched: boolean
  /** Who would wait longer for a turn does not wait here. */
  patienceMs: number
}

/** What the maker said with its last no. */
export interface LastNo {
  message: string
  forOperators: string
}

export type Turn =
  | { kind: 'goes'; mine: MyTurn }
  /** The maker takes the questions of others meanwhile, and the turn of this one comes in about `ms`. */
  | { kind: 'waits'; ms: number }
  /** The maker takes nothing now, and nobody knows until when. Somebody asks again in `ms`. */
  | { kind: 'shut'; ms: number; said: LastNo }
  /** Whoever asked does not need it any more. */
  | { kind: 'left' }

/** A turn to ask once. Whoever has one says what became of it. */
export interface MyTurn {
  /** The question leaves now. False: another one was refused meanwhile, and this one has to ask for a turn again. */
  sends(): boolean
  taken(): void
  /** `askedMs`: how long the maker asks to wait. */
  refused(askedMs: number | null, said: LastNo): void
  /** It was not sent, or its maker said neither. */
  ends(): void
}

interface Waiting extends Asks {
  at: number
  isGone: boolean
  tell(turn: Turn): void
}

/** How many questions went out in each second of the last minute, without those that were refused. */
class LastMinute {
  private readonly seconds = new Map<number, number>()

  add(at: number, count: 1 | -1): void {
    const second = Math.floor(at / 1000)
    const known = this.seconds.get(second)
    if (known === undefined && count < 0) return
    this.seconds.set(second, (known ?? 0) + count)
  }

  count(now: number): number {
    const from = Math.floor(now / 1000) - MINUTE_S
    let all = 0
    for (const [second, count] of this.seconds) {
      if (second <= from) this.seconds.delete(second)
      else all += count
    }
    return all
  }
}

/** Who does not stand here, and comes back for their turn: by workflow, the runs in the order in which they began. Many thousands can wait, and each one that asks looks at all of them. */
class ComingBack {
  size = 0
  private readonly lines = new Map<string, { runs: string[]; at: Map<string, number[]> }>()
  private lookedAt = 0

  add(whom: string, run: string, at: number): void {
    const line = this.lines.get(whom) ?? { runs: [], at: new Map<string, number[]>() }
    this.lines.set(whom, line)
    line.runs.splice(this.upTo(whom, run), 0, run)
    // one run can ask several questions at once
    line.at.set(run, [...(line.at.get(run) ?? []), at].sort((one, other) => one - other))
    this.size++
  }

  /** One question of this run is here again, if it was away. */
  take(whom: string, run: string): void {
    const line = this.lines.get(whom)
    const at = line?.at.get(run)
    if (!line || !at) return
    at.shift()
    if (at.length === 0) line.at.delete(run)
    line.runs.splice(this.upTo(whom, run) - 1, 1)
    if (line.runs.length === 0) this.lines.delete(whom)
    this.size--
  }

  /** So many of a workflow began before this run, or are its own. */
  upTo(whom: string, run: string): number {
    const runs = this.lines.get(whom)?.runs ?? []
    let [from, to] = [0, runs.length]
    while (from < to) {
      const middle = (from + to) >> 1
      if (runs[middle]! <= run) from = middle + 1
      else to = middle
    }
    return from
  }

  *each(): Iterable<[whom: string, count: number]> {
    for (const [whom, { runs }] of this.lines) yield [whom, runs.length]
  }

  /** Who did not come back does not need their turn any more: their run was ended, or another program has it. */
  forget(now: number): void {
    if (this.size === 0 || Math.abs(now - this.lookedAt) < FORGETS_EVERY_MS) return
    this.lookedAt = now
    const gone = [...this.lines].flatMap(([whom, { at }]) => [...at].flatMap(([run, all]) => all.filter((one) => now - one > GONE_AFTER_MS).map(() => [whom, run] as const)))
    for (const [whom, run] of gone) this.take(whom, run)
  }
}

/** What others may know of it. */
export interface PaceNow {
  /** About so many questions in a minute. */
  perMinute: number
  /** So many wait here for their turn, and so many come back for it. */
  waiting: number
  /** Since when somebody has waited without a break. */
  since: Date
}

export class Pace {
  private readonly sent = new LastMinute()
  /** How many were not refused since the last time that the speed fell. */
  private sentSince = { count: 0, from: 0 }
  /** In a second. Null: no question was refused, so there is no line. */
  private speed: number | null = null
  /** The speed has to be measured, as soon as all answers to the questions of before are there. */
  private isMeasured = true
  private looks: 'fast' | 'slow' | null = null
  /** The speed is no higher than this while it is looked for. */
  private looksUpTo = 0
  /** Until when the speed has risen. */
  private risenUntil = 0
  /** Turns that nobody has taken. Never more than those of some seconds. */
  private saved = 0
  private savedAt = 0
  private shutUntil = 0
  private lastRefused = Number.NEGATIVE_INFINITY
  private lastTaken = Number.NEGATIVE_INFINITY
  /** Refused, with none taken in between. */
  private inARow = 0
  /** The one question that finds out whether the maker takes some again. */
  private look: { at: number } | null = null
  private readonly people: Waiting[] = []
  private readonly work = new ByTurns<Waiting>()
  private peopleInARow = 0
  private readonly away = new ComingBack()
  private since: number | null = null
  private isGiving = false
  private notBefore = 0
  private resting = new AbortController()

  private said: LastNo = { message: '', forOperators: '' }

  constructor(private readonly clock: Clock, private readonly random: () => number = Math.random) {}

  /** Whether the maker has taken a question of anybody just now, or has at least not refused it. */
  get takesSome(): boolean {
    const now = this.now()
    return now - this.lastTaken <= TAKES_WITHIN_MS || this.sent.count(now) > 0
  }

  /** Somebody may have to wait for a turn. */
  get hasLine(): boolean {
    return this.speed !== null
  }

  /** As `turn` for whoever does not wait here: when to come back, or null when a turn is there soon. */
  comesBackIn(asks: Asks): number | null {
    if (this.speed === null) return null
    const [now, whom] = [this.now(), forWhom()]
    if (asks.run !== null) this.away.take(whom, asks.run)
    const ms = this.waitOf(asks, whom, now)
    const turn = ms > asks.patienceMs ? this.later(asks, whom, ms, now) : null
    return turn?.kind === 'waits' ? turn.ms : null
  }

  /** Null: nobody has to wait. */
  state(): PaceNow | null {
    const now = this.now()
    this.forgetThoseGone(now)
    const waiting = this.here() + this.away.size
    return this.speed === null || waiting === 0 || this.since === null ? null : { perMinute: Math.round(this.speedAt(now) * MINUTE_S), waiting, since: new Date(this.since) }
  }

  /** A turn, as soon as it is there. Whoever would wait longer than they want to hears at once when to come back. `signal`: they do not need it any more. */
  async turn(asks: Asks, signal?: AbortSignal): Promise<Turn> {
    if (signal?.aborted) return { kind: 'left' }
    const now = this.now()
    if (this.speed !== null && this.here() === 0 && this.away.size === 0 && now - this.lastRefused > FORGOTTEN_MS) this.forget()
    if (this.speed === null) return { kind: 'goes', mine: this.mine(now) }
    const whom = forWhom()
    if (asks.run !== null) this.away.take(whom, asks.run)
    const ms = this.waitOf(asks, whom, now)
    if (ms > asks.patienceMs) return this.later(asks, whom, ms, now)
    this.since ??= now
    const { promise, resolve } = Promise.withResolvers<Turn>()
    const waiting: Waiting = { ...asks, at: now, isGone: false, tell: resolve }
    const leave = (): void => {
      waiting.isGone = true
      resolve({ kind: 'left' })
      this.wake()
    }
    if (asks.isWatched) this.people.push(waiting)
    else this.work.push(whom, waiting, (other) => isOlder(asks.run, other.run))
    signal?.addEventListener('abort', leave, { once: true })
    void this.give()
    const turn = await promise
    signal?.removeEventListener('abort', leave)
    return turn
  }

  /** Gives the turns, one after the other, as long as somebody waits. */
  private async give(): Promise<void> {
    if (this.isGiving) return
    this.isGiving = true
    try {
      for (let next = this.first(); next; next = this.first()) {
        const now = this.now()
        const ms = this.untilNext(now)
        if (next.isGone) continue
        if (ms > 0) {
          await this.rest(ms)
          continue
        }
        this.takeOut(next)
        this.saved--
        this.looksUpTo *= 2 ** (1 / DOUBLES_WITH)
        next.tell({ kind: 'goes', mine: this.mine(now) })
      }
    } finally {
      this.isGiving = false
      if (this.away.size === 0) this.since = null
    }
  }

  private async rest(ms: number): Promise<void> {
    this.resting = new AbortController()
    // the speed rises meanwhile, and whoever looks for it does not sleep through that
    const rested = this.looks ? Math.min(ms, 1_000) : ms
    const until = this.now() + rested
    const isWhole = await pause(this.clock, rested, this.resting.signal).then(() => true, (error: unknown) => {
      if (!this.resting.signal.aborted) throw error
      return false
    })
    // somebody can set the clock back meanwhile, and then nobody waits for that time twice
    if (isWhole) this.notBefore = Math.max(this.notBefore, until)
  }

  private wake(): void {
    this.resting.abort()
  }

  private first(): Waiting | undefined {
    while (this.people[0]?.isGone) this.people.shift()
    while (this.work.next?.isGone) this.work.shift()
    const [person, work] = [this.people[0], this.work.next]
    return person && (this.peopleInARow < PEOPLE_IN_A_ROW || !work) ? person : work
  }

  private takeOut(one: Waiting): void {
    if (one.isWatched) {
      this.people.shift()
      this.peopleInARow++
    } else {
      this.work.shift()
      this.peopleInARow = 0
    }
  }

  /** How long the next turn is away. */
  private untilNext(now: number): number {
    if (now < this.shutUntil) return this.shutUntil - now
    if (!this.isMeasured) {
      this.isMeasured = true
      this.looks = 'fast'
      this.speed = Math.max(LEAST_AT_FIRST, this.sent.count(now) / MINUTE_S)
      this.looksUpTo = this.speed * 2
      this.risenUntil = now
      this.sendAway(now)
    }
    if (this.look) {
      const left = this.look.at + LOOK_MS - now
      if (left > 0) return left
      this.look = null
      this.inARow = 0
    }
    const speed = this.speedAt(now)
    this.saved = Math.min(Math.max(1, speed * SAVED_S), this.saved + (Math.max(0, now - this.savedAt) / 1000) * speed)
    this.savedAt = now
    // a sum of small parts may miss the whole by a hair, and a clock knows no half milliseconds
    return this.saved >= 0.999 ? 0 : Math.ceil(((1 - this.saved) / speed) * 1000)
  }

  /** The speed rises while somebody waits. When nobody does, nothing says that the maker would take more. */
  private speedAt(now: number): number {
    const seconds = Math.max(0, now - this.risenUntil) / 1000
    this.risenUntil = now
    if (this.here() === 0) return this.speed!
    const rise = this.looks ? Math.LN2 / DOUBLES_S[this.looks] : RISES.find(({ afterMs }) => now - this.lastRefused >= afterMs)!.by
    const most = this.looks ? Math.max(this.speed!, this.looksUpTo) : FASTEST
    this.speed = Math.min(most, this.speed! * Math.exp(rise * seconds))
    return this.speed
  }

  private mine(now: number): MyTurn {
    let sentAt: number | null = null
    let isOver = false
    let isRefused = false
    const refusedBefore = this.lastRefused
    let looks: Pace['look'] = null
    if (this.speed !== null && this.inARow > 0 && this.look === null) looks = this.look = { at: now }
    const ends = (): boolean => {
      if (isOver) return false
      isOver = true
      if (looks !== null && this.look === looks) {
        this.look = null
        this.wake()
      }
      return true
    }
    return {
      sends: () => {
        if (this.lastRefused > refusedBefore && looks === null) {
          ends()
          return false
        }
        sentAt = this.now()
        this.sent.add(sentAt, 1)
        this.sentSince.count++
        return true
      },
      taken: () => {
        if (!ends() || sentAt === null) return
        this.lastTaken = Math.max(this.lastTaken, sentAt)
        if (sentAt >= this.lastRefused) this.inARow = 0
      },
      refused: (askedMs, said) => {
        ends()
        if (sentAt === null || isRefused) return
        isRefused = true
        this.said = said
        this.sent.add(sentAt, -1)
        if (sentAt >= this.sentSince.from) this.sentSince.count--
        this.isRefused(sentAt, askedMs)
      },
      ends: () => void ends(),
    }
  }

  private isRefused(sentAt: number, askedMs: number | null): void {
    const now = this.now()
    // what went out before the last no says nothing new of the speed
    const isNews = sentAt >= this.lastRefused
    const own = PAUSES_MS[Math.min(this.inARow, PAUSES_MS.length - 1)]! * (0.75 + this.random() * 0.5)
    // a maker that counts this question too has nothing yet when it says that it has, so the second time it is not taken at its word
    const ms = this.inARow === 0 ? (askedMs ?? own) : Math.max(askedMs ?? 0, own)
    if (isNews) {
      const isFirst = this.inARow++ === 0
      if (this.speed === null) {
        this.speed = LEAST_AT_FIRST
        this.isMeasured = false
        this.sentSince = { count: 0, from: now }
      } else if (this.isMeasured && isFirst) {
        const wasJustNow = now - this.lastRefused < JUST_NOW_MS
        const slower = this.speedAt(now) * (this.looks ? SLOWER_FIRST[this.looks] : wasJustNow ? SLOWER_AGAIN : SLOWER)
        this.speed = Math.max(LEAST, Math.min(slower, this.mostBySeen(now)))
        this.sentSince = { count: 0, from: now }
        this.looks = this.looks === 'fast' ? 'slow' : null
        this.looksUpTo = this.speed * 2
      }
      this.lastRefused = now
    }
    this.risenUntil = now
    this.shutUntil = Math.max(this.shutUntil, now + Math.min(ms, LONGEST_MS))
    // as soon as it is open again, one of them goes
    this.saved = 1
    this.savedAt = this.shutUntil
    this.sendAway(now)
    this.wake()
  }

  /** An account that takes three in a minute refuses each second question, and is no faster for that. Where somebody has waited all the time, the speed is not far above what it took. */
  private mostBySeen(now: number): number {
    const from = Math.max(this.sentSince.from, this.since ?? now)
    if (now - from >= MINUTE_S * 1000) return (2 * 1000 * this.sentSince.count) / (now - from)
    return this.since !== null && now - this.since >= MINUTE_S * 1000 ? (2 * this.sent.count(now)) / MINUTE_S : FASTEST
  }

  /** Those who would have to wait much longer than they wanted to come back later. */
  private sendAway(now: number): void {
    const open = Math.max(0, this.shutUntil - now)
    const speed = this.isMeasured ? this.speedAt(now) : Number.POSITIVE_INFINITY
    const lines: Array<[whom: string, things: readonly Waiting[]]> = [['', this.people], ...this.work.each()]
    const others: Array<[whom: string, one: Waiting, ms: number]> = []
    for (const [index, [whom, things]] of lines.entries()) {
      for (const [at, one] of things.entries()) {
        if (one.isGone) continue
        const before = index === 0 ? at : lines.reduce((sum, [, { length }], other) => sum + (other === 0 ? length : other === index ? 0 : Math.min(at + 1, length)), at)
        const ms = open + this.lasts(before, speed)
        if (open > one.patienceMs || now - one.at + ms > 2 * one.patienceMs) others.push([whom, one, ms])
      }
    }
    for (const [whom, one, ms] of others) {
      one.isGone = true
      one.tell(this.later(one, whom, ms, now))
    }
  }

  private here(): number {
    return this.people.length + this.work.length
  }

  /** About how long somebody who asks now waits for their turn. */
  private waitOf({ run, isWatched }: Asks, whom: string, now: number): number {
    const open = Math.max(0, this.shutUntil - now)
    if (!this.isMeasured) return open
    const speed = this.speedAt(now)
    const people = this.people.filter(({ isGone }) => !isGone).length
    let before = people
    if (!isWatched) {
      this.forgetThoseGone(now)
      const lines = new Map<string, number>()
      let older = run === null ? 0 : this.away.upTo(whom, run)
      for (const [whose, count] of this.away.each()) if (whose !== whom) lines.set(whose, count)
      for (const [whose, things] of this.work.each()) {
        const here = things.filter((one) => !one.isGone && (whose !== whom || !isOlder(run, one.run))).length
        if (whose === whom) older += here
        else lines.set(whose, (lines.get(whose) ?? 0) + here)
      }
      before += older
      // each of the others has its turns meanwhile
      for (const theirs of lines.values()) before += Math.min(older + 1, theirs)
    }
    const saved = open > 0 ? 1 : Math.min(Math.max(1, speed * SAVED_S), this.saved + (Math.max(0, now - this.savedAt) / 1000) * speed)
    return open + this.lasts(Math.max(0, before + 1 - saved), speed)
  }

  /** So many turns take about so long. While the speed is looked for, it rises meanwhile. */
  private lasts(turns: number, speed: number): number {
    const rise = this.looks === 'fast' && this.isMeasured ? Math.LN2 / DOUBLES_S.fast : 0
    return (rise === 0 ? turns / speed : Math.log1p((turns * rise) / speed) / rise) * 1000
  }

  private later(asks: Asks, whom: string, ms: number, now: number): Turn {
    if (!this.takesSome) return { kind: 'shut', ms, said: this.said }
    this.since ??= now
    // whoever comes back a little early stands in the line at the right moment. Of a long time nobody knows much, so they ask again at its half
    const half = ms <= 2 * BACK.earlierMs + 10_000 ? ms - BACK.earlierMs : ms / 2
    const apartMs = BACK.apartMs * this.away.size
    const most = this.looks === 'fast' || !this.isMeasured ? Math.max(BACK.whileLookingMs, apartMs) : Math.max(BACK.mostMs, apartMs)
    const back = Math.round(Math.min(Math.max(BACK.leastMs, half), most, BACK.longestMs))
    if (asks.run !== null && !asks.isWatched) this.away.add(whom, asks.run, now + back)
    return { kind: 'waits', ms: back }
  }

  private forgetThoseGone(now: number): void {
    this.away.forget(now)
    if (this.here() === 0 && this.away.size === 0) this.since = null
  }

  private forget(): void {
    this.speed = null
    this.looks = null
    this.inARow = 0
    this.look = null
  }

  private now(): number {
    return Math.max(this.clock.now().getTime(), this.notBefore)
  }
}

/** Whether the first one began before the second. Who belongs to no run goes before all of them: these are single questions. */
const isOlder = (one: string | null, other: string | null): boolean => (one === null ? other !== null : other !== null && one < other)
