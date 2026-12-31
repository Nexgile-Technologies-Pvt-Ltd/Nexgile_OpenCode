/**
 * The action workers of the tests (ADK-4). They ask here for work as they ask a Runtime (docs/agents/worker-protocol.md): one address and one
 * key, from the first test to the last, whichever areas come and go meanwhile. No other worker is ever asked, since none has this key.
 *
 * In each area somebody stands in for them (`RoomWorkers`): takes a call there, as a worker of this area does, and hands it to one that waits
 * here. So a run meets the same rules as in production, and one worker does the work of all tests.
 */
import { timingSafeEqual } from 'node:crypto'
import type { AreaTx, OfferedFunction, OpenCall } from '@nexgile/agent-runtime/store'
import { addAccessKey, sha256 } from '@nexgile/agent-runtime/store'
import { CannotTest } from '@nexgile/agent-runtime/evals'
import { callIdOf, type GivenCall, type GivesBack, misfit, type NeededFunction, type Offer, offers, type SaidEnd, type WorkerExchange, type WorkerFiles, type WorkerKey, WorkerRefused, type WorkerTimes } from '@nexgile/agent-runtime/workers'
import { KEY_START, type KeyCaller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { requestHandler } from '../http/handler.ts'
import { type Route, RouteTable } from '../http/routes.ts'
import type { Log } from '../log.ts'
import { nextCall, workerRoutes } from '../routes/worker.ts'
import type { Runtime } from '../runtime.ts'
import { type Settings, SettingsError } from '../settings.ts'
import { VERSION } from '../version.ts'

/** The Runtime takes a worker for lost later than `SILENT_MS`: before it does, the test has said that the worker is away. */
export const TIMES_IN_TESTS: Partial<WorkerTimes> = { silentMs: 60_000, roundMs: 1_000 }
/** So long the first worker of a connection may take to come. */
const COMES_WITHIN_MS = 60_000
/** Between two requests of a worker that has no call. */
const BETWEEN_MS = 5_000
/** So long it may take to begin. Then the area gives the call to another one. */
const NOT_BEGUN_MS = 10_000
/** A worker that runs a function says every 10 seconds that it lives. */
const SILENT_MS = 30_000
/** So long a call waits here for a worker with a free place. Then the area has it again, and it waits there. */
const HOLD_MS = 5_000
const WAIT_MS = 25_000
const DAY = 86_400_000

interface Waiting {
  offer: Offer
  take(call: GivenCall): void
}

/** One worker that has come. */
interface Here {
  name: string
  connection: string
  functions: OfferedFunction[]
  /** Its requests for work that wait. */
  waiting: Set<Waiting>
  /** The calls that it has, by their tickets. `hasBegun`: it has said so. */
  calls: Map<string, { givenAt: number; hasBegun: boolean }>
  heardAt: number
  /** When it hung up. One that starts again is back in a moment. */
  leftAt: number
}

interface Given {
  room: RoomWorkers
  key: WorkerKey
  worker: Here
}

/** A call of an area, for the next worker with a free place. */
interface Held {
  connection: string
  call: GivenCall
  give(worker: Here): void
}

export interface TestWorkersOptions {
  settings: Pick<Settings, 'address' | 'listen' | 'development' | 'areas'>
  log: Log
  /** Whoever waits for a worker stops waiting. */
  signal?: AbortSignal
  comesWithinMs?: number
  betweenMs?: number
  silentMs?: number
}

export class TestWorkers {
  /** Where they come to. */
  readonly address: string
  private readonly server: ReturnType<typeof Bun.serve>
  /** By the connection and the name. */
  private readonly workers = new Map<string, Here>()
  private readonly held = new Set<Held>()
  private readonly given = new Map<string, Given>()
  private readonly rooms = new Set<RoomWorkers>()
  private readonly beganAt = performance.now()
  /** Settles when a worker comes that was not here, or offers something else. */
  private changed = Promise.withResolvers<void>()
  private readonly signal: AbortSignal | undefined
  private readonly comesWithinMs: number
  private readonly betweenMs: number
  private readonly silentMs: number

  /** Null: no connection of these settings leads to a worker for tests. */
  static open(options: TestWorkersOptions): TestWorkers | null {
    const { development, areas } = options.settings
    const [one] = areas.flatMap(({ connections }) => connections.filter(({ kind, test }) => kind === 'worker' && test !== undefined))
    if (!one) return null
    if (!development?.workerKey) throw new SettingsError([{ field: 'development.workerKey', message: `is missing: with this key the worker of the connection "${one.name}" comes to the tests` }])
    return new TestWorkers(options, development.workerKey)
  }

  private constructor({ settings: { address, listen }, log, signal, comesWithinMs = COMES_WITHIN_MS, betweenMs = BETWEEN_MS, silentMs = SILENT_MS }: TestWorkersOptions, key: string) {
    this.signal = signal
    this.comesWithinMs = comesWithinMs
    this.betweenMs = betweenMs
    this.silentMs = silentMs
    // the routes of a worker, as every Runtime has them, and nothing else. One worker comes for all areas, so its key names none
    const routes = workerRoutes.filter(({ who }) => who.kind === 'worker').map((route): Route => (route.id === 'worker.next' ? { ...route, handle: ({ body, request }) => nextCall(this, IN_NO_AREA, body as Parameters<typeof nextCall>[2], request.signal) } : route))
    // they ask it for nothing beside this. No class of a case hides anything from them: they ask in no area
    const runtime = { settings: { address: { ...address, path: '' } }, stopping: false, version: VERSION, log, classes: { hiddenFrom: () => [] }, workers: this, workerFiles: this } as unknown as Runtime
    const answer = requestHandler(runtime, new RouteTable(routes), async (request) => callerWith(key, request))
    try {
      this.server = Bun.serve({ hostname: listen.host, port: listen.port, reusePort: false, development: false, idleTimeout: 60, fetch: answer })
    } catch (err) {
      const { code } = err as { code?: unknown }
      throw new SettingsError([{ field: 'listen', message: code === 'EADDRINUSE' ? `the port ${listen.port} is taken by another program` : `the program cannot listen there (${String(code ?? 'unknown error')})` }])
    }
    this.address = `http://${listen.host.includes(':') ? `[${listen.host}]` : listen.host}:${this.server.port}`
    log.info('waits_for_workers', { address: this.address })
  }

  async close(): Promise<void> {
    await this.server.stop(true)
  }

  // --- The three requests of a worker ----------------------------------------------------------------------------------------

  async next(_: WorkerKey, offer: Offer, gone: AbortSignal): Promise<GivenCall | null> {
    const worker = this.note(offer)
    for (const held of this.held) {
      if (held.connection !== offer.connection || !isOffered(offer.functions, held.call)) continue
      held.give(worker)
      return held.call
    }
    const { promise, resolve } = Promise.withResolvers<GivenCall | null>()
    const waiting: Waiting = { offer, take: resolve }
    const leave = () => resolve(null)
    const timer = setTimeout(leave, offer.waitMs)
    gone.addEventListener('abort', leave, { once: true })
    if (gone.aborted) leave()
    worker.waiting.add(waiting)
    try {
      return await promise
    } finally {
      clearTimeout(timer)
      gone.removeEventListener('abort', leave)
      worker.waiting.delete(waiting)
      // one that hung up may have ended
      worker[gone.aborted ? 'leftAt' : 'heardAt'] = performance.now()
    }
  }

  async alive(_: WorkerKey, ticket: string): ReturnType<WorkerExchange['alive']> {
    const given = this.given.get(ticket)
    if (!given) return 'unknown'
    given.worker.heardAt = performance.now()
    const call = given.worker.calls.get(ticket)
    if (call) call.hasBegun = true
    const why = await given.room.exchange.alive(given.key, ticket)
    if (why !== null) given.worker.calls.delete(ticket)
    return why
  }

  async result(_: WorkerKey, ticket: string, said: SaidEnd | GivesBack): ReturnType<WorkerExchange['result']> {
    const given = this.given.get(ticket)
    if (!given) return 'unknown'
    given.worker.heardAt = performance.now()
    const why = await given.room.exchange.result(given.key, ticket, said)
    given.worker.calls.delete(ticket)
    return why
  }

  /** The files of a call are those of the area that has the call. */
  async give(_: WorkerKey, ticket: string, id: string, signal: AbortSignal): ReturnType<WorkerFiles['give']> {
    const given = this.heardOf(ticket)
    return given ? given.room.files.give(given.key, ticket, id, signal) : { why: 'unknown' }
  }

  async take(_: WorkerKey, ticket: string, about: Parameters<WorkerFiles['take']>[2], bytes: AsyncIterable<Uint8Array>): ReturnType<WorkerFiles['take']> {
    const given = this.heardOf(ticket)
    return given ? given.room.files.take(given.key, ticket, about, bytes) : { why: 'unknown' }
  }

  private heardOf(ticket: string): Given | undefined {
    const given = this.given.get(ticket)
    if (given) given.worker.heardAt = performance.now()
    return given
  }

  // --- Who is here ------------------------------------------------------------------------------------------------------------

  private note({ worker: name, connection, functions }: Offer): Here {
    const id = JSON.stringify([connection, name])
    const known = this.workers.get(id)
    const isNew = !known || !this.isHere(known) || !Bun.deepEquals(known.functions, functions)
    const worker: Here = known ?? { name, connection, functions, waiting: new Set(), calls: new Map(), heardAt: 0, leftAt: 0 }
    Object.assign(worker, { functions, heardAt: performance.now() })
    this.workers.set(id, worker)
    if (isNew) {
      for (const room of this.rooms) room.again()
      this.changed.resolve()
      this.changed = Promise.withResolvers()
    }
    return worker
  }

  isHere({ waiting, calls, heardAt }: Here): boolean {
    const now = performance.now()
    // a call that crossed its end on the way was never begun, and the area gives it to the next one
    const isAtWork = [...calls.values()].some(({ hasBegun, givenAt }) => hasBegun || now - givenAt < NOT_BEGUN_MS)
    return waiting.size > 0 || now - heardAt < (isAtWork ? this.silentMs : this.betweenMs)
  }

  /** So long one that hung up a moment ago may be back. */
  private backUntil(connection: string): number {
    return Math.max(...[...this.workers.values()].filter((one) => one.connection === connection).map(({ heardAt, leftAt }) => Math.max(heardAt, leftAt))) + this.betweenMs
  }

  /** Whether everybody is here who can be expected. */
  isComplete(connection: string): boolean {
    return [...this.workers.values()].every((one) => one.connection !== connection || this.isHere(one)) || this.backUntil(connection) <= performance.now()
  }

  /** What the workers of a connection that are here can do. */
  offered(connection: string): OfferedFunction[] {
    return [...this.workers.values()].filter((one) => one.connection === connection && this.isHere(one)).flatMap(({ functions }) => functions)
  }

  /** Until a worker comes, or for so long. */
  async somebodyComes(withinMs: number, signal?: AbortSignal): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>()
    const end = () => resolve()
    const timer = setTimeout(end, withinMs)
    signal?.addEventListener('abort', end, { once: true })
    if (signal?.aborted) end()
    await Promise.race([this.changed.promise, promise])
    clearTimeout(timer)
    signal?.removeEventListener('abort', end)
  }

  /** Waits until all of these functions are offered. Rejects when nobody comes who does. */
  async ready(needs: readonly NeededFunction[]): Promise<void> {
    for (;;) {
      this.signal?.throwIfAborted()
      const lacks = needs.map((need) => this.whyNot(need)).filter((one) => one !== null)
      if (lacks.length === 0) return
      const until = Math.max(...lacks.map(({ until }) => until))
      if (until <= performance.now()) throw new CannotTest(lacks[0]!.code, lacks[0]!.why)
      await this.somebodyComes(Math.min(until - performance.now(), 1_000), this.signal)
    }
  }

  /** `until`: so long it may still come. */
  private whyNot(need: NeededFunction): { code: string; why: string; until: number } | null {
    const { connection, name, version } = need
    const hasCome = [...this.workers.values()].some((one) => one.connection === connection)
    const offered = this.offered(connection)
    if (offered.length > 0) {
      const why = misfit(need, null, offered)
      // another one can offer it, and be a moment later
      return why === null ? null : { code: 'worker_differs', why: `The test needs the function "${name}" in the version "${version}" of the connection "${connection}". ${why}`, until: this.backUntil(connection) }
    }
    return { code: 'worker_away', why: this.whyGone(connection), until: hasCome ? this.backUntil(connection) : this.beganAt + this.comesWithinMs }
  }

  whyGone(connection: string): string {
    const all = [...this.workers.values()].filter((one) => one.connection === connection)
    if (all.length === 0) return `No worker of the connection "${connection}" has come to ${this.address}. Look into what it wrote.`
    return `The worker of the connection "${connection}" (${all.map(({ name }) => `"${name}"`).join(', ')}) does not ask for work any more. Look into what it wrote.`
  }

  // --- The rooms ----------------------------------------------------------------------------------------------------------------

  enter(room: RoomWorkers): void {
    this.rooms.add(room)
  }
  leave(room: RoomWorkers): void {
    this.rooms.delete(room)
    for (const [ticket, { worker, room: of }] of this.given) {
      if (of !== room) continue
      this.given.delete(ticket)
      worker.calls.delete(ticket)
    }
  }

  /** The time of the areas has jumped: a worker that was there a moment ago was there yesterday now. */
  timeWentOn(): void {
    for (const room of this.rooms) room.again()
  }

  /** Gives a call to a worker that waits here, or to the next one that comes. False: none had a place for a while. */
  hand(room: RoomWorkers, key: WorkerKey, connection: string, call: GivenCall, signal: AbortSignal): Promise<boolean> {
    const give = (worker: Here) => {
      this.given.set(call.ticket, { room, key, worker })
      worker.calls.set(call.ticket, { givenAt: performance.now(), hasBegun: false })
    }
    const [free] = [...this.workers.values()]
      .filter((one) => one.connection === connection)
      .flatMap((worker) => [...worker.waiting].filter(({ offer }) => isOffered(offer.functions, call)).map((waiting) => ({ worker, waiting })))
      .sort((a, b) => a.worker.calls.size - b.worker.calls.size)
    if (free) {
      free.worker.waiting.delete(free.waiting)
      give(free.worker)
      free.waiting.take(call)
      return Promise.resolve(true)
    }
    return new Promise((resolve) => {
      const end = (isTaken: boolean) => {
        clearTimeout(timer)
        signal.removeEventListener('abort', nobody)
        this.held.delete(held)
        resolve(isTaken)
      }
      const nobody = () => end(false)
      const held: Held = { connection, call, give: (worker) => (give(worker), end(true)) }
      const timer = setTimeout(nobody, HOLD_MS)
      signal.addEventListener('abort', nobody, { once: true })
      this.held.add(held)
      if (signal.aborted) nobody()
    })
  }

  /** The calls of a room that a worker has. `isLost`: it began, and has disappeared. */
  givenIn(room: RoomWorkers): Array<{ ticket: string; key: WorkerKey; worker: string; isLost: boolean }> {
    return [...this.given].flatMap(([ticket, { room: of, key, worker }]) => {
      const call = of === room ? worker.calls.get(ticket) : undefined
      return call ? [{ ticket, key, worker: worker.name, isLost: call.hasBegun && !this.isHere(worker) }] : []
    })
  }
}

