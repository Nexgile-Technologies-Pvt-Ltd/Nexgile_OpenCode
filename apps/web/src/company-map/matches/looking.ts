/**
 * What somebody has before them while they look at doubtful pairs (ONE-4, docs/agents/matching.md). The next pairs are fetched ahead, so that one stands there at the press. Answers go to the
 * service one after the other, in the background. One that did not arrive is kept and sent again, and the next pairs are asked for only after it, so that the service never offers a pair that
 * is decided already. Nothing of a record stays here longer than the page is open, and a pair that has waited for some minutes is read again.
 */
import { steadyNow } from '@nexgile/ui/steady-clock'
import { MAP_MATCH_LIMITS, type MapMatchAnswered, type MapMatchLook, type MapMatchLooked, type MapMatchWhy } from '@nexgile/platform-client'
import { detailsOf } from '../../shell/errors'

export type Said = 'same' | 'other' | 'later'
export interface PairKeys { from: string[]; to: string[] }
export interface LookCalls {
  look(body: { has: PairKeys[]; later: boolean }): Promise<MapMatchLook>
  /** `waits`: what is decided behind it, and what is on the page: the program takes none of it away when it learns from this answer. */
  answer(body: PairKeys & { answer: Said; instead: string | null; waits: PairKeys[] }): Promise<MapMatchAnswered>
  back(answerId: string): Promise<MapMatchAnswered>
}

/** The next ones are fetched when so few are left. */
const FEW = 5
/** What was read from the sources so long ago is read again before somebody decides. */
export const OLD_MS = 5 * 60_000
/** Nobody has read a pair in a quarter of a second: the second press of a double one decides nothing. */
export const TOO_SOON_MS = 250
/** For so many answers the page says that it has learned. */
const SAID_FOR = 3

export interface Done { pair: MapMatchLooked; said: Said }
/** Somebody else was first, and said something else. `gone`: a match was made meanwhile, and the two that are the same for this person are no pair any more. */
export interface Other extends Done { theirs: 'same' | 'other' | 'gone'; by: string | null; at: string; id: string }

export interface Looking {
  /** Null: it is on its way (`isReading`), or there is none. */
  pair: MapMatchLooked | null
  isReading: boolean
  /** The pair is the `number`th of `total` at which somebody has to look. Null: not known yet. */
  number: number
  total: number | null
  /** So many somebody has put off. */
  later: number
  /** Why no more can be read from the sources now, and what went wrong on the way. */
  why: MapMatchWhy | null
  error: unknown
  /** Why answers could not be stored, and how many wait. */
  failure: unknown
  unsent: number
  others: readonly Other[]
  last: Done | null
  /** From the last answers it was worked out again where "surely" begins. */
  hasLearned: boolean
}

interface Ready { pair: MapMatchLooked; at: number }
type Work = { is: 'answer'; done: Done; instead: string | null } | { is: 'back'; done: Done }

const keysOf = ({ from, to }: PairKeys): PairKeys => ({ from, to })
export const textOf = (pair: PairKeys): string => JSON.stringify([pair.from, pair.to])

export class LookingDesk {
  private queue: Ready[] = []
  /** Decided, put off, or gone. The service is not asked for these again, and an older answer of it brings none back. */
  private readonly passed = new Map<string, Done>()
  private done: Done[] = []
  private work: Work[] = []
  /** What the service calls an answer, to take it back. */
  private readonly ids = new Map<Done, string | null>()
  private readonly listeners = new Set<() => void>()
  private snapshot: Looking = { pair: null, isReading: false, number: 1, total: null, later: 0, why: null, error: null, failure: null, unsent: 0, others: [], last: null, hasLearned: false }
  private isBusy = false
  private isOpen = false
  private withLater = false
  /** The service has no others. */
  private isAll = false
  /** Everything behind the pair on the page is read again. */
  private isOld = false
  /** It is not asked again before somebody does something. */
  private isPaused = false
  /** Pairs that count and that somebody went on from, here. */
  private passedOn = 0
  private open: number | null = null
  private shownAt = -Infinity
  private learnedAt: number | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  /** Put off and taken up again, as far as the service has not counted it. */
  private putOff = 0
  /** Grows when everything begins anew: an answer to a question of before says nothing any more. */
  private era = 0

  /** `onAnswered`: the numbers of the match after an answer. `onRefused`: the service says that there is nothing to decide here any more. */
  constructor(private readonly calls: LookCalls, private readonly on: { answered(now: MapMatchAnswered): void; refused(): void }, private readonly now: () => number = steadyNow) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  readonly getSnapshot = (): Looking => this.snapshot

