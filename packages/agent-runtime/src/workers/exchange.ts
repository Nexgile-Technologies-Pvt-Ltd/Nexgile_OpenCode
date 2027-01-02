/**
 * Where the runs and the action workers meet (ADK-4): a run asks for a function, and a worker that offers it takes the call, says that it
 * lives, and gives the end. Everything stands in the database, so any program can answer any worker, and a restart loses nothing.
 * docs/agents/worker-protocol.md is what a worker sees of it.
 *
 * - A call belongs to one worker at a time. One that was given and not begun goes to another worker, because nothing has happened yet.
 * - One that was begun by a worker that is lost: a read goes to another one, an action to nobody. It is not known whether it happened.
 * - A worker that is ended in good order gives a read back itself, and another one has it at once.
 * - An action has one call for its attempt in the ledger, for ever: whoever asks again gets what became of the first one.
 */
import { createHash, randomBytes } from 'node:crypto'
import { inTurns, Turns } from '../clock/index.ts'
import type { Clock, DurableEngine, Json, JsonObject, RunScope, StopQuestion } from '../contracts/index.ts'
import { workerSignal } from '../contracts/index.ts'
import { keyNotHere } from '../keys/not-here.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { openSecret, sealSecret, secretCleaner, SecretUnreadable, type SealedPlace, valueCleaned } from '../secrets/index.ts'
import {
  aboutCall, addTrouble, areasWithUnanswered, askWorkers, type AskedFor, awaitSignal, type CallEnd, callOfQuestion, type CallError, type AreaTx, deleteOldWorkerRows, deleteWorkerCall, endCall, endWorkerTroubles, endCallSignal, endedCalls, endOfCall, type FunctionName, getConnection,
  giveCall, hearOfCall, holdCall, inputOfCall, inviteRun, keepCallSecrets, listAskedFor, listDueSignals, listOffered, listOpenCalls, listWaiting, listWorkers, lookAfterCalls, NO_WORKER, type NotWanted, noteWorker, type OfferedFunction, type OpenCall, putInputOfCall, returnCall, runToTell, secretsOfCall, type Store, takeCallBack,
  takeUnanswered, tellAllWorkers, tellWorkers, touchWorker, type NewCall, type Ticket, type Unanswered, type WaitingCall, withdrawCall, workerKeyHolds, type WorkerRow, WORKERS_CHANNEL,
} from '../store/index.ts'
import { Bell } from '../store/bell.ts'
import { inputFits, misfit, offers, outputFits } from './fits.ts'
import { secretsOf, systemOf, workerSecretName } from './settings.ts'

/** The lengths of docs/agents/worker-protocol.md, and those of our own. */
export const WORKER_TIMES = {
  /** Given and not begun. */
  givenMs: 10_000,
  /** Begun and silent. */
  silentMs: 30_000,
  /** After the time of the function, for a result that is on its way. */
  graceMs: 5_000,
  /** So long after its last sign a worker counts as being there. */
  thereMs: 60_000,
  /** So long nobody takes a call before the operators hear of it. */
  troubleMs: 60_000,
  /** Between two looks for what a message did not say. */
  lookMs: 2_000,
  /** Between two rounds of the clockwork. */
  roundMs: 5_000,
  /** How long an end stays for whoever asks again. */
  keepCallsMs: 3_600_000,
  keepWorkersMs: 7 * 86_400_000,
}
export type WorkerTimes = typeof WORKER_TIMES
/** So often a read is begun before it counts as failed: it may be what ends the workers. */
const MOST_TIMES = 3
/** So often workers that have to stop may give one call back: a roll-out can end one worker after the other. Then the function takes longer than they live. */
const MOST_RETURNS = 10
/** Calls that a worker looks at in one query. */
const PAGE = 20
/** Workers of one key that are there at the same time, each with its name. */
const MOST_WORKERS = 200
/** Different lists of functions that workers of one key offer at the same time. One that is new is for a new version: more than a few are a mistake. */
const MOST_OFFERS = 20
const CLEAN_EVERY_MS = 10 * 60_000
/** A worker with a free place lets one run after the other ask, so that not all of them come at once and most of them in vain. */
const INVITE_EVERY_MS = 1_000

export interface ExchangeDeps {
  store: Store
  clock: Pick<Clock, 'now'>
  engine: Pick<DurableEngine, 'signal'>
  /** What a call and its result are encrypted with: they can hold what the record hides. */
  keys: RuntimeKeys
  /** To hear of what other programs did. */
  databaseUrl: string
  /** The value of a secret of the area. Rejects with `SecretUnreadable`, and has told the operators. */
  secretOf(areaId: string, name: string): Promise<string>
  /** `Stops.covering`: a function that nobody has begun does not begin while a person holds its system back. */
  stopped(question: StopQuestion): Promise<unknown>
  log: { warn(event: string, details: Record<string, string | number | null>): void }
}

/** The key of a worker. */
export interface WorkerKey {
  id: string
  area: string
}

export interface Offer {
  /** The name of the worker, for people. */
  worker: string
  connection: string
  functions: OfferedFunction[]
  waitMs: number
}