export interface RoomWorkersParts {
  areaId: string
  exchange: WorkerExchange
  /** Of the calls of this area. */
  files: Pick<WorkerFiles, 'give' | 'take'>
  /** The functions that the package of the room names. */
  needs: readonly NeededFunction[]
  now(): Date
  inArea<T>(work: (tx: AreaTx) => Promise<T>): Promise<T>
  /** Who makes the keys of the area. */
  madeBy: string
}

/** Stands in for the workers in the area of one test. */
export class RoomWorkers {
  private readonly closing = new AbortController()
  private round = new AbortController()
  private readonly atWork: Promise<void>[]
  /** Calls that a worker here can take. */
  private readonly fitting = new Set<string>()
  private failure: { error: unknown } | null = null

  constructor(
    private readonly all: TestWorkers,
    private readonly parts: RoomWorkersParts,
  ) {
    all.enter(this)
    this.atWork = [...new Set(parts.needs.map(({ connection }) => connection))].map((connection) =>
      this.standIn(connection).catch((error: unknown) => {
        if (!this.closing.signal.aborted) this.failure ??= { error }
      }),
    )
  }

  get exchange(): WorkerExchange {
    return this.parts.exchange
  }
  get files(): RoomWorkersParts['files'] {
    return this.parts.files
  }

