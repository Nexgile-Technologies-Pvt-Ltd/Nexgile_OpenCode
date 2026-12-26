/** The exchange on a PostgreSQL of this machine, with workers that a test plays by hand. The clock jumps, and `round` is called by the test. */
import { SQL } from 'bun'
import { expect } from 'bun:test'
import type { Json, JsonObject } from '../../contracts/index.ts'
import type { RuntimeKeys } from '../../record/index.ts'
import { SecretUnreadable } from '../../secrets/index.ts'
import { addAccessKey, addRun, getRun, putConnection, revokeAccessKey, type OfferedFunction, type Store, StoreError, takeCase } from '../../store/index.ts'
import { addTestRelease, createTestStore, type TestStore } from '../../store/testing/index.ts'
import { type AskedCall, type CallInput, type GivenCall, type SaidEnd, WorkerExchange, type WorkerKey, type WorkerTimes } from '../index.ts'

const DAY = 86_400_000
export const KEYS: RuntimeKeys = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(5)]]) }
export const TAX: OfferedFunction = { name: 'computeTax', version: '1.2', kind: 'read' }
export const BOOK: OfferedFunction = { name: 'book', version: '1', kind: 'action' }

export class WorkersWorld {
  private ahead = 0
  readonly clock = { now: () => new Date(Date.now() + this.ahead) }
  readonly signals: Array<{ runId: string; name: string }> = []
  readonly warnings: string[] = []
  readonly secrets = new Map<string, string>()
  /** The connections that a person has stopped. */
  readonly stopped = new Set<string>()
  engineIsAway = false
  /** What happens while a worker waits for the secrets of its call. */
  whileReading: () => Promise<unknown> = async () => {}
  private readonly exchanges: WorkerExchange[] = []
  private runs = 0
  private releaseId = ''

  private constructor(
    readonly t: TestStore,
    readonly sql: SQL,
    /** The one that a test means when it names none. */
    readonly connection = 'prices',
  ) {}

  static async open(): Promise<WorkersWorld> {
    const t = await createTestStore({ connections: 20, acquireTimeoutMs: 60_000 })
    const world = new WorkersWorld(t, new SQL(t.ownerUrl, { max: 2 }))
    world.releaseId = await addTestRelease(t.store, 'finance')
    await addTestRelease(t.store, 'sales')
    for (const area of ['finance', 'sales']) await world.connect(area, 'prices')
    return world
  }

  /** On the database of another world, which then drops it. */
  static async on(t: TestStore, connection = 'prices'): Promise<WorkersWorld> {
    const world = new WorkersWorld(t, new SQL(t.ownerUrl, { max: 2 }), connection)
    await world.connect('finance', connection)
    return world
  }

  get store(): Store {
    return this.t.store
  }

  connect(area: string, name: string, functions?: Record<string, { secrets: string[] }>): Promise<void> {
    return this.store.inArea(area, (tx) => putConnection(tx, { name, kind: 'worker', settings: functions ? { functions } : {}, by: 'test', at: this.clock.now() }))
  }

  /** One program of the Runtime. */
  exchange(times: Partial<WorkerTimes> = {}, databaseUrl = this.t.ownerUrl, keys: RuntimeKeys = KEYS): WorkerExchange {
    const made = new WorkerExchange(
      {
        store: this.store, clock: this.clock, keys, databaseUrl,
        engine: {
          signal: async ({ runId, name }) => {
            if (this.engineIsAway) throw new Error('away')
            this.signals.push({ runId, name })
            return 'taken' as const
          },
        },
        // both need the database, as those of the program do
        secretOf: async (area, name) => {
          await this.look(area)
          await this.whileReading()
          const value = this.secrets.get(`${area}/${name}`)
          if (value === undefined) throw new SecretUnreadable('not_there', 'It is not there.')
          return value
        },
        stopped: async ({ areaId, connection }) => {
          await this.look(areaId)
          return this.stopped.has(connection!) ? { stopId: 'stop-1' } : null
        },
        log: { warn: (event) => void this.warnings.push(event) },
      },
      times,
    )
    this.exchanges.push(made)
    return made
  }

  private look(area: string): Promise<unknown> {
    return this.store.inArea(area, (tx) => getRun(tx, 'nobody'))
  }

  forward(ms: number): void {
    this.ahead += ms
  }

  async key(area = 'finance', more: { connection?: string; endsAt?: Date } = {}): Promise<WorkerKey> {
    const id = `key-${crypto.randomUUID()}`
    const at = this.clock.now()
    await this.store.inArea(area, (tx) =>
      addAccessKey(tx, { id, name: 'worker', hash: id, start: 'nxr_made', role: 'worker', worker: { connection: more.connection ?? this.connection, functions: ['computeTax', 'book'] }, by: 'test', at, endsAt: more.endsAt ?? new Date(at.getTime() + 30 * DAY) }),
    )
    return { id, area }
  }

  revoke({ id, area }: WorkerKey): Promise<unknown> {
    return this.store.inArea(area, (tx) => revokeAccessKey(tx, id, { by: 'test', at: this.clock.now() }))
  }

