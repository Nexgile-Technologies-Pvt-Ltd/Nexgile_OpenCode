/**
 * Does the call of an attempt, and finds out what became of it (GTW-3). When no proof came, it repeats the call if the
 * business system knows the key, and else looks, waits for late answers and looks again. The gateway uses it for every
 * action, and the sweep for what a stopped process left behind.
 */
import { pause } from '../clock/index.ts'
import { CannotLookYet, LedgerRefused, NotNow, type Clock, type Problem } from '../contracts/index.ts'
import { isKeyAway } from '../keys/not-here.ts'
import { NotRecorded } from '../record/run-record.ts'
import { isAway } from '../store/index.ts'
import type { PostgresLedger } from './ledger.ts'
import { STALE_CLAIM_MS } from './schedule.ts'
import { MOST_SENDS_THAT_GO_ON, nextMove, type OpenAttempt } from './states.ts'
import type { Evidence, LedgerAttempt } from './types.ts'

/** What the gateway can do for one attempt. When one of them rejects, nothing is proven. */
export interface AttemptTools {
  /** How long one call to this system may take. Until then nobody else touches the attempt. */
  answerWithinMs?: number
  /**
   * Calls the business system, with `attempt.sentKey` when it takes a key. Called once, and again only when it takes one.
   * It says `not_happened` only when that is proven, `said_done` when the system says yes, and `happened` only when no look
   * is needed any more.
   */
  call(attempt: LedgerAttempt, signal: AbortSignal): Promise<Evidence>
  /** Reads the state of the business system with the action's `check`. When it rejects with `CannotLookYet`, the attempt stays as it is. */
  look(attempt: LedgerAttempt, signal: AbortSignal): Promise<Evidence>
  /**
   * Asked before a call is repeated: why it must not leave now, or null. Then the ledger only looks. When the last look shows that nothing
   * happened, this is why.
   */
  heldBack?(attempt: LedgerAttempt): Promise<Problem | null>
}

export interface ResolveOptions {
  clock: Clock
  /** When it is aborted, no new call, look or wait begins, and the attempt comes back as it is. A call that is out is awaited. */
  signal: AbortSignal
  /** How long one call may take, when its tools do not say it. */
  answerWithinMs?: number
  /** How long late answers may take, when the action says it. */
  lateMs?: number
  /** Gives the attempt back as it is when the next step is later than this. Default: waits as long as it takes. */
  patienceMs?: number
}

/** While it waits it reads the attempt again and again, because another worker or a late answer may settle it. */
const PAUSES_MS = [50, 100, 250, 500, 1_000, 2_000, 5_000] as const

/** Between the tries to ask the ledger about a call that has left. */
const SAVE_PAUSES_MS = [100, 500, 1_000, 3_000, 5_000, 10_000] as const
/** So long a database may be away then, as while it changes over to its other machine. The step of a run has this time too. */
const LONGEST_AWAY_MS = 10 * 60_000
/** So often it is still tried when the program ends. */
const LAST_TRIES = 3

/**
 * Asks the ledger, or what else a call that has left needs from the database, until there is an answer. To give up would say "nobody knows"
 * about something that the next look can prove, and the run would go the way of a failure.
 */
export async function untilItAnswers<T>({ clock, signal }: Pick<ResolveOptions, 'clock' | 'signal'>, ask: () => Promise<T>): Promise<T> {
  for (let tries = 0, waited = 0, last = 0; ; tries++) {
    try {
      return await ask()
    } catch (err) {
      // what the ledger or the record refuses, it refuses the next time too: to ask again would only hold up whoever looks after the other calls
      if (err instanceof LedgerRefused || err instanceof NotRecorded || err instanceof CannotLookYet || (signal.aborted && ++last >= LAST_TRIES)) throw err
      const wait = SAVE_PAUSES_MS[tries] ?? ((isAway(err) || NotNow.is(err)) && waited < LONGEST_AWAY_MS ? SAVE_PAUSES_MS.at(-1)! : null)
      if (wait === null) throw err
      waited += wait
      await (signal.aborted ? pause(clock, SAVE_PAUSES_MS[0]) : pause(clock, wait, signal).catch(() => {}))
    }
  }
}