  /** Asks anew for work: at another time, or for a worker that offers something else. */
  again(): void {
    this.fitting.clear()
    this.round.abort()
    this.round = new AbortController()
  }

  private async standIn(connection: string): Promise<void> {
    const { signal } = this.closing
    let key: WorkerKey | null = null
    while (!signal.aborted) {
      const functions = this.all.offered(connection)
      if (functions.length === 0) {
        await this.all.somebodyComes(BETWEEN_MS, signal)
        continue
      }
      const { round } = this
      try {
        key ??= await this.newKey(connection)
        const call = await this.exchange.next(key, { worker: STAND_IN, connection, functions, waitMs: WAIT_MS }, AbortSignal.any([round.signal, signal]))
        if (call && !(await this.all.hand(this, key, connection, call, signal))) await this.exchange.result(key, call.ticket, { givenBack: true })
      } catch (error) {
        // the time of the test went on for longer than a key holds
        if (!(error instanceof WorkerRefused) || error.code !== 'key_ended') throw error
        key = null
      }
    }
  }

  private async newKey(connection: string): Promise<WorkerKey> {
    const { areaId, needs, now, inArea, madeBy } = this.parts
    const id = crypto.randomUUID()
    const at = now()
    const functions = [...new Set(needs.filter((one) => one.connection === connection).map(({ name }) => name))]
    // nobody knows the key itself: this program alone asks with its id
    await inArea((tx) => addAccessKey(tx, { id, name: connection, hash: sha256(crypto.randomUUID()), start: KEY_START, role: 'worker', worker: { connection, functions }, by: madeBy, at, endsAt: new Date(at.getTime() + 365 * DAY) }))
    return { id, area: areaId }
  }