/** What a worker gets. */
export interface GivenCall extends FunctionName {
  ticket: string
  input: Json
  secrets: Record<string, string>
  /** Against repeats. */
  key: string
  attempt: number
  timeoutMs: number
  runId: string
  step: string
  /** Only in a test of a package: the system that was made for this test. The function works there, and nowhere else. */
  system?: string
}

/** A call that this worker has, and the secrets that go with it: the names for the function, and their rows in the area. */
type Taken = Omit<GivenCall, 'secrets'> & { wants: Array<{ secret: string; row: string }> }

export type SaidEnd = { output: Json } | { error: CallError }
/** A call on which a worker works, for a file of it. */
export interface CallAtWork {
  scope: RunScope
  workflow: string
  step: string
  connection: string
  input: JsonObject
  files: string[] | null
}
/** The worker has to stop, and does not finish it. */
export interface GivesBack {
  givenBack: true
}

/** The worker gets no work. */
export class WorkerRefused extends Error {
  override readonly name = 'WorkerRefused'
  constructor(
    /** `too_many`: not now. The others: the worker has to end. */
    readonly code: 'key_ended' | 'no_connection' | 'too_many',
    message: string,
  ) {
    super(message)
  }
}

export interface AskedCall extends FunctionName {
  scope: Pick<RunScope, 'areaId' | 'runId'>
  /** The same question is the same call: see `store/workers.ts`. */
  question: string
  step: string
  /** Of the area. */
  connection: string
  input: JsonObject
  outputSchema: JsonObject | null
  endsWithRun: boolean
  /** The files of the case that may go to the worker with it, because the gateway has looked into them. Left out: each is looked at when the worker asks for it. */
  files?: readonly string[]
}
export interface CallInput {
  repeatKey: string
  /** From the begin of the function. */
  timeoutMs: number
  /** So long it may wait for a worker that begins. Null: as long as its run. */
  beginWithinMs: number | null
}

export type Ended = { state: 'done'; output: Json; /** When a worker began with it. */ at: Date } | { state: 'failed' | 'unknown' | 'canceled'; error: CallError }

/** One request of a worker that waits for work. */
interface Poll {
  area: string
  offer: Offer
  /** What does not fit to this worker. It is not looked at twice. */
  skipped: Set<string>
  /** There may be something new, and it has not looked since. */
  rung: AskedFor | null
  wake: (() => void) | null
}

/** The call was not begun, because a person holds its system back. */
export const HELD_BACK = 'held_back'
/** What these codes say, only the Runtime can know: a function that gives one of them has failed, and no more. The last two are those of `connectors/failure.ts`. */
const OUR_CODES: ReadonlySet<string> = new Set([NO_WORKER, HELD_BACK, 'no_person_access', 'version_changed'])
const GONE: CallError = { code: 'gone', message: 'What became of this call is not known here any more.', again: true, nothingHappened: false }
const TICKET = /^wkt_([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})[A-Za-z0-9_-]{22}$/
const ticketFor = (id: string): string => `wkt_${id.replaceAll('-', '')}${randomBytes(16).toString('base64url')}`
function ticketOf(text: string): Ticket | null {
  const found = TICKET.exec(text)
  return found && { id: found.slice(1).join('-'), ticket: text }
}
/** The id of the call that a ticket is for, or null when it is none. */
export const callIdOf = (ticket: string): string | null => ticketOf(ticket)?.id ?? null
const place = (areaId: string, id: string, part: 'input' | 'output' | 'secrets'): SealedPlace => ['worker_call', areaId, id, part]
const offerOf = (functions: readonly OfferedFunction[]): string => createHash('sha256').update(JSON.stringify(functions.map(({ name, version, kind, input, output }) => [name, version, kind, input ?? null, output ?? null]))).digest('base64url')
const TOO_MANY = {
  too_many_workers: `This access key already has ${MOST_WORKERS} workers that are there, each with a name of its own, and no other one comes in. Give other workers a key of their own, or look for what starts them again and again. One that has ended makes place after a minute.`,
  too_many_offers: `The workers of this access key already offer ${MOST_OFFERS} different lists of functions at the same time, and no other one comes in. Give workers with other functions a key of their own. A list goes a minute after the last worker that offers it.`,
}
const errorName = (error: unknown): string => (error instanceof Error ? error.name : typeof error)

export class WorkerExchange {
  private readonly times: WorkerTimes
  private readonly me = crypto.randomUUID()
  private readonly bell: Bell
  private readonly polls = new Set<Poll>()
  /** What those who wait offer, by their key and the hash of it: once in memory, however many of them offer the same. */
  private readonly offered = new Map<string, Map<string, { functions: OfferedFunction[]; polls: number }>>()
  private readonly waits = new Map<string, Set<() => void>>()
  /** The calls of which the log already says that this program cannot open them. */
  private readonly unreadable = new Set<string>()
  private readonly closing = new AbortController()
  private rounds: Promise<void> = Promise.resolve()
  /** From this moment on, a worker that says nothing is lost: before it, the silence may have been ours. */
  private judgesFrom: number | null = null
  private cleanedAt = 0
  private isStopping = false

