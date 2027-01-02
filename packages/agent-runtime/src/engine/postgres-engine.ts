/**
 * The durable engine on PostgreSQL, with DBOS as its library (docs/adr/0034-durable-engine.md). This folder is the only
 * place that knows the library. One run is one workflow of the library, with our `runId` as its id.
 *
 * The library writes down the result of each step, finds the runs of a process that stopped, and lets only the owner of a
 * run write. The engine adds what the library does not have without its paid parts: workers that take the runs of a worker
 * that is gone, waits that cost no query each, and steps that are found by their name and not by their order.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { DBOS, type DBOSConfig } from '@dbos-inc/dbos-sdk'
import { DBOSExecutor } from '@dbos-inc/dbos-sdk/internal/dbos-executor'
import { letGoSql } from '@nexgile/db/src/let-go.ts'
import { Client, type Pool } from 'pg'
import { forWhom, workFor } from '../clock/for-whom.ts'
import { notJson, StepFailed, UnknownProgram, UnknownRun, type DurableContext, type DurableEngine, type Json, type RunState } from '../contracts/index.ts'
import { Aside } from './aside.ts'
import { AtWork } from './at-work.ts'
import { Connections } from './connections.ts'
import { type Activity, Execution, LeftTheMemory, MadeRoom, stepKeyOf, stepName, type ExecutionTools } from './execution.ts'
import { History, undoneBy, type HistoryRecord, type Kept } from './history.ts'
import { readOpenRuns, type FailedRun, type OpenRun } from './operator.ts'
import { awayCode, awayCodeIn, NOT_KNOWN, patience, refusedCode, type Patiently } from './outage.ts'
import { type Place, Room } from './room.ts'
import { completeSettings, type CompleteSettings, type EngineNotice, type EngineSettings } from './settings.ts'
import { PROGRAM_ROLE, StoreError, storeError } from '../store/index.ts'
import { EngineTables, HOLDERS_INDEX, LIBRARY_SCHEMA, PUT_ASIDE, type Retry } from './tables.ts'
import { type KeptValue, sizeOf, Values } from './values.ts'
import { Waits } from './waits.ts'
import { Workers } from './workers.ts'

/** The library keeps the runs of one name and one version apart from others. Both stay the same in every release, so that a new program goes on with old runs. */
const LIBRARY_NAME = 'agent-runtime'
const LIBRARY_VERSION = '1'
const WORKFLOW = 'agent.run'

type Program = (ctx: DurableContext, input: Json) => Promise<Json>
interface RunInput {
  program: string
  input: KeptValue
  startedAt: number
  /** Left out: for the program itself. So did all that began before this was there. */
  forWhom?: string
}
export type RunResult =
  | { status: 'done'; output: Json }
  /** `step`: the step that failed and that the program did not catch. Null: the program itself threw. */
  | { status: 'failed'; step: string | null; message: string }
  | { status: 'canceled'; reason: string }

/** How often the connection with the lock says something. Below every limit for an idle connection that anybody sets. */
const LOCK_BEAT_MS = 1_000
/** When the database is away for so long at a stop, the others find the runs of this one by themselves. */
const AWAY_WHILE_CLOSING_MS = 3_000

/**
 * Makes or changes the library's tables, after `migrateStore` has made ours. For the login of the owner: the program's may not.
 * Two programs may do it at the same moment.
 */
export async function migrateEngine(options: { databaseUrl: string }): Promise<void> {
  // The library does not expect a second program. The lock goes with its connection, so one that stops leaves nothing behind
  const lock = new Client({ connectionString: options.databaseUrl, application_name: 'agent-engine-migrate' })
  // Without a listener the event would end the process. The next statement on this connection fails
  let lost: Error | undefined
  lock.on('error', (err) => (lost ??= err))
  await lock.connect()
  await lock.query(letGoSql())
  // The library works on a connection of its own, for minutes where the tables are large. Servers, poolers and firewalls cut one on which nothing
  // happens meanwhile, and with it the lock would be gone
  const beat = setInterval(() => void lock.query('select 1').catch(() => {}), LOCK_BEAT_MS)
  try {
    // Asked again and again instead of waited for: a statement that waits would stop the library where it builds an index `concurrently`
    while (!(await lock.query<{ mine: boolean }>('select pg_try_advisory_lock(hashtext($1)) as mine', [LIBRARY_SCHEMA])).rows[0]!.mine) await Bun.sleep(100)
    await quietly(() => DBOS.migrate(options.databaseUrl, { schemaName: LIBRARY_SCHEMA }))
    // The library would give more rights, and write each of these lines into the log
    for (const [rights, what] of [['usage', 'schema'], ['select, insert, update, delete', 'all tables in schema'], ['usage, select', 'all sequences in schema'], ['execute', 'all functions in schema']]) {
      await lock.query(`grant ${rights} on ${what} ${LIBRARY_SCHEMA} to ${PROGRAM_ROLE}`)
    }
    // Who holds runs is asked every two seconds. Those that only wait can be a hundred thousand, and nobody holds them
    const { rows: [index] } = await lock.query<{ valid: boolean }>('select i.indisvalid as valid from pg_index i where i.indexrelid = to_regclass($1)', [`${LIBRARY_SCHEMA}.${HOLDERS_INDEX}`])
    if (index?.valid !== true) {
      if (index) await lock.query(`drop index concurrently ${LIBRARY_SCHEMA}.${HOLDERS_INDEX}`)
      await lock.query(`create index concurrently ${HOLDERS_INDEX} on ${LIBRARY_SCHEMA}.workflow_status (executor_id) where status = 'PENDING' and executor_id <> '${PUT_ASIDE}'`)
    }
  } catch (err) {
    throw lost ?? err
  } finally {
    clearInterval(beat)
    await lock.end().catch(() => {})
  }
}

