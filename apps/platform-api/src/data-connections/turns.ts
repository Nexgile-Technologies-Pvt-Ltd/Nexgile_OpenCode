/**
 * ACR-9 (#2464): a budget for each source, over everybody who asks it: people, chats, orders by the clock, programs, and every copy of the platform (docs/cloud/data-connections.md). Nothing
 * asks a source without a `Turn` from here: the sessions (sessions.ts) take none without one.
 *
 * - Who waits and who has a place stands in the database of the platform (turns-store.ts), and turns-order.ts says who is next. A copy looks at the line of a source three times in a second while
 *   somebody waits there, and at once when one of its own questions ends.
 * - A copy that is gone loses what waited within seconds. What it asked may go on in the source, so its places stay taken until the limit of time of each question is over.
 * - A source that gives no answer is tried by one question in half a minute, and everybody else hears at once when that is. One that is slower than usual gets half of its questions at a time.
 * - While `cloud.company_map` is off for an organisation, a turn costs nothing and counts nothing: each copy of the platform has the places of its sessions, as before.
 */
import { type Db, isDbUnavailable, sqlState } from '@nexgile/db'
import type { Logger } from '../observability/logger.ts'
import { countTurn, kindOf, type TurnMetrics } from './metrics.ts'
import { hourIsFull, onlyPeopleUntil, placesNow, placesOfPerson, PERSON_PLACES, slowerBy, TRIED_EVERY_MS, whoIsNext, withWork } from './turns-order.ts'
import { dropOver, type Ended, type Line, lineAt, type LoadChange, lockLine, putLoad, putTurns, recentAndUsual, takePlaces, turnsAreSeen } from './turns-store.ts'

export interface Wants {
  orgId: string
  connectionId: string
  /** That of the question, or a new one when somebody only looks. */
  id: string
  /** Null: a program of the organisation. */
  userId: string | null
  /** Nobody waits for it: an order by the clock, the keys of two lists, the daily check. */
  isProgram: boolean
  /** The longest that the source goes on with one of its questions when nobody is there any more: its limit of time, and a little. */
  limitMs: number
  across?: { id: string; part: string } | null | undefined
  /** So long it waits for its turn. */
  waitMs: number
  /** A check of the connection: while the source is away it waits until the next try, and is that try. */
  waitsWhileAway?: boolean
}
/** What a question found out about its source: it is there, or it gave no answer at all. */
export type HowItWas = 'there' | 'away' | null
export interface Turn {
  /** It is one of the places that everybody shares. False: nobody counts them, and this copy of the platform has its own limit. */
  readonly isOfAll: boolean
  /** It stood in line, so what was looked at before may not hold any more. */
  readonly hasWaited: boolean
  /** The source was away, and this one looks whether it is back: it is asked once and not again at once. */
  readonly isTry: boolean
  /** So many questions the source gets at the same time, and so many of one person. */
  readonly places: number
  readonly ofPerson: number
  /** A session was told to stop. `isOver`: whether the source has ended the question, as it says itself; null: it does not say it. */
  stops(isOver: Promise<boolean> | null): void
  /** Once, whatever became of it. `bytes`: what the source read for it. */
  give(how: HowItWas): void
}
/** There is no turn. */
export class NoTurn extends Error {
  constructor(
    /** `gone`: the connection was deleted or paused. */
    readonly why: 'away' | 'hour' | 'people_only' | 'late' | 'gone',
    /** When it is worth another try. */
    readonly until: number | null = null,
    readonly since: number | null = null,
  ) {
    super(why)
  }
}

/** Without a budget for all: the sessions of this copy have a limit of their own. */
export const freeTurn = (places: number): Turn => ({ isOfAll: false, hasWaited: false, isTry: false, places, ofPerson: PERSON_PLACES, stops: () => undefined, give: () => undefined })

export interface TurnsEnv {
  db: Db
  now: () => number
  log: Logger
  isOn: (orgId: string) => boolean
  metrics?: TurnMetrics
  /** So often a copy looks at a line in which one of its own waits. */
  lookEveryMs?: number
}
const LOOK_EVERY_MS = 300
/** So often a copy says that it is there, for those that have a place. */
const SEEN_EVERY_MS = 8_000
const AGAIN_MS = 500
/** A session that was told to stop has told the source within so long. */
const STOPS_MS = 2_000
const LOOKED_EVERY_MS = 60_000
/** What was found out so long ago says nothing about a source that nobody has asked since. */
export const SLOW_HOLDS_MS = 15 * 60_000