  constructor(
    private readonly deps: ExchangeDeps,
    times: Partial<WorkerTimes> = {},
  ) {
    this.times = { ...WORKER_TIMES, ...times }
    this.bell = new Bell({ databaseUrl: deps.databaseUrl, name: 'agent-workers', channel: WORKERS_CHANNEL, lookEveryMs: this.times.lookMs, heard: (message) => this.heard(message), look: () => this.look() })
  }

  start(): void {
    this.bell.start()
    this.rounds = this.goRound()
  }

  /** Gives nothing out any more: every worker that waits hears so now. What was asked goes on until `end` is called. */
  leave(): void {
    this.isStopping = true
    for (const poll of this.polls) poll.wake?.()
    for (const waiting of this.waits.values()) for (const wake of waiting) wake()
  }

  /** Whether somebody here waits for the end of a call. */
  get isAwaited(): boolean {
    return this.waits.size > 0
  }

  async stop(): Promise<void> {
    this.leave()
    this.closing.abort()
    await this.rounds
    await this.bell.stop()
  }

  // --- The three requests of a worker ----------------------------------------------------------------------------------------

  /** The next call for this worker, as soon as there is one; null when the time is over. `gone`: nobody reads the answer any more. */
  async next(key: WorkerKey, offer: Offer, gone: AbortSignal): Promise<GivenCall | null> {
    const until = performance.now() + offer.waitMs
    const at = this.deps.clock.now()
    const hash = offerOf(offer.functions)
    const tooMany = await this.deps.store.inArea(key.area, async (tx) => {
      await this.connectionIn(tx, offer.connection)
      return noteWorker(tx, { keyId: key.id, name: offer.worker, connection: offer.connection, functions: offer.functions, offer: hash, at }, { workers: MOST_WORKERS, offers: MOST_OFFERS, since: new Date(at.getTime() - this.times.thereMs) })
    }, 'workers.here')
    if (tooMany !== null) throw new WorkerRefused('too_many', TOO_MANY[tooMany])
    const ofKey = this.offered.get(key.id) ?? new Map<string, { functions: OfferedFunction[]; polls: number }>()
    const shared = ofKey.get(hash) ?? { functions: offer.functions, polls: 0 }
    // one name with ever new functions
    if (shared.polls === 0 && ofKey.size >= MOST_OFFERS) throw new WorkerRefused('too_many', TOO_MANY.too_many_offers)
    this.offered.set(key.id, ofKey.set(hash, shared))
    shared.polls++
    offer.functions = shared.functions
    const poll: Poll = { area: key.area, offer, skipped: new Set(), rung: null, wake: null }
    const wake = () => poll.wake?.()
    let invitedAt = -INVITE_EVERY_MS
    gone.addEventListener('abort', wake)
    this.polls.add(poll)
    try {
      for (;;) {
        poll.rung = null
        if (gone.aborted || this.isStopping) return null
        const { given, invited } = await this.take(key, poll, performance.now() - invitedAt >= INVITE_EVERY_MS)
        if (invited !== null) {
          invitedAt = performance.now()
          await this.tellRun(key.area, invited)
        }
        if (given !== null) {
          const call = await this.handOver(key, given)
          if (call === 'again') continue
          if (!gone.aborted) return call
          await this.takeBack(key, call, offer.connection)
          return null
        }
        // what came during the look has woken nobody
        if (poll.rung !== null || gone.aborted || this.isStopping) continue
        const left = until - performance.now()
        if (left <= 0) return null
        await sleep(left, (resolve) => (poll.wake = resolve))
        poll.wake = null
      }
    } finally {
      this.polls.delete(poll)
      if (--shared.polls === 0) ofKey.delete(hash)
      if (ofKey.size === 0) this.offered.delete(key.id)
      gone.removeEventListener('abort', wake)
      // it was woken for something that it has not looked at: another one does
      if (poll.rung !== null) this.ring(poll.rung)
    }
  }

  /** The worker asks whether it may begin, or says that the function still runs. Null: go on. */
  async alive(key: WorkerKey, text: string): Promise<NotWanted | null> {
    const ticket = ticketOf(text)
    if (!ticket) return 'unknown'
    let heard = await this.hear(key, ticket, null)
    // The answer needs a connection to the database of its own, so nobody asks while holding one: many workers that begin at once would
    // take all of them, and wait for one more
    if (typeof heard === 'object' && heard !== null) heard = await this.hear(key, ticket, { isStopped: (await this.deps.stopped({ areaId: key.area, connection: heard.begins })) != null })
    if (typeof heard === 'object') return null
    if (heard !== 'stopped') return heard
    await this.ended(key.area, ticket.id)
    return 'canceled'
  }

  /** Null: it is noted. A call that begins with this connection changes nothing as long as `known` does not say whether a person holds it back. */
  private hear(key: WorkerKey, ticket: Ticket, known: { isStopped: boolean } | null): Promise<NotWanted | 'stopped' | { begins: string } | null> {
    const at = this.deps.clock.now()
    return this.deps.store.inArea(key.area, async (tx) => {
      const call = await holdCall(tx, ticket, key.id, at)
      // it goes on: when it says how it ended, that is what became of the action
      if (call === 'lost') return null
      if (typeof call === 'string') return call
      if (call.isNew && !known) return { begins: call.connection }
      if (call.isNew && known?.isStopped) {
        const error: CallError = { code: HELD_BACK, message: 'A person has stopped this system.', again: true, nothingHappened: true }
        await endCall(tx, ticket, key.id, { at, error })
        await tellWorkers(tx, { by: this.me, ended: [call.id] })
        return 'stopped'
      }
      await hearOfCall(tx, call.id, at)
      await touchWorker(tx, key.id, call.worker, at)
      return null
    }, 'workers.alive')
  }