/** `DBOS.migrate` takes no logger and writes a line of text to the console, where the program's log is, whose lines are JSON. */
async function quietly(work: () => Promise<void>): Promise<void> {
  const { log } = console
  console.log = (...words: unknown[]) => {
    if (!String(words[0]).includes('Running DBOS system database migrations')) log(...words)
  }
  try {
    await work()
  } finally {
    console.log = log
  }
}

export class PostgresEngine implements DurableEngine {
  private readonly settings: CompleteSettings
  private readonly programs = new Map<string, Program>()
  /** Runs that wait for a program this process does not know. */
  private readonly executions = new Map<string, Execution>()
  /** Runs that are at work here, from the first line to the last, each with its place in the memory. */
  private readonly atHome = new Map<string, Place>()
  /** The runs that are being given back at this moment, so that they begin once more. */
  private readonly givenBack = new Map<string, Promise<unknown>>()
  private readonly starting = new Map<string, Promise<unknown>>()
  private readonly closing = new AbortController()
  private readonly connections: Connections
  private readonly pool: Pool
  private readonly beatPool: Pool
  /** Tells that the database or the object store is away, once in ten seconds. */
  private readonly onAway: (err: unknown, code: string) => void
  private toldWaitingAt = -Infinity
  /** How many runs are in the memory, for each of those for whom they are. */
  private readonly runsOf = new Map<string, number>()
  /** When each line of the library went on for the last time. */
  private readonly saidAt = new Map<string, number>()
  private readonly patiently: Patiently
  private readonly tables: EngineTables
  private readonly waits: Waits
  private readonly values: Values
  private readonly workers: Workers
  private readonly aside: Aside
  private readonly room: Room
  private readonly tools: ExecutionTools
  private workflow: ((input: RunInput) => Promise<KeptValue>) | undefined
  private bare: <T>(work: () => T) => T = (work) => work()
  /** Runs work outside of any run, also when a step of a run calls the engine. It is still done for the same one. */
  private readonly outside = <T>(work: () => T): T => {
    const whom = forWhom()
    return this.bare(() => workFor(whom, work))
  }
  private state: 'new' | 'open' | 'closed' = 'new'
  /** By how much the clock of the machine was before its counter, at the last look at it. */
  private clockWasBefore = 0

  constructor(settings: EngineSettings) {
    this.settings = completeSettings(settings)
    const { databaseUrl, poolSize, clock, lookEveryMs, workerId } = this.settings
    // One of the connections belongs to the beat. In a line behind thousands of runs that were just taken over, it would come so late that the
    // others take this worker for gone, and they would take the same runs from each other for ever
    this.connections = new Connections(this.settings)
    this.pool = this.connections.pool(Math.max(3, poolSize - 1))
    this.beatPool = this.connections.pool(1)
    const told = { database_away: { at: -Infinity, code: '' }, object_store_away: { at: -Infinity, code: '' } }
    const onAway = (this.onAway = (err: unknown, code: string) => {
      const why = err instanceof StoreError ? err.objectStore : undefined
      const notice: EngineNotice = why === undefined ? { kind: 'database_away', code } : { kind: 'object_store_away', why }
      // Many calls wait at once: one notice of each in ten seconds is enough. One without a reason lets one with a reason go first
      const last = told[notice.kind]
      const quietMs = code === NOT_KNOWN ? 2 * SAME_NOTICE_MS : last.code === NOT_KNOWN ? 0 : SAME_NOTICE_MS
      if (performance.now() - last.at < quietMs) return
      told[notice.kind] = { at: performance.now(), code }
      this.notice(notice)
    })
    this.patiently = patience(onAway, this.closing.signal)
    this.tables = new EngineTables(this.pool, this.patiently)
    this.room = new Room(this.settings.mostHeldBytes, (runs) => this.tellWaiting(runs))
    this.values = new Values(this.settings.objects, this.settings.inlineBytes, this.patiently)
    this.waits = new Waits(this.tables, clock, databaseUrl, lookEveryMs, workerId, (runId) => this.executions.get(runId)?.cancel())
    const onError = (part: string) => (err: unknown) => {
      const code = awayCode(err)
      if (code) onAway(err, code)
      else if (this.state === 'open') this.notice({ kind: 'engine_log', level: 'error', message: `${part}: ${errorText(err)}` })
    }
    this.aside = new Aside(
      this.tables,
      {
        hold: (atMost) => this.holdStill(atMost),
        goOn: (runIds) => runIds.forEach((runId) => this.waits.goOn(runId)),
        leave: (runIds) => runIds.forEach((runId) => this.leave(runId)),
        takeUp: async (holder) => void (await this.outside(() => DBOS.recoverWorkflows([holder]))),
      },
      { workerId, clock, lookEveryMs, atOnce: () => (this.atHome.size < 2 * this.settings.mostRuns ? 200 : 20) },
      onError('aside'),
    )
    this.workers = new Workers(
      new EngineTables(this.beatPool, this.patiently),
      { id: workerId, codeVersion: this.settings.codeVersion, keys: this.settings.keys, programs: () => [...this.programs.keys()] },
      { beatMs: this.settings.beatEveryMs, deadMs: this.settings.deadAfterMs },
      (workerId) => this.takeOver(workerId),
      () => this.beginAgain(),
      onError('workers'),
    )
    this.tools = {
      settings: this.settings,
      tables: this.tables,
      waits: this.waits,
      values: this.values,
      patiently: this.patiently,
      closing: this.closing.signal,
      atWork: new AtWork(),
      canceled: (runId) =>
        this.patiently(async () => ((await this.libraryStatus(runId))?.status === 'CANCELLED' ? await this.tables.cancelReason(runId) : null)),
      onLetGo: (runId, code) => {
        this.notice({ kind: 'run_let_go', runId, code })
        this.waits.leave(runId)
      },
      onStands: (runId, needs, says) => this.notice({ kind: 'run_stands_still', runId, needs, says }),
      onGrown: (runId, bytes) => {
        const place = this.atHome.get(runId)
        if (place) this.room.grow(place, bytes)
      },
      onLate: (late) => {
        this.notice({ kind: 'late_result', ...late })
        void this.tables.lateResult(late.runId, late.step).catch(() => {})
      },
    }
  }