  private show(change: Partial<Looking> = {}): void {
    const pair = this.queue[0]?.pair ?? null
    if (pair !== this.snapshot.pair) this.shownAt = this.now()
    const isReading = this.isOpen && pair === null && !this.isAll && !this.isPaused
    this.snapshot = {
      ...this.snapshot, pair, isReading, number: this.passedOn + 1, total: this.open === null ? null : this.passedOn + this.open, last: this.done.at(-1) ?? null,
      later: Math.max(0, this.putOff), unsent: this.work.length, hasLearned: this.learnedAt !== null && this.done.length - this.learnedAt < SAID_FOR, ...change,
    }
    for (const listener of [...this.listeners]) listener()
  }

  // ── what a person does ───────────────────────────────────────────────────────

  /** Begins anew. `withLater`: with what somebody put off, and these first. */
  start(withLater = false): void {
    this.era += 1
    this.isOpen = true
    this.withLater = withLater
    this.queue = []
    this.passed.clear()
    this.passedOn = 0
    this.putOff = 0
    this.open = null
    this.learnedAt = null
    this.done = []
    this.again()
  }
  /** What waits is still stored, and nothing is read any more. */
  close(): void {
    this.era += 1
    this.isOpen = false
    this.queue = []
    this.show()
  }
  /** The pairs were found again, or the page comes back after a while: everything behind the pair on the page is read again, and that one too when it is old. */
  refresh(): void {
    if (!this.isOpen) return
    if (this.isStale()) this.queue = []
    this.isOld = true
    this.again()
  }
  /** After something went wrong. */
  again(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    this.isAll = false
    this.isPaused = false
    this.show({ why: null, error: null })
    void this.pump()
  }

  /** What they say about the pair on the page. One whose record is gone is only passed. `ago`: so long ago they pressed. On a slow machine the second press of a double one is heard much later. */
  decide(said: Said, ago = 0): boolean {
    const first = this.queue[0]
    if (!first || this.now() - ago - this.shownAt < TOO_SOON_MS) return false
    const { pair } = first
    this.queue.shift()
    const done: Done = { pair, said: pair.gone === null ? said : 'later' }
    this.passed.set(textOf(pair), done)
    this.passedOn += this.countsIn(pair)
    if (this.open !== null) this.open -= this.countsIn(pair)
    if (pair.gone === null) {
      this.putOff += (said === 'later' ? 1 : 0) - (pair.later ? 1 : 0)
      this.done.push(done)
      this.work.push({ is: 'answer', done, instead: pair.before?.id ?? null })
    }
    if (this.isStale()) { this.queue = []; this.isAll = false }
    this.isPaused = false
    this.show()
    void this.pump()
    return true
  }
  /** The last one stands on the page again, and what was said about it does not hold any more. */
  takeBack(): void {
    const done = this.done.pop()
    if (!done) return
    this.passed.delete(textOf(done.pair))
    this.passedOn -= this.countsIn(done.pair)
    if (this.open !== null) this.open += this.countsIn(done.pair)
    this.putOff -= (done.said === 'later' ? 1 : 0) - (done.pair.later ? 1 : 0)
    this.queue.unshift({ pair: done.pair, at: this.now() })
    const at = this.work.findIndex((one) => one.is === 'answer' && one.done === done)
    // the first one can be on its way, so it is taken back after it has arrived
    if (at > 0 || (at === 0 && !this.isBusy)) this.work.splice(at, 1)
    else if (done.said !== 'later') this.work.push({ is: 'back', done })
    this.show(this.work.length === 0 ? { failure: null } : {})
    void this.pump()
  }
  /** Somebody else was first: what they said stays, or what this person says takes its place. */
  settle(other: Other, isMine: boolean): void {
    if (isMine) this.work.push({ is: 'answer', done: { pair: other.pair, said: other.said }, instead: other.id })
    this.show({ others: this.snapshot.others.filter((one) => one !== other) })
    void this.pump()
  }

  /** One of those at which somebody has to look. The others are sure, and are asked to find out whether that is right. */
  private countsIn = ({ result, before, later }: MapMatchLooked): number => (result === 'look' || before !== null || (this.withLater && later) ? 1 : 0)
  private isStale = (): boolean => this.queue[0] !== undefined && this.now() - this.queue[0].at > OLD_MS

  // ── one request after the other ──────────────────────────────────────────────

  private async pump(): Promise<void> {
    if (this.isBusy) return
    this.isBusy = true
    for (let goesOn = true; goesOn; ) {
      if (this.work.length > 0) goesOn = this.timer === null && (await this.store(this.work[0]!))
      else if (this.isOpen && !this.isAll && !this.isPaused && (this.isOld || this.queue.length <= FEW)) goesOn = await this.read()
      else break
    }
    this.isBusy = false
  }