  /** Rejects when one of these calls will not go on: its worker has disappeared, or none that is here can take it. */
  async assertGoOn(calls: readonly OpenCall[]): Promise<void> {
    if (this.failure) throw this.failure.error
    const lost = new Map(this.all.givenIn(this).flatMap(({ ticket, worker, isLost }) => (isLost ? [[callIdOf(ticket), worker] as const] : [])))
    for (const call of calls) {
      const { id, connection, name, version, state } = call
      const worker = lost.get(id)
      if (worker !== undefined && (state === 'given' || state === 'begun')) throw new CannotTest('worker_away', `The worker "${worker}" disappeared while its function "${name}" ran. Look into what it wrote.`)
      if (state !== 'waiting' && state !== 'wanted') continue
      const offered = this.all.offered(connection)
      if (offered.length === 0) this.assertHere(connection)
      else if (!this.fitting.has(id)) {
        const why = await this.exchange.whyNot(this.parts.areaId, call, offered)
        if (why === null) this.fitting.add(id)
        else if (this.all.isComplete(connection)) throw new CannotTest('worker_differs', `No worker takes the function "${name}" in the version "${version}" of the connection "${connection}". ${why}`)
      }
    }
  }

  /** Rejects when no worker of this connection is here, and none can be expected. */
  assertHere(connection: string): void {
    if (this.all.offered(connection).length === 0 && this.all.isComplete(connection)) throw new CannotTest('worker_away', this.all.whyGone(connection))
  }