  /** The call that this worker has begun with, for a file that goes in or out. To ask is a sign of life too. */
  async atWork(key: WorkerKey, text: string): Promise<CallAtWork | { why: NotWanted | 'not_begun' }> {
    const ticket = ticketOf(text)
    if (!ticket) return { why: 'unknown' }
    const at = this.deps.clock.now()
    return this.deps.store.inArea(key.area, async (tx) => {
      const call = await holdCall(tx, ticket, key.id, at)
      if (typeof call === 'string' && call !== 'lost') return { why: call }
      // begun with a word of its own: that is where a stop of a person holds it back
      if (call !== 'lost' && call.isNew) return { why: 'not_begun' }
      const [about, input] = [await aboutCall(tx, ticket.id), await this.inputOf(tx, ticket.id)]
      if (!about || input === null || input === 'unreadable') return { why: 'unknown' }
      if (call !== 'lost') {
        await hearOfCall(tx, ticket.id, at)
        await touchWorker(tx, key.id, call.worker, at)
      }
      const { step, files, run: { workflow, ...run } } = about
      return { scope: { areaId: key.area, runId: about.runId, ...run }, workflow, step, connection: about.connection, input, files }
    }, 'workers.file')
  }

  /** The worker gives the end. The same once more is taken and changes nothing. Null: taken. */
  async result(key: WorkerKey, text: string, said: SaidEnd | GivesBack): Promise<NotWanted | null> {
    const ticket = ticketOf(text)
    if (!ticket) return 'unknown'
    return 'givenBack' in said ? this.giveBack(key, ticket) : this.end(key, ticket, await this.withoutSecrets(key.area, ticket, said))
  }

  private async giveBack(key: WorkerKey, ticket: Ticket): Promise<NotWanted | null> {
    const at = this.deps.clock.now()
    const back = await this.deps.store.inArea(key.area, async (tx) => {
      const back = await returnCall(tx, ticket, key.id, MOST_RETURNS)
      if (typeof back === 'string') return back
      const asked: AskedFor = { area: key.area, ...back.asked }
      if (back.kind === 'back') await tellWorkers(tx, { by: this.me, asked })
      if (back.kind === 'began') {
        const message = asked.kind === 'action' ? 'The worker was stopped while the action ran.' : `The worker was stopped while the function ran, as ${MOST_RETURNS} others before it. It takes longer than its workers are there.`
        await endCall(tx, ticket, key.id, { at, error: { code: 'stopped', message, again: true, nothingHappened: false } })
        await tellWorkers(tx, { by: this.me, ended: [ticket.id] })
      }
      return { kind: back.kind, asked }
    }, 'workers.returned')
    if (typeof back === 'string') return back
    if (back.kind === 'back') this.ring(back.asked)
    if (back.kind === 'began') await this.ended(key.area, ticket.id)
    return null
  }

  private async end(key: WorkerKey, ticket: Ticket, said: SaidEnd): Promise<NotWanted | null> {
    const { store, clock, keys } = this.deps
    const at = clock.now()
    const end = 'output' in said ? { at, seal: (id: string) => sealSecret(keys, place(key.area, id, 'output'), JSON.stringify(said.output)) } : { at, error: said.error }
    const taken = await store.inArea(key.area, async (tx) => {
      const result = await endCall(tx, ticket, key.id, end)
      if (typeof result !== 'string' && result.isNew) await tellWorkers(tx, { by: this.me, ended: [ticket.id] })
      return result
    }, 'workers.result')
    if (typeof taken === 'string') return taken
    if (taken.isNew) await this.ended(key.area, ticket.id)
    return null
  }

  // --- What the Runtime asks ----------------------------------------------------------------------------------------------------

  /** Whether a worker is there that offers this function, now or a moment ago. */
  async isThere(asked: Pick<AskedCall, 'scope' | 'connection' | 'input' | 'outputSchema'> & FunctionName): Promise<boolean> {
    const offered = await this.deps.store.inArea(asked.scope.areaId, (tx) => listOffered(tx, asked, this.thereNow()), 'workers.offered')
    return offered.some((one) => outputFits(one, asked.outputSchema) && inputFits(one, asked.input))
  }

  /** The workers that are there. */
  here(area: string, connection: string | null = null): Promise<WorkerRow[]> {
    return this.deps.store.inArea(area, (tx) => listWorkers(tx, { connection, ...this.thereNow() }), 'workers.list')
  }

  private thereNow(): { now: Date; since: Date } {
    const now = this.deps.clock.now()
    return { now, since: new Date(now.getTime() - this.times.thereMs) }
  }