  get workerId(): string {
    return this.settings.workerId
  }

  register(program: string, run: Program): void {
    if (this.programs.has(program)) throw new Error(`The program ${program} is registered already`)
    this.programs.set(program, run)
  }

  /** Starts the engine. From here on, runs that no living worker holds go on here. */
  async open(): Promise<void> {
    if (this.state !== 'new') throw new Error('The engine was opened before')
    if (DBOS.isInitialized()) throw new Error('Another engine is open in this process, and the library allows one')
    this.state = 'open'
    try {
      await this.whileThere(this.launch(), this.settings.awayWhileOpeningMs)
    } catch (failed) {
      await this.close()
      // What the database said lies in a field of the library's error, and around it stand words that say no more. Without its code nobody can tell a server without a free connection from a mistake
      const err = (failed as { error?: unknown } | null)?.error ?? failed
      // The library, or our first query, finds that the tables are not there or not those of this version
      if (/^System database .* is at schema version /.test((err as Error | null)?.message ?? '') || ['42P01', '3F000'].includes(String((err as { code?: unknown } | null)?.code))) {
        throw new StoreError('older_database', 'The tables of the engine are not those of this version of the Runtime. Run the migrations with the login of the database\'s owner.', { cause: err })
      }
      throw err
    }
  }

  private async launch(): Promise<void> {
    this.bare = AsyncLocalStorage.snapshot()
    this.workflow = DBOS.registerWorkflow((input: RunInput) => workFor(input.forWhom ?? '', () => this.run(input)), {
      name: WORKFLOW,
      // A run may wait for weeks, and every new version of the program starts it once more. What stops a step that ends the process again and again is `maxInterruptions`
      maxRecoveryAttempts: 1_000_000_000,
    })
    const config: DBOSConfig = {
      name: LIBRARY_NAME,
      applicationVersion: LIBRARY_VERSION,
      executorID: this.settings.workerId,
      systemDatabaseUrl: this.settings.databaseUrl,
      systemDatabasePool: this.pool,
      systemDatabaseSchemaName: LIBRARY_SCHEMA,
      runMigrations: false,
      listenQueues: [...this.programs.keys()].map(queueOf),
      enableOTLP: false,
      serializer: { name: () => 'agent_json', stringify: (value) => JSON.stringify(value ?? null), parse: (text) => (text ? (JSON.parse(text) as unknown) : null) },
      logger: {
        debug: () => {},
        info: () => {},
        warn: (entry) => this.libraryLog('warn', entry),
        error: (entry) => this.libraryLog('error', entry),
      },
    }
    DBOS.setConfig(config)
    await this.workers.start()
    await this.waits.ear.listen().catch(() => {})
    this.clockWasBefore = Date.now() - performance.now()
    await DBOS.launch()
    for (const name of this.programs.keys()) await DBOS.registerQueue(queueOf(name), { onConflict: 'never_update' })
    await this.tables.lookAtStanding(this.settings.clock.now())
    this.aside.start()
  }