  async run(area = 'finance'): Promise<string> {
    const id = Bun.randomUUIDv7()
    const at = this.clock.now()
    this.releaseId ||= await addTestRelease(this.store, 'finance')
    await this.store.inArea(area, async (tx) => {
      const { caseId } = await takeCase(tx, { package: 'refunds', workflow: 'refund', key: `case ${++this.runs}`, caseId: Bun.randomUUIDv7(), runId: id, until: new Date(at.getTime() + 30 * DAY), at })
      await addRun(tx, { id, caseId, releaseId: area === 'finance' ? this.releaseId : 'sales-refunds-1.0.0', package: 'refunds', workflow: 'refund', state: 'running', startedBy: { kind: 'person', id: 'person-1' }, input: { inline: {} }, at })
    })
    return id
  }

  /** The run is over, as the interpreter ends it. */
  async endRun(id: string, area = 'finance'): Promise<void> {
    await this.sql`update runs set state = 'done', ended_at = now() where id = ${id}`
    if ((await this.store.inArea(area, (tx) => getRun(tx, id)))?.endedAt == null) throw new Error('the run did not end')
  }

  /** A call as a step of a run asks it. */
  async ask(exchange: WorkerExchange, fn: OfferedFunction, more: Partial<AskedCall & CallInput> & { runId?: string; area?: string } = {}): Promise<string> {
    const { runId = await this.run(more.area), timeoutMs = 60_000, beginWithinMs = null, repeatKey = 'key-1', ...rest } = more
    return exchange.ask(this.asked(fn, runId, rest), { repeatKey, timeoutMs, beginWithinMs })
  }

  asked(fn: OfferedFunction, runId: string, { area = 'finance', ...more }: Partial<AskedCall> & { area?: string } = {}): AskedCall {
    return { scope: { areaId: area, runId }, question: 'step', step: 'step', connection: this.connection, input: { amount: '120.00' }, outputSchema: null, endsWithRun: true, ...named(fn), ...more }
  }

  /** What a worker does that asks once, without waiting unless it says so. */
  next(exchange: WorkerExchange, key: WorkerKey, functions: OfferedFunction[] = [TAX], { waitMs = 0, worker = 'w-1', signal = new AbortController().signal, connection = this.connection }: { waitMs?: number; worker?: string; signal?: AbortSignal; connection?: string } = {}): Promise<GivenCall | null> {
    return exchange.next(key, { worker, connection, functions, waitMs }, signal)
  }

  /** A worker that does one call after the other until `stop` is called. `does` gives the end, or null for a worker that says nothing any more. */
  worker(exchange: WorkerExchange, key: WorkerKey, functions: OfferedFunction[], does: (call: GivenCall & { input: JsonObject }) => Promise<SaidEnd | null> | SaidEnd | null) {
    const over = new AbortController()
    const work = (async () => {
      while (!over.signal.aborted) {
        const call = await this.next(exchange, key, functions, { waitMs: 2_000, signal: over.signal })
        if (!call || (await exchange.alive(key, call.ticket)) !== null) continue
        void Promise.resolve(does(call as GivenCall & { input: JsonObject })).then((end) => end && exchange.result(key, call.ticket, end))
      }
    })()
    return { stop: async () => (over.abort(), await work) }
  }

  async row(id: string): Promise<Record<string, any>> {
    const [row] = await this.sql`select * from worker_calls where id = ${id}`
    return row as Record<string, any>
  }

  async stop(): Promise<void> {
    await Promise.all(this.exchanges.map((one) => one.stop()))
    await this.sql.close()
  }

  async close(): Promise<void> {
    await this.stop()
    await this.t.drop()
  }
}

/**
 * The exchange as the connector asks it, over a database that breaks at the question with the number `at` (and `times` - 1 after it).
 * `isDone`: the database did it, and only its word is lost. With another `error`, the call ends there and nobody knows how.
 */
export function breaking(
  exchange: WorkerExchange,
  at: number,
  { times = 1, isDone = false, error = new StoreError('unreachable', 'The database does not answer (test).') }: { times?: number; isDone?: boolean; error?: Error } = {},
): { exchange: WorkerExchange; asked: string[] } {
  const asked: string[] = []
  const proxy = new Proxy(exchange, {
    get(target, name) {
      const value = Reflect.get(target, name, target) as unknown
      if (typeof value !== 'function') return value
      return async (...given: unknown[]) => {
        const number = asked.push(String(name)) - 1
        const breaks = number >= at && number < at + times
        const answer = breaks && !isDone ? null : await (value as (...given: unknown[]) => unknown).apply(target, given)
        if (breaks) throw error
        return answer
      }
    },
  })
  return { exchange: proxy, asked }
}

export const named = ({ name, version, kind }: OfferedFunction) => ({ name, version, kind })
export const shape = (properties: JsonObject, required = Object.keys(properties)): JsonObject => ({ type: 'object', properties, required })
export const output = (value: Json) => ({ output: value })
export const done = (value: Json) => ({ state: 'done' as const, output: value, at: expect.any(Date) as Date })
export const failure = (code = 'failed', more: { again?: boolean; nothingHappened?: boolean } = {}) => ({ error: { code, message: 'It did not work.', again: true, nothingHappened: false, ...more } })