interface Waiter {
  wants: Wants
  since: number
  isIn: boolean
  resolve(turn: Turn): void
  reject(error: unknown): void
  end(): void
}
export const isSlowNow = ({ slowSince, lookedAt, now }: Pick<Line, 'slowSince' | 'lookedAt' | 'now'>): boolean => slowSince !== null && lookedAt !== null && now - lookedAt < SLOW_HOLDS_MS

export class SourceTurns {
  private readonly lines = new Map<string, SourceLine>()
  private readonly metrics: TurnMetrics | null

  constructor(private readonly env: TurnsEnv, private readonly placesOfCopy: number) {
    this.metrics = env.metrics ?? null
  }

  isOn(orgId: string): boolean {
    return this.env.isOn(orgId)
  }

  /** Rejects with `NoTurn`, or with the reason of `signal`. Whoever gets a turn gives it back. */
  take(wants: Wants, signal: AbortSignal): Promise<Turn> {
    if (!this.env.isOn(wants.orgId)) return Promise.resolve(freeTurn(this.placesOfCopy))
    const key = `${wants.orgId}/${wants.connectionId}`
    let line = this.lines.get(key)
    if (!line) {
      line = new SourceLine(this.env, wants.orgId, wants.connectionId, this.metrics, () => this.lines.delete(key))
      this.lines.set(key, line)
    }
    return line.take(wants, signal)
  }

  /** The program ends: what it gave back is written down, as far as there is time. */
  async close(): Promise<void> {
    await Promise.allSettled([...this.lines.values()].map((line) => line.settled()))
  }
}

/** The line of one source, as one copy of the platform sees it. */
class SourceLine {
  private readonly waiting = new Map<string, Waiter>()
  /** Those of this copy that have a place, and since when. */
  private readonly held = new Map<string, number>()
  private ended: Ended[] = []
  /** What the questions that ended since the last look found out. */
  private said: HowItWas = null
  private isLooking = false
  private isPoked = false
  private timer: ReturnType<typeof setTimeout> | undefined
  private seenAt = 0
  private settles: Array<() => void> = []

  constructor(
    private readonly env: TurnsEnv,
    private readonly orgId: string,
    private readonly connectionId: string,
    private readonly metrics: TurnMetrics | null,
    private readonly isEmpty: () => void,
  ) {}

  take(wants: Wants, signal: AbortSignal): Promise<Turn> {
    signal.throwIfAborted()
    return new Promise<Turn>((resolve, reject) => {
      const since = performance.now()
      const leave = (why: unknown) => {
        if (!this.waiting.has(wants.id)) return
        this.leave(wants.id, why)
        this.poke()
      }
      const stopped = () => leave(signal.reason)
      const late = setTimeout(() => leave(new NoTurn('late')), wants.waitMs)
      signal.addEventListener('abort', stopped, { once: true })
      this.waiting.set(wants.id, { wants, since, isIn: false, resolve, reject, end: () => { clearTimeout(late); signal.removeEventListener('abort', stopped) } })
      this.poke()
    })
  }

  /** Resolves when nothing is left to write down. What still runs keeps its place until its time is over. */
  settled(): Promise<void> {
    if (this.ended.length === 0 && !this.isLooking) return Promise.resolve()
    return new Promise((resolve) => { this.settles.push(resolve); this.poke() })
  }

  private leave(id: string, why: unknown): void {
    const waiter = this.waiting.get(id)!
    this.waiting.delete(id)
    waiter.end()
    this.ended.push({ id, ms: 0 })
    if (this.metrics) countTurn(this.metrics, waiter.wants, why instanceof NoTurn ? why.why : 'stopped', performance.now() - waiter.since)
    waiter.reject(why)
  }

  private granted(id: string, line: { places: number; isTry: boolean; hasWaited: boolean }): void {
    const waiter = this.waiting.get(id)!
    this.waiting.delete(id)
    waiter.end()
    const begun = performance.now()
    this.held.set(id, begun)
    const { wants, since } = waiter
    if (this.metrics) countTurn(this.metrics, wants, 'taken', begun - since)
    let [isGiven, isOver] = [false, null as Promise<boolean> | null]
    const over = () => {
      if (!this.held.delete(id)) return
      const ms = performance.now() - begun
      this.ended.push({ id, ms })
      this.metrics?.workSeconds.inc({ kind: kindOf(wants) }, ms / 1_000)
      this.poke()
    }
    const turn: Turn = {
      isOfAll: true, hasWaited: line.hasWaited, isTry: line.isTry, places: line.places, ofPerson: placesOfPerson(line.places),
      stops(ends) {
        isOver = ends ?? Bun.sleep(STOPS_MS).then(() => true)
      },
      give: (how) => {
        if (isGiven) return
        isGiven = true
        // one question that got through is enough to know it
        if (how !== null) this.said = this.said === 'there' ? 'there' : how
        if (isOver === null) return over()
        // the source goes on with a question until it has ended it, or its time is over
        const rest = setTimeout(over, wants.limitMs)
        void isOver.catch(() => false).then((is) => {
          if (!is) return
          clearTimeout(rest)
          over()
        })
      },
    }
    waiter.resolve(turn)
  }