  /**
   * The library goes on asking a database that is away, without a limit. That is right for a run, which has nowhere else to go. For a start and a stop
   * somebody waits: they give up when the database has been away for `limitMs`. How long the work itself takes does not count.
   */
  private async whileThere<T>(work: Promise<T>, limitMs: number): Promise<T> {
    const away = Promise.withResolvers<never>()
    let since: number | null = null
    let isAsking = false
    const ask = async (): Promise<void> => {
      const asked = performance.now()
      try {
        await this.pool.query('select 1')
        since = null
      } catch (err) {
        if (awayCode(err) === null) return
        since ??= asked
        if (performance.now() - since < limitMs) return
        const known = storeError(err, 'the engine')
        away.reject(known instanceof StoreError ? known : new StoreError('unreachable', 'The database does not answer (the engine).', { cause: err }))
      }
    }
    const timer = setInterval(() => {
      if (isAsking) return
      isAsking = true
      void ask().finally(() => { isAsking = false })
    }, Math.min(1000, limitMs / 4))
    try {
      // it listens to both, so what fails later is no unhandled rejection
      return await Promise.race([work, away.promise])
    } finally {
      clearInterval(timer)
    }
  }

  /** Rejects when the engine is not open, or when it could not reach the database for so long that the others take it for gone. */
  async check(): Promise<void> {
    this.mustBeOpen()
    if (!this.workers.lives) throw new StoreError('unreachable', 'The engine could not reach the database for a while.')
  }

  /** No new step begins. Steps that run may end within `graceMs`; then other workers go on with the runs of this one. */
  async close(options: { graceMs: number } = { graceMs: 0 }): Promise<void> {
    if (this.state !== 'open') {
      this.state = 'closed'
      await this.connections.end()
      return
    }
    this.state = 'closed'
    this.closing.abort(new Error('The engine closes'))
    this.room.close()
    await this.tools.atWork.idle(options.graceMs)
    await Promise.all([this.workers.stop(), this.aside.stop()])
    try {
      await DBOS.deactivateEventReceivers()
      await this.whileThere(this.outside(() => DBOS.recoverWorkflows([this.settings.workerId])), AWAY_WHILE_CLOSING_MS)
      await this.tables.leave(this.settings.workerId)
    } catch {
      // The database is away: the others see that this worker is silent
    }
    await this.waits.stop()
    await DBOS.shutdown({ deregister: true })
    await this.connections.end()
  }

  async start(input: { runId: string; program: string; input: Json; forWhom?: string }): Promise<'started' | 'exists'> {
    this.mustBeOpen()
    if (!this.programs.has(input.program)) throw new UnknownProgram(input.program)
    if (input.runId.length === 0) throw new Error('A run needs an id')
    mustBeJson(input.input, 'input of a run')
    // Two starts of one run in this process take their turns, so that the one that was asked for first counts
    const turn = (this.starting.get(input.runId) ?? Promise.resolve()).catch(() => {}).then(() => this.begin(input))
    this.starting.set(input.runId, turn)
    try {
      return await turn
    } finally {
      if (this.starting.get(input.runId) === turn) this.starting.delete(input.runId)
    }
  }

  private async begin(input: { runId: string; program: string; input: Json; forWhom?: string }): Promise<'started' | 'exists'> {
    const whom = input.forWhom ?? forWhom()
    const run: RunInput = { program: input.program, input: await this.values.keep(input.runId, input.input), startedAt: this.settings.clock.now().getTime(), ...(whom !== '' && { forWhom: whom }) }
    return this.outside(() => workFor(whom, async () => {
      try {
        const handle = await DBOS.startWorkflow(this.workflow!, { workflowID: input.runId, workflowIDReusePolicy: 'reject', workflowAttributes: { program: input.program } })(run)
        // How a run ends is in the database; nobody waits for it here
        void handle.getResult().catch(() => {})
        return 'started'
      } catch (err) {
        if (err instanceof Error && err.name === 'DBOSWorkflowIDInUseError') return 'exists'
        throw err
      }
    }))
  }

  async signal(input: { runId: string; name: string; signalId: string; value: Json }): Promise<'taken' | 'repeated' | 'run_over'> {
    this.mustBeOpen()
    mustBeJson(input.value, 'value of a signal')
    if (await this.tables.hasSignal(input.runId, input.signalId)) return 'repeated'
    const status = await this.libraryStatus(input.runId)
    if (status === null) throw new UnknownRun(input.runId)
    if (OVER.has(status.status)) return 'run_over'
    const value = JSON.stringify(await this.values.keep(input.runId, input.value))
    const { isNew, isAside } = await this.tables.keepSignal({ ...input, value })
    // When this fails, or with too many in the memory, the next look at the runs that were put aside finds the signal
    if (isAside && this.atHome.size < 2 * this.settings.mostRuns) await this.aside.wake(input.runId).catch(() => {})
    return isNew ? 'taken' : 'repeated'
  }