  /** After the runs of the area have ended. */
  async close(): Promise<void> {
    this.closing.abort()
    const given = this.all.givenIn(this)
    this.all.leave(this)
    await Promise.all(this.atWork)
    // whoever still waits for one of them, such as the look at what became of an action, need not
    for (const { ticket, key } of given) await this.exchange.result(key, ticket, { error: { ...OVER, again: false, nothingHappened: false } })
    for (const { id, state } of await this.exchange.open(this.parts.areaId)) if (state === 'waiting' || state === 'given') await this.exchange.withdraw(this.parts.areaId, id, { ...OVER, again: true, nothingHappened: true })
  }
}

const OVER = { code: 'canceled', message: 'The test is over.' }
/** The name of whoever stands in, among the workers of the area. */
const STAND_IN = 'tests'
const IN_NO_AREA: WorkerKey = { id: 'tests', area: '' }

const isOffered = (functions: readonly OfferedFunction[], call: GivenCall): boolean => functions.some((offered) => offers(offered, call))

function callerWith(key: string, request: Request): KeyCaller {
  const sent = /^Bearer +(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1] ?? ''
  if (!timingSafeEqual(Buffer.from(sha256(sent)), Buffer.from(sha256(key)))) throw new HttpError('not_signed_in', 'This is not the key of the worker for these tests.', { headers: { 'www-authenticate': 'Bearer' } })
  return { kind: 'access_key', id: IN_NO_AREA.id, name: 'Tests', area: IN_NO_AREA.area, role: 'worker', worker: null, agent: null, memory: null, guard: null, program: null, madeBy: 'tests' }
}