  /**
   * Puts the call into the queue. Its id; for a question that was asked before, the id of the call that it has. Rejects with `WorkerRefused`
   * when the area has no such connection.
   */
  async ask(asked: AskedCall, { repeatKey, timeoutMs, beginWithinMs }: CallInput): Promise<string> {
    const [row, wanted] = this.rowOf(asked)
    const made = await this.deps.store.inArea(wanted.area, async (tx) => {
      await this.connectionIn(tx, asked.connection)
      const made = await askWorkers(tx, row, { repeatKey, timeoutMs, beginBy: beginWithinMs === null ? null : new Date(row.at.getTime() + beginWithinMs) })
      const isGiven = made.isNew || (await this.sealAnew(tx, made, asked))
      if (isGiven) await tellWorkers(tx, { by: this.me, asked: wanted })
      return { id: made.id, isGiven }
    }, 'workers.ask')
    if (made.isGiven) this.ring(wanted)
    return made.id
  }

  /** A run needs such a worker, and none is there or free. The run hears `workerSignal(id)` as soon as one is. */
  async want(asked: AskedCall): Promise<string> {
    const [row, wanted] = this.rowOf(asked)
    const { id } = await this.deps.store.inArea(wanted.area, async (tx) => {
      const made = await askWorkers(tx, row, null)
      await this.sealAnew(tx, made, asked)
      return made
    }, 'workers.want')
    // one may have come in the moment before this was written
    this.ring(wanted)
    return id
  }

  /** The run knows what it asked: when the key of its question is not here any more, a worker can take the call all the same. */
  private async sealAnew(tx: AreaTx, { id, inputKey }: { id: string; inputKey: string | null }, { input }: AskedCall): Promise<boolean> {
    if (inputKey === null || this.deps.keys.keys.has(inputKey)) return false
    await putInputOfCall(tx, id, sealSecret(this.deps.keys, place(tx.area, id, 'input'), JSON.stringify(input)))
    return true
  }

  private rowOf({ scope: { areaId: area, runId }, input, ...asked }: AskedCall): [NewCall, AskedFor] {
    const id = Bun.randomUUIDv7()
    const sealed = sealSecret(this.deps.keys, place(area, id, 'input'), JSON.stringify(input))
    return [{ ...asked, files: asked.files ?? null, id, runId, input: sealed, at: this.deps.clock.now() }, { area, connection: asked.connection, name: asked.name, version: asked.version, kind: asked.kind }]
  }

  /**
   * How the call ended, or null when it is still open after this time. Rejects when `signal` is aborted, and then the call goes on. With
   * `untilStop`, it does not hold up a program that ends.
   */
  async wait(area: string, id: string, withinMs: number, { signal, untilStop = false }: { signal?: AbortSignal; untilStop?: boolean } = {}): Promise<Ended | null> {
    const until = performance.now() + withinMs
    let isRung = false
    let wakeUp: (() => void) | null = null
    const wake = () => {
      isRung = true
      wakeUp?.()
    }
    const waiting = this.waits.get(id) ?? new Set()
    this.waits.set(id, waiting.add(wake))
    signal?.addEventListener('abort', wake)
    try {
      for (;;) {
        isRung = false
        signal?.throwIfAborted()
        const end = await this.deps.store.inArea(area, (tx) => endOfCall(tx, id), 'workers.end')
        if (end !== 'open') return end === null ? { state: 'unknown', error: GONE } : this.opened(area, id, end)
        if (isRung) continue
        const left = until - performance.now()
        if (left <= 0 || (untilStop && this.isStopping)) return null
        await sleep(left, (resolve) => (wakeUp = resolve))
        wakeUp = null
      }
    } finally {
      waiting.delete(wake)
      if (waiting.size === 0) this.waits.delete(id)
      signal?.removeEventListener('abort', wake)
    }
  }

  /** What became of the call of an action, as far as it is known now. Null: it is not over, or nobody has asked for it here. */
  async became({ areaId, runId }: Pick<RunScope, 'areaId' | 'runId'>, question: string): Promise<Ended | null> {
    const found = await this.deps.store.inArea(areaId, async (tx) => {
      const id = await callOfQuestion(tx, runId, question)
      const end = id && (await endOfCall(tx, id))
      return end && end !== 'open' ? { id: id!, end } : null
    }, 'workers.end')
    return found && this.opened(areaId, found.id, found.end)
  }

  /** From now on, the run waits in the engine for `workerSignal(id)`. False: the call has ended already. */
  sleep(area: string, id: string): Promise<boolean> {
    return this.deps.store.inArea(area, (tx) => awaitSignal(tx, id), 'workers.sleep')
  }

  /** Nobody waits for it any more. True: no worker had begun, so nothing has happened, and nothing will. */
  async withdraw(area: string, id: string, error: CallError): Promise<boolean> {
    const isBack = await this.deps.store.inArea(area, (tx) => withdrawCall(tx, id, { at: this.deps.clock.now(), error, alsoBegun: false }), 'workers.withdraw')
    if (isBack) for (const wake of this.waits.get(id) ?? []) wake()
    return isBack
  }

  /** The same for a function that only reads, and a worker that has begun hears that it can stop. */
  async cancelRead(area: string, id: string): Promise<void> {
    const error: CallError = { code: 'canceled', message: 'Nobody waits for it any more.', again: true, nothingHappened: true }
    await this.deps.store.inArea(area, (tx) => withdrawCall(tx, id, { at: this.deps.clock.now(), error, alsoBegun: true }), 'workers.withdraw')
  }