  async cancel(runId: string, reason: string): Promise<void> {
    this.mustBeOpen()
    const status = await this.libraryStatus(runId)
    if (status === null || OVER.has(status.status)) return
    await this.tables.keepCancel(runId, reason)
    await this.outside(() => DBOS.cancelWorkflow(runId))
    const here = this.executions.get(runId)
    if (here) here.cancel()
    else await this.tables.tellCancel(runId).catch(() => {})
    // it waits for room, and has nothing to do any more when there is some
    const place = this.atHome.get(runId)
    if (place?.state === 'waits') this.room.end(place, new LeftTheMemory())
  }

  /**
   * So many new runs may still begin here. Each one in the memory takes some of it, so thousands that were handed in together could fill it, and would do so again after a new start. With
   * `mostRuns` in it, or with so much that they hold, whoever begins new ones lets them wait where they are.
   */
  get freeRoom(): number {
    return this.room.isFilled ? 0 : Math.max(0, this.settings.mostRuns - this.atHome.size)
  }

  /** So many of the runs in the memory are for this one. */
  runsFor(whom: string): number {
    return this.runsOf.get(whom) ?? 0
  }

  /** The program that was at the last step of a run, also of a canceled one. Null: there is none, or it has not shown itself for a while and may be gone. */
  programAt(runId: string): Promise<string | null> {
    this.mustBeOpen()
    return this.tables.programAt(runId, this.settings.deadAfterMs)
  }

  async status(runId: string): Promise<RunState | null> {
    this.mustBeOpen()
    const status = await this.libraryStatus(runId)
    if (status === null) return null
    const over = OVER.get(status.status)
    if (over) return over
    return (await this.tables.onlyWaits(runId)) ? 'waiting' : 'running'
  }

  /** How a run ended, or null while it is open or when there is none. */
  async result(runId: string): Promise<RunResult | null> {
    this.mustBeOpen()
    const status = await this.libraryStatus(runId)
    switch (status === null ? undefined : OVER.get(status.status)) {
      case 'done':
        return { status: 'done', output: await this.values.load(runId, status!.output as KeptValue) }
      case 'failed':
        return { status: 'failed', ...failureOf(status!.error) }
      case 'canceled':
        return { status: 'canceled', reason: await this.tables.cancelReason(runId) }
      default:
        return null
    }
  }

  // ---- for a program that sets the clock, such as one that runs the tests of a package

  /**
   * What a run of this process does, as soon as it is known what comes next. Null while it computes, when a signal is on its way to it, or when
   * nobody works on it here. Without a step at work, it does nothing before one of its waits is over: only then the clock may go on by days.
   */
  async activity(runId: string): Promise<Activity | null> {
    this.mustBeOpen()
    const look = this.executions.has(runId) ? () => this.executions.get(runId)?.activity() ?? null : () => this.asideActivity(runId)
    const before = await look()
    if (before === null) return null
    const signals = await this.tables.runsWithSignals([runId])
    if (signals.some(({ name }) => before.waits.some(({ signal }) => signal === name))) return null
    const now = await look()
    return now?.state === before.state ? now : null
  }

  /** The same for a run that was put aside. */
  private async asideActivity(runId: string): Promise<Activity | null> {
    const waits = await this.tables.asideWaits(runId)
    const now = this.settings.clock.now()
    if (waits === null || waits.some(({ until }) => until !== null && until <= now)) return null
    return { state: ['aside', ...waits.map(({ key }) => key)].join(), steps: [], waits: waits.map(({ signal, until }) => ({ signal, until })) }
  }

  /** The clock was set: waits whose time came end now, and not at the next look. */
  clockWasSet(): void {
    this.waits.lookNow()
    this.aside.lookNow()
  }

  // ---- for the operator

  /** Open runs, the oldest first. With `onlyTrouble`, those that hang or that have a step that fails. `after`: the last run of the page before. */
  openRuns(options: { limit?: number; onlyTrouble?: boolean; slowAfterMs?: number; after?: Pick<OpenRun, 'runId' | 'startedAt'> } = {}): Promise<OpenRun[]> {
    this.mustBeOpen()
    return readOpenRuns(this.tables, { limit: options.limit ?? 100, onlyTrouble: options.onlyTrouble ?? false, slowAfterMs: options.slowAfterMs ?? 600_000, after: options.after })
  }

  /** Runs that failed, the latest first. */
  async failedRuns(options: { limit?: number } = {}): Promise<FailedRun[]> {
    this.mustBeOpen()
    const failed = await this.outside(() =>
      DBOS.listWorkflows({ workflowName: WORKFLOW, status: [...FAILED], sortDesc: true, limit: options.limit ?? 100, loadInput: false }),
    )
    return failed.map((status) => ({
      runId: status.workflowID,
      program: String(status.attributes?.program ?? ''),
      failedAt: new Date(status.completedAt ?? status.updatedAt ?? status.createdAt),
      ...failureOf(status.error),
    }))
  }