  private async read(): Promise<boolean> {
    const { isOld: isAnew, era, passedOn: before, putOff } = this
    // these are left in the numbers of the service: it cannot know that somebody here went on from them
    const left = [...this.passed.values()].filter(({ pair, said }) => pair.gone !== null || (this.withLater && said === 'later'))
    const has = [...this.queue.slice(0, isAnew ? 1 : undefined).map(({ pair }) => keysOf(pair)), ...left.map(({ pair }) => keysOf(pair))].slice(0, MAP_MATCH_LIMITS.has)
    const at = this.now()
    let got: MapMatchLook
    try {
      got = await this.calls.look({ has, later: this.withLater })
    } catch (error) {
      if (era !== this.era) return true
      this.isPaused = true
      this.show({ error })
      if (isOver(error)) this.on.refused()
      return this.work.length > 0
    }
    if (era !== this.era) return true
    if (isAnew && !got.why) { this.queue = this.queue.slice(0, 1); this.isOld = false }
    const there = new Set(this.queue.map(({ pair }) => textOf(pair)))
    this.queue.push(...got.pairs.filter((pair) => !there.has(textOf(pair)) && !this.passed.has(textOf(pair))).map((pair) => ({ pair, at })))
    this.isAll = !got.why && got.pairs.length < MAP_MATCH_LIMITS.looks
    this.isPaused = got.why !== null
    this.open = Math.max(this.queue.reduce((sum, { pair }) => sum + this.countsIn(pair), 0), got.left + (this.withLater ? got.later : 0) - left.reduce((sum, { pair }) => sum + this.countsIn(pair), 0) - (this.passedOn - before))
    this.putOff = got.later + this.putOff - putOff
    this.show({ why: got.why, error: null })
    return true
  }

  private async store(work: Work): Promise<boolean> {
    try {
      if (work.is === 'back') {
        const id = this.ids.get(work.done)
        if (id) this.on.answered(await this.calls.back(id))
      } else {
        const { pair, said } = work.done
        const now = await this.calls.answer({ ...keysOf(pair), answer: said, instead: work.instead, waits: this.waiting() })
        this.ids.set(work.done, now.id)
        this.on.answered(now)
        if (now.taught) { this.isOld = true; this.isAll = false; this.learnedAt = this.done.length }
      }
    } catch (error) {
      if (!this.isSettled(work, error)) {
        const seconds = (error as { retryAfterSeconds?: unknown } | null)?.retryAfterSeconds
        // somebody was faster than the service allows: it goes on by itself
        if (typeof seconds === 'number' && this.timer === null) this.timer = setTimeout(() => { this.timer = null; void this.pump() }, Math.min(60, Math.max(1, seconds)) * 1000)
        this.show({ failure: error })
        if (isOver(error)) this.on.refused()
        return false
      }
    }
    this.work.shift()
    this.show({ failure: null })
    return true
  }
  /** What is decided behind the first one, and what is on the page or comes next. */
  private waiting(): PairKeys[] {
    const decided = this.work.slice(1).flatMap((one) => (one.is === 'answer' ? [keysOf(one.done.pair)] : []))
    return [...decided, ...this.queue.map(({ pair }) => keysOf(pair))].slice(0, MAP_MATCH_LIMITS.has)
  }
  /** Another person was first, or the pair is not there any more. There is nothing to send again then. */
  private isSettled({ is, done }: Work, error: unknown): boolean {
    const { reason, answer, by, at, id } = detailsOf(error) as { reason?: unknown; answer?: unknown; by?: unknown; at?: unknown; id?: unknown }
    if (reason !== 'answered' && reason !== 'gone') return false
    if (reason === 'answered' && is === 'answer' && (answer === 'same' || answer === 'other')) {
      if (answer !== done.said) this.snapshot = { ...this.snapshot, others: [...this.snapshot.others, { ...done, theirs: answer, by: typeof by === 'string' ? by : null, at: String(at), id: String(id) }] }
      this.ids.set(done, null)
    }
    // two things is what the match says of them already. The same is not, so the person hears that it does not hold
    if (reason === 'gone' && is === 'answer' && done.said === 'same') this.snapshot = { ...this.snapshot, others: [...this.snapshot.others, { ...done, theirs: 'gone', by: null, at: '', id: textOf(done.pair) }] }
    // what did not count cannot be taken back
    this.done = this.done.filter((one) => one !== done)
    return true
  }
}

/** Pairs are not kept any more, or this person may not decide any more. */
function isOver(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status
  return status === 401 || status === 403 || status === 404 || status === 409
}