  /** The answer is where it belongs, and nobody asks for this call again. */
  async forget(area: string, id: string): Promise<void> {
    await this.deps.store.inArea(area, (tx) => deleteWorkerCall(tx, id), 'workers.forget')
  }

  /** What of this area is not over. For somebody who waits until nothing is at work. */
  open(area: string): Promise<OpenCall[]> {
    return this.deps.store.inArea(area, (tx) => listOpenCalls(tx), 'workers.open')
  }

  /** Why none of these functions can take this call, or null. */
  async whyNot(area: string, call: OpenCall, functions: readonly OfferedFunction[]): Promise<string | null> {
    const input = await this.deps.store.inArea(area, (tx) => this.inputOf(tx, call.id), 'workers.open')
    return misfit(call, input === 'unreadable' ? null : input, functions)
  }

  // --- Giving out ---------------------------------------------------------------------------------------------------------------

  private async connectionIn(tx: Parameters<typeof getConnection>[0], name: string) {
    const connection = await getConnection(tx, name)
    if (connection?.kind !== 'worker') throw new WorkerRefused('no_connection', `This area has no connection "${name}" of the kind "worker".`)
    return connection
  }

  /** The oldest call that fits. Without one, a run that waits for such a worker may ask now. */
  private take(key: WorkerKey, { offer, skipped }: Poll, mayInvite: boolean): Promise<{ given: Taken | null; invited: string | null }> {
    const { store, clock } = this.deps
    return store.inArea(key.area, async (tx) => {
      const now = clock.now()
      if (!(await workerKeyHolds(tx, key.id, now))) throw new WorkerRefused('key_ended', 'This access key was taken back or has ended.')
      const { connection, functions } = offer
      const { settings } = await this.connectionIn(tx, connection)
      let after: WaitingCall | null = null
      do {
        const page: WaitingCall[] = await listWaiting(tx, 'waiting', { connection, functions, now, after, limit: PAGE })
        for (const call of page) {
          if (skipped.has(call.id)) continue
          const input = await this.fits(tx, call, functions)
          if (input === 'unreadable') continue
          if (input === 'no') {
            skipped.add(call.id)
            // another worker may be of the version that fits
            this.ring({ area: key.area, connection, name: call.name, version: call.version, kind: call.kind }, 1, (other) => !other.skipped.has(call.id))
            continue
          }
          const ticket = ticketFor(call.id)
          const row = await giveCall(tx, call.id, { ticket, keyId: key.id, worker: offer.worker, at: now })
          if (!row) continue
          const { name, version, kind } = call
          const system = systemOf(settings)
          return { given: { ticket, name, version, kind, input, ...(system !== null && { system }), key: row.repeatKey, attempt: row.times + 1, timeoutMs: row.timeoutMs, runId: row.runId, step: row.step, wants: secretsOf(settings, name).map((secret) => ({ secret, row: workerSecretName(connection, secret) })) }, invited: null }
        }
        after = page.length === PAGE ? page.at(-1)! : null
      } while (after !== null)
      if (mayInvite) {
        for (const call of await listWaiting(tx, 'wanted', { connection, functions, now, after: null, limit: PAGE })) {
          if (skipped.has(call.id)) continue
          // one that does not open here is asked once more by its run, which knows what it wants
          if ((await this.fits(tx, call, functions)) === 'no') skipped.add(call.id)
          else if (await inviteRun(tx, call.id, now)) return { given: null, invited: call.id }
        }
      }
      return { given: null, invited: null }
    }, 'workers.next')
  }

  /** The input of a call that one of these functions can take. */
  private async fits(tx: AreaTx, call: WaitingCall, functions: readonly OfferedFunction[]): Promise<JsonObject | 'no' | 'unreadable'> {
    const input = await this.inputOf(tx, call.id)
    if (input === 'unreadable') return input
    return input !== null && functions.some((offered) => offers(offered, call) && outputFits(offered, call.outputSchema) && inputFits(offered, input)) ? input : 'no'
  }

  /** `unreadable`: its key is not here, or its bytes were changed. No worker gets it from this program then, and the other calls go on. */
  private async inputOf(tx: AreaTx, id: string): Promise<JsonObject | null | 'unreadable'> {
    const sealed = await inputOfCall(tx, id)
    try {
      return sealed && (JSON.parse(openSecret(this.deps.keys, place(tx.area, id, 'input'), sealed)) as JsonObject)
    } catch (error) {
      if (!(error instanceof SecretUnreadable)) throw error
      // each worker that asks comes by here
      if (!this.unreadable.has(id)) this.deps.log.warn('worker_call_unreadable', { area: tx.area, call: id, ...(error.keyId === undefined ? {} : { key: error.keyId }) })
      if (this.unreadable.size >= 1_000) this.unreadable.clear()
      this.unreadable.add(id)
      return 'unreadable'
    }
  }