  /**
   * How each of these runs stands, in one look at the database. `step`: at which one it failed, or null when the program itself threw. A run
   * that the engine has forgotten is not among them.
   */
  async standOf(runIds: readonly string[]): Promise<Map<string, { state: RunResult['status'] | 'open'; step: string | null }>> {
    this.mustBeOpen()
    if (runIds.length === 0) return new Map()
    const found = await this.outside(() => DBOS.listWorkflows({ workflowIDs: [...runIds], loadInput: false }))
    return new Map(
      found.map(({ workflowID, status, error }) => {
        const state = OVER.get(status) ?? 'open'
        return [workflowID, { state, step: state === 'failed' ? failureOf(error).step : null }]
      }),
    )
  }

  /**
   * Lets the step at which a run failed run again, and the program go on after it. What the program did because the step had failed does
   * not count any more; steps in other branches stay as they are. The person and the reason go to `onRetry`.
   *
   * `'not_failed'`: the run is open, done or canceled, or it did not fail at this step.
   */
  async retryStep(input: { runId: string; step: string; by: string; reason: string }): Promise<'started' | 'not_failed'> {
    this.mustBeOpen()
    const status = await this.libraryStatus(input.runId)
    if (status === null) throw new UnknownRun(input.runId)
    if (OVER.get(status.status) !== 'failed' || failureOf(status.error).step !== input.step) return 'not_failed'
    const records = await this.records(input.runId)
    const failed = records.findLast((r) => r.name === stepName(input.step) && 'error' in r.kept)
    if (!failed) return 'not_failed'
    const lastRecord = Math.max(...records.map((r) => r.id))
    const names = undoneBy({ firstRecord: failed.id, lastRecord }, records).map((r) => r.name)
    const undone = { steps: names.map(stepKeyOf).filter((key) => key !== null), waits: names.filter((name) => stepKeyOf(name) === null) }
    await this.tables.keepRetry({ ...input, firstRecord: failed.id, lastRecord, undone })
    try {
      await this.outside(() => DBOS.rewindWorkflow(input.runId, { startStep: lastRecord + 1 }))
      return 'started'
    } catch (err) {
      // Somebody else was faster
      if (OVER.get((await this.libraryStatus(input.runId))?.status ?? '') !== 'failed') return 'not_failed'
      throw err
    }
  }

  /** Deletes everything the engine keeps of a run that is over. False: the run is open. Its id can be used again afterwards. */
  async forget(runId: string): Promise<boolean> {
    this.mustBeOpen()
    const status = await this.libraryStatus(runId)
    if (status !== null && !OVER.has(status.status)) return false
    await this.values.forget(runId)
    await this.tables.forgetRun(runId)
    if (status !== null) await this.outside(() => DBOS.deleteWorkflow(runId))
    return true
  }

  private async records(runId: string): Promise<HistoryRecord[]> {
    const steps = await this.outside(() => DBOS.listWorkflowSteps(runId))
    return (steps ?? []).map((s) => ({ id: s.functionID, name: s.name, kept: (s.output as Kept | null) ?? { t: s.completedAtEpochMs ?? 0, p: '', error: { code: 'error', reason: s.error?.message ?? 'unknown error', attempts: 1 } } }))
  }

  private mustBeOpen(): void {
    if (this.state !== 'open') throw new Error(this.state === 'new' ? 'The engine is not open yet' : 'The engine is closed')
  }

  private libraryStatus(runId: string) {
    return this.outside(() => DBOS.getWorkflowStatus(runId))
  }

  private tellWaiting(runs: number): void {
    if (performance.now() - this.toldWaitingAt < WAITING_NOTICE_MS) return
    this.toldWaitingAt = performance.now()
    this.notice({ kind: 'runs_wait_for_room', runs })
  }

  private notice(notice: EngineNotice): void {
    try {
      this.settings.onNotice(notice)
    } catch {
      // Whoever listens must not stop a run
    }
  }

  private libraryLog(level: 'warn' | 'error', entry: unknown): void {
    const line = entry instanceof Error ? entry.message : String(entry)
    const message = this.state === 'open' ? notUsual(line) : null
    if (message === null) return
    // It writes a line for each statement that it tries again, and others for its own work: thousands while a disk is full
    const code = awayCodeIn(line)
    if (code !== NOT_KNOWN || message === NO_DATABASE) return this.onAway(null, code)
    if (performance.now() - (this.saidAt.get(message) ?? -Infinity) < SAME_NOTICE_MS) return
    this.saidAt.set(message, performance.now())
    this.notice({ kind: 'engine_log', level, message })
  }

  private async takeOver(workerId: string): Promise<void> {
    const runs = await this.outside(() => DBOS.recoverWorkflows([workerId]))
    this.notice({ kind: 'worker_gone', workerId, runs: runs.length })
  }

  /**
   * The library plans its next look into a queue with the clock of the machine. When somebody sets this clock back, it would not look before the
   * clock is there again, and a failed run that an operator lets go on would wait as long (#1690).
   */
  private async planQueuesAgain(): Promise<void> {
    const before = Date.now() - performance.now()
    if (this.clockWasBefore - before >= SET_BACK_MS) {
      await this.outside(() => DBOS.deactivateEventReceivers())
      await this.outside(() => DBOS.initEventReceivers())
    }
    this.clockWasBefore = before
  }