  // ── looking at the line ──

  private poke(): void {
    this.isPoked = true
    if (!this.isLooking) void this.look()
  }

  private async look(): Promise<void> {
    this.isLooking = true
    clearTimeout(this.timer)
    let pause = this.env.lookEveryMs ?? LOOK_EVERY_MS
    while (this.isPoked) {
      this.isPoked = false
      try {
        await this.round()
      } catch (error) {
        // the database of the platform is away for a moment: whoever waits goes on with it, as long as they wait at all
        if (!isDbUnavailable(error)) {
          this.env.log.warn('The line of a source could not be read', { event: 'data.turns_failed', org_id: this.orgId, connection_id: this.connectionId, err: error })
          const why = sqlState(error) === '23503' ? new NoTurn('gone') : error
          for (const id of [...this.waiting.keys()]) this.leave(id, why)
        }
        pause = AGAIN_MS
        break
      }
    }
    this.isLooking = false
    if (this.ended.length === 0) for (const settle of this.settles.splice(0)) settle()
    if (this.waiting.size > 0 || this.ended.length > 0) this.timer = setTimeout(() => this.poke(), pause)
    else if (this.held.size > 0) {
      this.timer = setTimeout(() => this.poke(), SEEN_EVERY_MS)
      this.timer.unref?.()
    } else this.isEmpty()
  }

  private async round(): Promise<void> {
    const { db, now } = this.env
    const mine = [...this.waiting.values()]
    const ended = this.ended.splice(0)
    const said = this.said
    this.said = null
    const isSeenAnew = performance.now() - this.seenAt > SEEN_EVERY_MS / 2
    let found
    try {
      found = await db.withOrg(this.orgId, async (tx) => {
        await lockLine(tx, this.connectionId)
        const ms = await dropOver(tx, this.connectionId, ended)
        await putTurns(tx, this.connectionId, mine.filter(({ isIn }) => !isIn).map(({ wants: { id, userId, isProgram, limitMs, across = null } }) => ({ id, userId, isProgram, limitMs: Math.round(limitMs), across })))
        const seen = [...mine.filter(({ isIn }) => isIn).map(({ wants }) => wants.id), ...(isSeenAnew ? this.held.keys() : [])]
        if (seen.length > 0) await turnsAreSeen(tx, seen)
        const line = await lineAt(tx, this.connectionId)
        if (line.budget === null) return { line, next: [], refused: mine.map(({ wants: { id } }) => ({ id, why: new NoTurn('gone') })), places: 0, isTry: false, looksNow: false }
        const change: LoadChange = {}
        if (ms > 0) change.work = line.work = withWork(line.work, line.now, ms)
        if (said === 'there' && line.awaySince !== null) change.awaySince = line.awaySince = null
        if (said === 'away') {
          if (line.awaySince === null) change.awaySince = line.awaySince = line.now
          change.triedAt = line.triedAt = line.now
        }
        const decided = decide(line, mine.map(({ wants }) => wants), now())
        if (decided.isTry && decided.next.length > 0) change.triedAt = line.now
        if (decided.next.length > 0) await takePlaces(tx, decided.next)
        const looksNow = ended.length > 0 && (line.lookedAt === null || line.now - line.lookedAt > LOOKED_EVERY_MS)
        if (looksNow) change.lookedAt = line.now
        if (Object.keys(change).length > 0) await putLoad(tx, this.connectionId, change)
        return { ...decided, line, looksNow }
      }, { name: 'data.turns' })
    } catch (error) {
      // what ended is written down with the next look
      this.ended.unshift(...ended)
      this.said ??= said
      throw error
    }
    for (const waiter of mine) waiter.isIn = true
    if (isSeenAnew) this.seenAt = performance.now()
    for (const { id, why } of found.refused) if (this.waiting.has(id)) this.leave(id, why)
    for (const id of found.next) {
      if (this.waiting.has(id)) this.granted(id, { places: found.places, isTry: found.isTry, hasWaited: performance.now() - this.waiting.get(id)!.since > LOOK_EVERY_MS })
      // whoever wanted it left in the same moment
      else if (!this.ended.some((one) => one.id === id)) this.ended.push({ id, ms: 0 })
    }
    if (this.ended.length > 0) this.isPoked = true
    if (found.looksNow) void this.lookWhetherSlow(found.line).catch((error: unknown) => this.env.log.warn('Whether a source is slow could not be looked at', { event: 'data.slow_failed', org_id: this.orgId, connection_id: this.connectionId, err: error }))
  }