/** An agent of another platform works on it, and whoever waits for the attempt is woken when its task goes on. */
export const isWithOther = (a: Pick<LedgerAttempt, 'state' | 'waitsFor' | 'answerBy'>, now: Date): boolean => a.state === 'sent' && a.waitsFor !== null && now < a.answerBy!

/** The text of an error can quote a value, so only its kind is kept. */
const unclear = (err: unknown): Evidence => ({ saw: 'unclear', code: 'not_known', message: `The Runtime could not find out (${err instanceof Error ? err.name : typeof err}).` })

/** One look. It rejects when our own database cut it short, or when nobody can look now: such a look must not count as one that proved nothing. */
const lookAt = (a: LedgerAttempt, tools: AttemptTools, signal: AbortSignal): Promise<Evidence> =>
  tools.look(a, signal).catch((err: unknown) => {
    if (isAway(err) || isKeyAway(err) || NotNow.is(err) || err instanceof CannotLookYet) throw err
    return unclear(err)
  })

/** Somebody wants to know now how it stands in the business system. What the look shows goes into the ledger, as after the looks that the Runtime does by itself. */
export async function lookForPerson(ledger: PostgresLedger, attempt: LedgerAttempt, tools: AttemptTools, signal: AbortSignal): Promise<Evidence> {
  const seen = await lookAt(attempt, tools, signal)
  // a look that was cut short has asked nothing
  if (!(seen.saw === 'unclear' && signal.aborted)) await ledger.saw(attempt.scope.areaId, attempt.attemptId, seen, 'check', attempt.scope.runId)
  return seen
}

export const openAttemptOf = (a: LedgerAttempt): OpenAttempt => ({
  keyIsSent: a.keyIsSent,
  sentAt: a.sentAt!.getTime(),
  answerBy: a.answerBy!.getTime(),
  sent: a.sent,
  lateMs: a.lateMs,
  lookedAt: a.lookedAt?.getTime() ?? null,
  isAnswered: a.isAnswered,
})

/** Notes that the call goes out and does it. Null: another worker was faster, so nothing was called. */
async function callOnce(ledger: PostgresLedger, a: LedgerAttempt, tools: AttemptTools, options: ResolveOptions, goesOn = false): Promise<LedgerAttempt | null> {
  let sent: LedgerAttempt
  const send = () => ledger.send(a.scope.areaId, a.attemptId, { answerWithinMs: tools.answerWithinMs ?? options.answerWithinMs, lateMs: options.lateMs ?? a.lateMs, seen: a.sent, goesOn })
  try {
    // while nothing has left, whoever asked hears at once that nothing was done
    sent = await (a.state === 'claimed' ? send() : untilItAnswers(options, send))
  } catch (err) {
    if (err instanceof LedgerRefused) return null
    throw err
  }
  const said = await tools.call(sent, options.signal).catch(unclear)
  // nobody else heard this answer, so a database that is away for a moment must not make it lost
  return (await untilItAnswers(options, () => ledger.saw(a.scope.areaId, a.attemptId, said, 'answer', a.scope.runId))).attempt
}

/**
 * Brings a claimed attempt to its end. Only for the caller that got `claimed`, or for the same call after a restart: of
 * several at the same moment, one does it, and the others wait for its result.
 */
export async function carryOut(ledger: PostgresLedger, attempt: LedgerAttempt, tools: AttemptTools, options: ResolveOptions): Promise<LedgerAttempt> {
  if (attempt.state !== 'claimed' || options.signal.aborted) return resolveAttempt(ledger, attempt, tools, options)
  const called = await callOnce(ledger, attempt, tools, options)
  return resolveAttempt(ledger, called ?? (await untilItAnswers(options, () => ledger.get(attempt.scope.areaId, attempt.attemptId)))!, tools, options)
}