  /**
   * Runs that this worker holds and that nobody works on: the database did not let the library write how they ended. They go on once more,
   * find all their steps done, and end again.
   */
  private async beginAgain(): Promise<void> {
    await this.planQueuesAgain()
    for (const runId of await this.tables.heldBut(this.settings.workerId, [...this.atHome.keys()], this.settings.deadAfterMs)) {
      // On a computer that was held up, a run of this list was only about to begin, and has begun by now
      if (this.atHome.has(runId) || DBOSExecutor.globalInstance?.systemDatabase.checkForRunningWorkflow(runId)) continue
      const again = this.outside(() => DBOS.resumeWorkflow(runId))
      this.givenBack.set(runId, again.catch(() => {}))
      try {
        await again
      } finally {
        this.givenBack.delete(runId)
      }
    }
  }

  /**
   * The program of a run. One that this worker does not know belongs to a newer or an older version: the run waits in a queue from which only
   * the workers take that know its program, and that may be there already (#1573).
   */
  private async program(runId: string, name: string): Promise<Program> {
    const run = this.programs.get(name)
    if (run) return run
    this.notice({ kind: 'program_missing', runId, program: name })
    await this.tables.giveBack(runId, this.settings.workerId, queueOf(name))
    throw new LeftTheMemory()
  }

  /** The one workflow of the library: finds the program and what it did already, and lets it go on. */
  private async run(input: RunInput): Promise<KeptValue> {
    const runId = DBOS.workflowID!
    // What begins while the run is given back does not hold it any more. It has to know that before its first step
    if (this.givenBack.has(runId)) await this.givenBack.get(runId)
    const here = this.room.place(input.startedAt)
    const whom = input.forWhom ?? ''
    this.atHome.set(runId, here)
    this.runsOf.set(whom, (this.runsOf.get(whom) ?? 0) + 1)
    let isHere = true
    const isGone = () => {
      if (isHere) this.countOut(whom)
      isHere = false
      this.room.end(here)
      if (this.atHome.get(runId) === here) this.atHome.delete(runId)
    }
    try {
      for (let isFirst = true; ; isFirst = false) {
        const over = await this.goOn(runId, input, { here, isFirst }).catch((err: unknown) => {
          if (!(err instanceof MadeRoom)) throw err
        })
        if (over) return over
        await this.room.turn(here)
        // somebody else may have done it meanwhile
        if ((await this.tools.canceled(runId)) !== null) throw new LeftTheMemory()
      }
    } catch (err) {
      // The engine closes while the database is away: the run did not fail, and whoever goes on with it does this once more
      if (this.closes(err)) return await new Promise<never>(() => {})
      // Before the program began: the database refused what the engine reads or writes for it
      const refused = err instanceof RunFailed ? null : refusedCode(err)
      if (refused !== null) this.notice({ kind: 'run_let_go', runId, code: refused })
      if (refused !== null || err instanceof LeftTheMemory) {
        isGone()
        // This call never returns, and the library writes no end of the run. Nothing holds the call: with what it had, it leaves the memory
        DBOSExecutor.globalInstance?.systemDatabase.forgetRunningWorkflows([runId])
        return await new Promise<never>(() => {})
      }
      throw err
    } finally {
      isGone()
    }
  }

  private countOut(whom: string): void {
    const left = this.runsOf.get(whom)! - 1
    if (left > 0) this.runsOf.set(whom, left)
    else this.runsOf.delete(whom)
  }

  /** Runs of this process that only waited for a while. None of them moves from here on. While others wait for room, a while is shorter. */
  private holdStill(atMost: number): string[] {
    const held: string[] = []
    const { putAsideAfterMs } = this.settings
    const whileMs = this.freeRoom > 0 ? putAsideAfterMs : Math.min(putAsideAfterMs, ASIDE_WHEN_FULL_MS)
    for (const runId of this.waits.still(whileMs)) {
      if (!this.executions.get(runId)?.isStill(whileMs)) continue
      this.waits.hold(runId)
      if (held.push(runId) === atMost) break
    }
    return held
  }

  private leave(runId: string): void {
    this.executions.get(runId)?.leave()
    this.waits.leave(runId)
  }

  /** What was away is not waited for any more, because the engine closes. */
  private closes(err: unknown): boolean {
    return this.closing.signal.aborted && awayCode(err) !== null
  }

  /** Only the last one can be missing in the record: the run did not go on without it. */
  private async recordRetry(runId: string, retries: Retry[], records: HistoryRecord[]): Promise<void> {
    const last = retries.at(-1)
    if (!last || last.reason === null) return
    const { stepKey: step, by, reason } = last
    const again = undoneBy(last, records).map(({ name }) => stepKeyOf(name)).filter((key) => key !== null)
    try {
      await this.patiently(() => this.settings.onRetry({ runId, step, by, reason, number: retries.length, again }))
    } catch (err) {
      if (this.closes(err)) throw err
      throw new RunFailed(new StepFailed(step, 'error', `The record of the run did not take that somebody lets it run again: ${errorText(err)}`, 0))
    }
    await this.tables.retryRecorded(runId, last)
  }