  private async lookWhetherSlow(line: Line): Promise<void> {
    await this.env.db.withOrg(this.orgId, async (tx) => {
      const wasSlow = isSlowNow(line)
      const times = slowerBy(await recentAndUsual(tx, this.connectionId, new Date(this.env.now())), wasSlow)
      if (times === null && line.slowSince === null) return
      await putLoad(tx, this.connectionId, times === null ? { slowSince: null, slowTimes: null } : { slowSince: wasSlow ? line.slowSince : line.now, slowTimes: times })
      if ((times !== null) !== wasSlow) this.env.log.info('A source answers at another pace', { event: 'data.source_slow', org_id: this.orgId, connection_id: this.connectionId, is_slow: times !== null, times })
    }, { name: 'data.slow' })
  }
}

interface Decided {
  /** Of those that wait in this copy. */
  next: string[]
  refused: Array<{ id: string; why: NoTurn }>
  places: number
  isTry: boolean
}
/** Whoever waits for what comes of a try waits so long at most: a source that gives no answer can take its whole time to do so. */
const TRY_TELLS_MS = 5_000
/** What becomes of those that wait here. Only this copy takes places for them, and it leaves those of the others free. */
export function decide(line: Line, mine: readonly Wants[], clock: number): Decided {
  const { turns, work, awaySince, triedAt, now } = line
  const budget = line.budget!
  const isSlow = isSlowNow(line)
  const places = placesNow(budget.atOnce, isSlow)
  const own = new Map(mine.map((wants) => [wants.id, wants]))
  // its turn came with the last look, and nobody here heard of it
  const before = turns.filter(({ id, tookAt }) => tookAt !== null && own.has(id)).map(({ id }) => id)
  const refused: Decided['refused'] = []
  const refuse = (id: string, why: NoTurn) => { if (!before.includes(id) && !refused.some((one) => one.id === id)) refused.push({ id, why }) }

  const onlyPeople = onlyPeopleUntil(budget.peopleOnly, clock)
  const runningMs = turns.reduce((sum, { tookAt }) => sum + (tookAt === null ? 0 : now - tookAt), 0)
  const full = (isProgram: boolean) => hourIsFull(work, { hourMinutes: budget.hourMinutes, isProgram, runningMs, at: now })
  const fullFor = { people: full(false), programs: full(true) }
  for (const { id, isProgram } of mine) {
    if (isProgram && onlyPeople !== null) refuse(id, new NoTurn('people_only', onlyPeople))
    const until = isProgram ? fullFor.programs : fullFor.people
    if (until !== null) refuse(id, new NoTurn('hour', until))
  }
  const isRefused = new Set(refused.map(({ id }) => id))
  const inLine = turns.filter(({ id, isProgram, tookAt }) => tookAt !== null || !(isRefused.has(id) || (isProgram && (onlyPeople !== null || fullFor.programs !== null)) || (!isProgram && fullFor.people !== null)))
  const isTry = awaySince !== null
  if (isTry) {
    const nextAt = (triedAt ?? 0) + TRIED_EVERY_MS
    const [first] = now >= nextAt ? whoIsNext(inLine, { places, isSlow, now }, 1) : []
    // somebody tries it in this moment: the others wait for what comes of it. Else the second question of an answer would be sent away when the source is back
    const isOut = first !== undefined || (triedAt !== null && now - triedAt < TRY_TELLS_MS && turns.some(({ tookAt }) => tookAt !== null && tookAt >= triedAt))
    if (!isOut) for (const { id, waitsWhileAway } of mine) if (!waitsWhileAway) refuse(id, new NoTurn('away', Math.max(now, nextAt), awaySince))
    return { next: [...before, ...(first && own.has(first.id) ? [first.id] : [])], refused, places, isTry }
  }
  return { next: [...before, ...whoIsNext(inLine, { places, isSlow, now }).map(({ id }) => id).filter((id) => own.has(id))], refused, places, isTry }
}