/** With which attempts somebody in this program goes on, and how many do so. */
const inHand = new WeakMap<PostgresLedger, Map<string, number>>()

export const isInHand = (ledger: PostgresLedger, attemptId: string): boolean => inHand.get(ledger)?.has(attemptId) ?? false

/** The sweep leaves the attempt alone while this work goes on: two looks at the same thing say nothing more, and a system may take only few. */
async function holding<T>(ledger: PostgresLedger, attemptId: string, work: () => Promise<T>): Promise<T> {
  const all = inHand.get(ledger) ?? new Map<string, number>()
  inHand.set(ledger, all.set(attemptId, (all.get(attemptId) ?? 0) + 1))
  try {
    return await work()
  } finally {
    const others = all.get(attemptId)! - 1
    if (others > 0) all.set(attemptId, others)
    else all.delete(attemptId)
  }
}

/**
 * Goes on with an attempt until it has a result or is `unknown`. Several workers may do so for the same attempt: only one
 * of them repeats a call, and the first proof counts. For an attempt in `claimed` it waits until its owner goes on. One with which another agent
 * is at work (`isWithOther`) comes back as it is.
 */
export const resolveAttempt = (ledger: PostgresLedger, attempt: LedgerAttempt, tools: AttemptTools, options: ResolveOptions): Promise<LedgerAttempt> =>
  holding(ledger, attempt.attemptId, () => untilSettled(ledger, attempt, tools, options))

async function untilSettled(ledger: PostgresLedger, attempt: LedgerAttempt, tools: AttemptTools, options: ResolveOptions): Promise<LedgerAttempt> {
  const { clock, signal } = options
  const until = clock.now().getTime() + (options.patienceMs ?? Number.POSITIVE_INFINITY)
  const read = async () => (await untilItAnswers(options, () => ledger.get(attempt.scope.areaId, attempt.attemptId)))!
  let a = attempt
  for (let tries = 0; (a.state === 'sent' || a.state === 'claimed') && !signal.aborted; ) {
    if (isWithOther(a, clock.now())) return a
    const now = clock.now().getTime()
    let next = a.state === 'claimed' ? { move: 'wait' as const, until: now + PAUSES_MS.at(-1)! } : nextMove(openAttemptOf(a), now)
    // What the first call did is found out in any case. But a repeat could be the call that does it, long after somebody stopped it
    const held = next.move === 'repeat' && tools.heldBack ? await untilItAnswers(options, () => tools.heldBack!(a)) : null
    if (held) next = nextMove({ ...openAttemptOf(a), keyIsSent: false }, now)
    if (next.move === 'wait') {
      if (next.until > until) return a
      await pause(clock, Math.min(next.until - now, PAUSES_MS[Math.min(tries++, PAUSES_MS.length - 1)]!), signal).catch(() => {})
      a = await read()
      continue
    }
    tries = 0
    if (next.move === 'repeat') {
      a = (await callOnce(ledger, a, tools, options)) ?? (await read())
      continue
    }
    let isAgain = false
    const seen = await untilItAnswers(options, async () => {
      // a system that takes no more calls for now is asked again and again. Meanwhile a late answer or another look can have settled it
      if (isAgain) a = await read()
      isAgain = true
      return a.state === 'sent' ? lookAt(a, tools, signal) : null
    })
    if (seen === null) continue
    // a look that was cut off says nothing, and must not count as the last one
    if (seen.saw === 'unclear' && signal.aborted) break
    if (seen.saw === 'not_happened' && seen.goesOn && !a.isAnswered && a.sent < MOST_SENDS_THAT_GO_ON) {
      const why = tools.heldBack ? await untilItAnswers(options, () => tools.heldBack!(a)) : null
      // nothing is on its way, so it has its end now, and whoever comes back after the stop goes on from there
      a = why ? (await untilItAnswers(options, () => ledger.saw(a.scope.areaId, a.attemptId, { saw: 'not_happened', ...why, ofAttempt: true }, 'check', a.scope.runId))).attempt : ((await callOnce(ledger, a, tools, options, true)) ?? (await read()))
      continue
    }
    a = (await untilItAnswers(options, () => ledger.saw(a.scope.areaId, a.attemptId, held && seen.saw === 'not_happened' ? { saw: 'not_happened', ...held } : seen, 'check', a.scope.runId))).attempt
  }
  return a
}