  /** Adds the secrets of the function. Without one of them it cannot run, and nothing has happened. */
  private async handOver(key: WorkerKey, { wants, ...call }: Taken): Promise<GivenCall | 'again'> {
    try {
      const secrets = Object.fromEntries(await Promise.all(wants.map(async ({ secret, row }) => [secret, await this.deps.secretOf(key.area, row)] as const)))
      return wants.length === 0 || (await this.keepSecrets(key.area, ticketOf(call.ticket)!, Object.values(secrets))) ? { ...call, secrets } : 'again'
    } catch (error) {
      if (!(error instanceof SecretUnreadable)) throw error
      await this.end(key, ticketOf(call.ticket)!, { error: { code: 'no_secret', message: 'A secret that the settings give to this function cannot be read. The operators know why.', again: true, nothingHappened: true } })
      return 'again'
    }
  }

  /** What a worker got stays known until the end of its call: by then somebody may have changed it, or its place may not answer. */
  private keepSecrets(area: string, ticket: Ticket, values: string[]): Promise<boolean> {
    const sealed = sealSecret(this.deps.keys, place(area, ticket.id, 'secrets'), JSON.stringify(values))
    return this.deps.store.inArea(area, (tx) => keepCallSecrets(tx, ticket, sealed), 'workers.next')
  }

  /** A function can give its secrets back, for example in the words of an error. What a run gets, and people read, holds none of them. */
  private async withoutSecrets(area: string, ticket: Ticket, said: SaidEnd): Promise<SaidEnd> {
    const sealed = await this.deps.store.inArea(area, (tx) => secretsOfCall(tx, ticket), 'workers.result')
    let clean: (text: string) => string
    try {
      clean = secretCleaner(sealed ? (JSON.parse(openSecret(this.deps.keys, place(area, ticket.id, 'secrets'), sealed)) as string[]) : [])
    } catch (error) {
      if (keyNotHere(error)?.isLost !== true) throw error
      return { error: keyLost(error as SecretUnreadable) }
    }
    if ('output' in said) return sealed ? { output: await inTurns(valueCleaned(said.output, clean), new Turns()) } : said
    const { code, message, ...more } = said.error
    return { error: { ...more, code: OUR_CODES.has(code) ? 'failed' : code, message: clean(message) } }
  }

  private async takeBack(key: WorkerKey, { ticket, name, version, kind }: GivenCall, connection: string): Promise<void> {
    const asked: AskedFor = { area: key.area, connection, name, version, kind }
    const isBack = await this.deps.store.inArea(key.area, async (tx) => {
      const back = await takeCallBack(tx, ticketOf(ticket)!)
      if (back) await tellWorkers(tx, { by: this.me, asked })
      return back
    }, 'workers.back')
    if (isBack) this.ring(asked)
  }

  // --- Waking who waits ---------------------------------------------------------------------------------------------------------

  /** Wakes as many workers as there is work, those first that waited longest since their last look. */
  private ring(asked: AskedFor, count = 1, mayTake: (poll: Poll) => boolean = () => true): void {
    for (const poll of [...this.polls]) {
      if (count === 0) return
      if (poll.rung !== null || poll.area !== asked.area || poll.offer.connection !== asked.connection || !poll.offer.functions.some((offered) => offers(offered, asked)) || !mayTake(poll)) continue
      count--
      poll.rung = asked
      this.polls.delete(poll)
      this.polls.add(poll)
      poll.wake?.()
    }
  }

  private heard(message: unknown): void {
    const { by, asked, ended } = message as { by?: string; asked?: AskedFor; ended?: string[] }
    if (by === this.me) return
    if (asked) this.ring(asked)
    for (const id of ended ?? []) this.wakeWaiting(id)
  }

  private wakeWaiting(id: string): void {
    for (const wake of this.waits.get(id) ?? []) wake()
  }

  /** What a message did not say, because it was lost or nobody can listen here. */
  private async look(): Promise<void> {
    if (this.polls.size === 0 && this.waits.size === 0) return
    const { asked, ended } = await this.deps.store.asAdministrator(async (tx) => ({
      asked: this.polls.size === 0 ? [] : await listAskedFor(tx, this.deps.clock.now()),
      ended: this.waits.size === 0 ? [] : await endedCalls(tx, [...this.waits.keys()]),
    }), 'workers.look')
    for (const { count, ...one } of asked) this.ring(one, count)
    for (const id of ended) this.wakeWaiting(id)
  }

  // --- The clockwork --------------------------------------------------------------------------------------------------------------

  private async goRound(): Promise<void> {
    const { signal } = this.closing
    // One listener for all rounds: one for each would stay until the program ends
    let wake: (() => void) | null = null
    signal.addEventListener('abort', () => wake?.(), { once: true })
    while (!signal.aborted) {
      try {
        await this.round()
      } catch (error) {
        this.judgesFrom = null
        this.deps.log.warn('workers.round_failed', { error: errorName(error) })
      }
      if (!signal.aborted) await sleep(this.times.roundMs, (resolve) => (wake = resolve))
    }
  }