  private async goOn(runId: string, input: RunInput, { here, isFirst }: { here: Place; isFirst: boolean }): Promise<KeptValue> {
    // Somebody canceled it, and the process stopped before the library knew
    if (await this.patiently(() => this.tables.isCanceled(runId))) await this.outside(() => DBOS.cancelWorkflow(runId))
    const program = await this.program(runId, input.program)
    const [records, retries, stands] = await Promise.all([this.patiently(() => this.records(runId)), this.tables.retries(runId), this.tables.standsStill(runId)])
    await this.recordRetry(runId, retries, records)
    const history = new History(records, retries)
    // New steps get the numbers after the last one that is written down. When the run was here before, the library has counted them
    if (isFirst) for (let id = 0; id < history.nextId; id++) DBOS.reserveStep()
    const execution = new Execution(runId, retries.length, input.startedAt, history, this.tools, stands)
    const bytes = records.reduce((sum, { kept }) => sum + ('error' in kept ? 0 : sizeOf(kept)), sizeOf(input.input))
    if (!this.room.enter(here, bytes, execution)) throw new MadeRoom()
    this.executions.set(runId, execution)
    try {
      // An execution that ended from outside is over at once, whatever the program still does
      const output = await Promise.race([program(execution, await this.values.load(runId, input.input)), execution.ended])
      const problem = notJson(output)
      if (problem !== null) throw new Error(`The result of the program cannot be kept: ${problem}`)
      return await this.values.keep(runId, output)
    } catch (err) {
      if (execution.isOver) return await execution.ended
      if (this.closes(err)) throw err
      throw new RunFailed(err)
    } finally {
      if (this.executions.get(runId) === execution) this.executions.delete(runId)
    }
  }
}

/** The queue for runs of this program that came to a worker that does not know it. */
const queueOf = (program: string): string => `program/${program}`

function mustBeJson(value: unknown, what: string): void {
  const problem = notJson(value)
  if (problem !== null) throw new Error(`The ${what} is not JSON: ${problem}`)
}

/** Begins the text of each run that failed, so that it is told from an error of the library in its log. */
const FAILED_RUN = 'The run failed. '
/** What the library says each time a run is canceled or goes to another worker. */
const USUAL = /is no longer owned by this execution|was cancelled during execution/
/** What the library says of every statement that the database does not do now, whatever the reason is. */
const NO_DATABASE = 'Database connection failed'
/** One notice of the same is enough for so long. */
const SAME_NOTICE_MS = 10_000
/** A queue that is looked into this much later is no harm. */
const SET_BACK_MS = 5_000
/** On a busy day some wait and come back all the time. */
const WAITING_NOTICE_MS = 600_000
/** With no room left, runs that only wait leave the memory after so long. */
const ASIDE_WHEN_FULL_MS = 5_000
/** What an operator should hear, as far as it is always the same text. */
const KNOWN = /^(?:Database connection failed|Error in notifications (?:client|listener)|LISTEN\/NOTIFY self-test failed|Exception (?:from|finding work|in background job|taking the)|Unexpected error (?:in|on|polling)|Error (?:polling|getting|listing|fetching|releasing)|Could not execute workflow|Failed to (?:find|deserialize|grant)|The system database lost a prepared statement|Notifier|Increasing polling interval)/

/**
 * What of a line of the library's log goes on, or null for nothing. The library writes errors with their whole text, and that of a run can
 * quote what it works with.
 */
export function notUsual(line: string): string | null {
  if (line.startsWith(FAILED_RUN) || USUAL.test(line)) return null
  return KNOWN.exec(line)?.[0] ?? 'The library of the engine wrote something that the engine does not know'
}

const OVER = new Map<string, 'done' | 'failed' | 'canceled'>([
  ['SUCCESS', 'done'],
  ['ERROR', 'failed'],
  ['MAX_RECOVERY_ATTEMPTS_EXCEEDED', 'failed'],
  ['CANCELLED', 'canceled'],
])

const FAILED = ['ERROR', 'MAX_RECOVERY_ATTEMPTS_EXCEEDED'] as const

/** What the library kept of a `RunFailed`. */
function failureOf(error: unknown): { step: string | null; message: string } {
  const { step, message } = (error ?? {}) as { step?: string | null; message?: string }
  return { step: step ?? null, message: message?.startsWith(FAILED_RUN) ? message.slice(FAILED_RUN.length) : (message ?? 'unknown error') }
}

/** The error that the library keeps for a run that failed. */
class RunFailed extends Error {
  override readonly name = 'RunFailed'
  readonly step: string | null
  constructor(cause: unknown) {
    super(`${FAILED_RUN}${cause instanceof Error ? cause.message : String(cause)}`)
    this.step = StepFailed.is(cause) ? cause.step : null
    this.stack = undefined
  }
}

const errorText = (err: unknown): string => (err instanceof Error ? `${err.name}${'code' in err ? ` ${String(err.code)}` : ''}` : typeof err)