export interface SweepResult {
  /** Claims of stopped processes that were ended: the call never left. After a restore: that are looked for from now on. */
  neverSent: number
  /** Attempts that were looked at. */
  looked: number
  /** Of these: now they have a result, or are known to be unknown. */
  settled: number
  /** New loud entries. */
  contradicted: number
  /** Attempts that nothing could be done with now, because the Runtime itself failed. They stay due. */
  failed: number
}

export interface SweepOptions extends ResolveOptions {
  limit?: number
  /** The database came back from a backup: what it knows as claimed may have been sent since. */
  isRestored?: boolean
  onFailure?: (attemptId: string, err: unknown) => void
}

/** A business system that does not answer takes its whole time for each look, so several go on beside each other. */
const LOOKS_AT_ONCE = 8

const GONE: Evidence = { saw: 'unclear', code: 'release_gone', message: 'The release of this action is not installed any more, so the Runtime cannot look by itself.' }
const NOBODY_CAN_LOOK: AttemptTools = { call: async () => GONE, look: async () => GONE }

/**
 * One round for one area: ends claims that nobody will send, goes on with calls whose process stopped, and looks again at
 * results that only a look or a person decided. The Runtime does it at its start and every minute. What goes wrong with one
 * attempt does not hold up the others.
 *
 * `toolsOf` gives null when the release of the attempt cannot be used any more: then nobody can look, and it becomes
 * `unknown` for a person.
 */
export async function sweepArea(ledger: PostgresLedger, areaId: string, toolsOf: (attempt: LedgerAttempt) => Promise<AttemptTools | null>, options: SweepOptions): Promise<SweepResult> {
  const { signal } = options
  const result: SweepResult = { neverSent: 0, looked: 0, settled: 0, contradicted: 0, failed: 0 }
  const onFailure = (attemptId: string, err: unknown): void => {
    result.failed++
    options.onFailure?.(attemptId, err)
  }

  const goOnWith = async (attemptId: string): Promise<void> => {
    if (isInHand(ledger, attemptId)) return
    const a = await ledger.get(areaId, attemptId)
    if (!a) return
    const tools = (await toolsOf(a)) ?? NOBODY_CAN_LOOK
    result.looked++
    if (a.state === 'sent') {
      const after = await resolveAttempt(ledger, tools === NOBODY_CAN_LOOK ? { ...a, keyIsSent: false } : a, tools, { ...options, patienceMs: options.patienceMs ?? 0 })
      if (after.state !== 'sent') result.settled++
      return
    }
    const seen = await lookAt(a, tools, signal)
    if (seen.saw === 'unclear' && signal.aborted) return
    const after = await ledger.saw(areaId, a.attemptId, seen, 'check', a.scope.runId)
    if (after.kind === 'settled') result.settled++
    if (after.kind === 'contradiction') result.contradicted++
  }

  result.neverSent = await ledger.endStaleClaims(areaId, STALE_CLAIM_MS, { onFailure, mayHaveLeft: options.isRestored ?? false })
  const due = await ledger.due(areaId, options.limit)
  await Promise.all(
    Array.from({ length: LOOKS_AT_ONCE }, async () => {
      // what nobody can look at now stays due
      for (let id = due.shift(); id !== undefined && !signal.aborted; id = due.shift()) await goOnWith(id).catch((err: unknown) => void (err instanceof CannotLookYet || onFailure(id!, err)))
    }),
  )
  return result
}