  /** Does what is due now. Several programs may do it at once. */
  async round(): Promise<void> {
    const { store, clock } = this.deps
    const now = clock.now()
    const at = now.getTime()
    const before = (ms: number): Date => new Date(at - ms)
    const { givenMs, silentMs, graceMs, troubleMs, keepCallsMs, keepWorkersMs } = this.times
    // workers could not speak while this program or its database was away, and say so again after a pause
    this.judgesFrom ??= at + silentMs + givenMs
    const lost = at < this.judgesFrom ? null : { silentBefore: before(silentMs), graceMs, mostTimes: MOST_TIMES }
    const { ended, again } = await store.asAdministrator(async (tx) => {
      const result = await lookAfterCalls(tx, { now, givenBefore: before(givenMs), lostKeys: this.deps.keys.lost ?? [], lost })
      for (let i = 0; i < result.ended.length; i += 100) await tellAllWorkers(tx, { by: this.me, ended: result.ended.slice(i, i + 100) })
      for (const asked of result.again) await tellAllWorkers(tx, { by: this.me, asked })
      return result
    }, 'workers.round')
    for (const id of ended) this.wakeWaiting(id)
    for (const asked of again) this.ring(asked)
    for (const { area, id } of await store.asAdministrator((tx) => listDueSignals(tx), 'workers.signals')) await this.tellRun(area, id)
    for (const area of await store.asAdministrator((tx) => areasWithUnanswered(tx, before(troubleMs)), 'workers.unanswered')) await this.tellOperators(area, before(troubleMs), now)
    if (at - this.cleanedAt < CLEAN_EVERY_MS) return
    await store.asAdministrator(async (tx) => {
      await deleteOldWorkerRows(tx, { calls: before(keepCallsMs), workers: before(keepWorkersMs) })
      await endWorkerTroubles(tx)
    }, 'workers.clean')
    this.cleanedAt = at
  }

  private async ended(area: string, id: string): Promise<void> {
    this.wakeWaiting(id)
    await this.tellRun(area, id)
  }

  /** Tells the run that this has ended, when it waits for that in the engine. What fails is done again by the next round: the engine knows a signal by its id. */
  private async tellRun(area: string, id: string): Promise<void> {
    const { store, engine, log } = this.deps
    try {
      const runId = await store.inArea(area, (tx) => runToTell(tx, id), 'workers.signal')
      if (runId === null) return
      const name = workerSignal(id)
      await engine.signal({ runId, name, signalId: name, value: null }).catch((error: unknown) => {
        // a run that no engine knows, such as one of a test, has nobody to tell
        if (!(error instanceof Error) || error.name !== 'UnknownRun') throw error
      })
      await store.inArea(area, (tx) => endCallSignal(tx, id), 'workers.signal')
    } catch (error) {
      log.warn('workers.signal_failed', { call: id, error: errorName(error) })
    }
  }

  private async tellOperators(area: string, before: Date, now: Date): Promise<void> {
    const here = await this.here(area)
    await this.deps.store.inArea(area, async (tx) => {
      for (const late of await takeUnanswered(tx, before, now)) {
        const input = await this.inputOf(tx, late.id)
        const { connection, name, version, kind, runs, since } = late
        await addTrouble(tx, {
          code: 'worker.missing',
          about: { connection, function: name, version },
          message: `No worker takes the ${kind === 'read' ? 'function' : 'action'} "${name}" in the version "${version}" of the connection "${connection}". ${runs === 1 ? 'A run waits' : `${runs} runs wait`} for it since ${since.toISOString()}. ${input === 'unreadable' ? 'What it is asked cannot be read, because its key is not in the settings of this program or its bytes were changed in the database. The log says more.' : whyNobody(late, input, here.filter((worker) => worker.connection === connection), await listOffered(tx, late, this.thereNow()))}`,
          at: now,
        })
      }
    }, 'workers.trouble')
  }

  private opened(area: string, id: string, { state, output, error, at }: CallEnd): Ended {
    if (state !== 'done') return { state, error: error ?? GONE }
    try {
      return { state, at, output: JSON.parse(openSecret(this.deps.keys, place(area, id, 'output'), output!)) as Json }
    } catch (error) {
      // it was done, and nobody can say with what result
      if (keyNotHere(error)?.isLost !== true) throw error
      return { state: 'unknown', error: keyLost(error as SecretUnreadable) }
    }
  }
}

const keyLost = ({ keyId }: SecretUnreadable): CallError => ({ code: 'key_lost', message: `What the function gave back is encrypted with the key "${keyId}" of the Runtime, and nobody has that any more.`, again: false, nothingHappened: false })

/** Why nobody takes a call, for the person who looks after the workers. */
export function whyNobody(call: Pick<Unanswered, 'name' | 'version' | 'kind' | 'outputSchema'>, input: JsonObject | null, here: readonly WorkerRow[], offered: readonly OfferedFunction[]): string {
  if (here.length === 0) return 'No worker of this connection is there. Start one, or look into what it wrote.'
  const names = here.slice(0, 5).map(({ name }) => `"${name}"`).join(', ') + (here.length > 5 ? ` and ${here.length - 5} more` : '')
  return misfit(call, input, here.flatMap(({ functions }) => functions), { shapes: offered, who: `The workers that are there (${names})` }) ?? `The workers that offer it (${names}) had no free place, or do not begin what they get. Start more of them, or look into what they wrote.`
}

/** Waits so long, or until what `onWake` gets is called. */
async function sleep(ms: number, onWake: (wake: () => void) => void): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  await new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms)
    onWake(resolve)
  })
  clearTimeout(timer)
}
