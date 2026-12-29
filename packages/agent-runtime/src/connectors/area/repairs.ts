/**
 * Runs wait for a broken connection, and go on by themselves when it is repaired (CNX-1, #2009). When a system refuses the sign-in of a call, the
 * connection is tested once. When the test says the same, the connection counts as refused: the steps that need it wait and do not fail, and the
 * system does not get the wrong secret again and again, which locks an account.
 *
 * It is tested again when somebody has changed its settings, its secret or its account, when a person tests it, and from time to time by itself. After
 * a test that the system takes, the runs get a signal and ask for the same again. Several copies of the program do this together: what holds stands
 * in the database, and a look belongs to one of them.
 */
import { randomUUID } from 'node:crypto'
import { pause } from '../../clock/index.ts'
import { type Clock, type ConnectionTest, type DurableEngine, type StopQuestion, type TestAsked, workerSignal } from '../../contracts/index.ts'
import { type AreaSecrets, newRefused, secretRows, SecretUnreadable } from '../../secrets/index.ts'
import {
  type AreaTx, addTrouble, countConnectionWaits, deleteTrouble, endConnectionWaits, getConnection, getConnectionTest, getSecret, hasTrouble, isOfPeople, type KeptTest, listConnectionsWaitedFor, listConnectionTests, listRefusedConnections,
  putConnectionTest, type RefusedConnection, type Store, takeConnectionLook, takeConnectionWaits, waitForConnection, type WantedConnection,
} from '../../store/index.ts'
import type { Connectors } from '../index.ts'
import { SIGN_IN_NEEDED } from '../failure.ts'
import { digestOf } from '../sign-in.ts'
import type { AreaAccess } from './access.ts'
import { ACCOUNT_TROUBLE } from './ready.ts'

export const REPAIR_TIMES = {
  /** Between two rounds. A repair by hand is seen after this at the latest. */
  roundMs: 5_000,
  /** Between two looks of the Runtime at a refused connection where nothing was changed: few, because many wrong passwords lock an account. */
  looksMs: [5 * 60_000, 30 * 60_000, 60 * 60_000] as readonly number[],
  /** The next one when nobody answered, so nobody has refused anything. */
  silentMs: 60_000,
  /** So long a look belongs to the program that makes it. */
  leaseMs: 60_000,
  /** After a test that was good, calls that are refused all the same bring no other one for so long. */
  fineMs: 10_000,
  /** So long it is known that a call was refused beside a good test, and has asked once more. */
  onceMoreMs: 10 * 60_000,
  /** The test of the Runtime itself may take so long, because a run waits for it. */
  testMs: 20_000,
}
export type RepairTimes = typeof REPAIR_TIMES

/** The entry for operators, the same one as of a refused call. */
export const REFUSED_TROUBLE = 'connection.refused'
const LIMIT = 200
const AT_ONCE = 8

/** What a call says when the system, or the service that gives access to it, does not take what the connection shows, or when it has nothing to show. */
const NO_SIGN_IN: ReadonlySet<string> = new Set([SIGN_IN_NEEDED, 'no_login', 'no_secret', 'bad_secret', 'sign_in_not_possible', 'no_settings', 'bad_connection', 'not_trusted'])
export const mayNeedRepair = (code: string): boolean => NO_SIGN_IN.has(code)

/** What a test says about the connection. Null: nobody answered, so what was known before still holds. */
export function isRefusedIn({ steps, code, old }: Pick<ConnectionTest, 'steps' | 'code' | 'old'>): boolean | null {
  // nothing was asked, because the settings or the secret are not right
  if (steps.length === 0) return code !== undefined && NO_SIGN_IN.has(code) ? true : null
  const isNo = (asked: string) => steps.some(({ question, state }) => question === asked && state === 'no')
  if (isNo('certificate')) return true
  // calls go on with the secret of before
  if (isNo('sign_in')) return old?.works !== true
  return steps.some(({ question, state }) => question === 'reached' && state === 'yes') ? false : null
}

/** The system takes the connection, with its secret or with the one of before. Without `test_path`, nobody has looked at the secret of a service over HTTP. */
const isTaken = ({ steps, old }: ConnectionTest): boolean => old?.works === true || steps.some(({ question, state }) => question === 'sign_in' && state === 'yes')

export interface ConnectionRepairsDeps {
  store: Store
  clock: Clock
  engine: Pick<DurableEngine, 'signal'>
  connectors: Pick<Connectors, 'test' | 'of'>
  secrets: Pick<AreaSecrets, 'look'>
  accounts: Pick<AreaAccess, 'listIn'>
  /** A digest with a key that is not in the database, because secrets are in it. */
  digest(text: string): string
  /** `Stops.covering`: while a person holds a connection back, nothing leaves over it, also no test of the Runtime. */
  stopped(question: StopQuestion): Promise<unknown>
  /** Whether runs of the area wait at all. */
  isOn(areaId: string): boolean
  log: { info(event: string, details: Record<string, string | number | null>): void; warn(event: string, details: Record<string, string | number | null>): void }
}

/** How a connection stands, for whoever looks after it. */
export interface RepairState {
  last: KeptTest | null
  /** How many runs wait for it now. */
  waiting: number
}

/** What the system says about a connection after it has refused a call. */
export type Standing = 'refused' | 'taken'

/** What was tested: another one after each change. */
interface Mark {
  of: string
  isOfPeople: boolean
}

const keyOf = ({ areaId, connection }: Pick<RefusedConnection, 'areaId' | 'connection'>): string => JSON.stringify([areaId, connection])

export class ConnectionRepairs {
  private readonly times: RepairTimes
  private readonly closing = new AbortController()
  private rounds: Promise<void> = Promise.resolve()
  /** As far as this program knows, so that a call which nothing stands against costs no question to the database. */
  private refusedNow: ReadonlySet<string> = new Set()
  private readonly looking = new Map<string, Promise<Standing | null>>()
  /** What a test has said that did not say no. */
  private readonly lately = new Map<string, { standing: Standing | null; until: number }>()
  /** The requests that asked once more, and until when this program knows it. */
  private readonly onceMore = new Map<string, number>()

  constructor(
    private readonly deps: ConnectionRepairsDeps,
    times: Partial<RepairTimes> = {},
  ) {
    this.times = { ...REPAIR_TIMES, ...times }
  }

  start(): void {
    this.rounds = this.goRound()
  }

  async stop(): Promise<void> {
    this.closing.abort(new Error('The program ends.'))
    await this.rounds
  }

  /**
   * The number whose `workerSignal` the run gets when the connection is repaired; the same for the same request until then. Null: nothing speaks against a
   * call now, or the test of the connection does not say what the call said. `code`: what a call has just said. Without it, nothing is asked of the system.
   * When the test says that the system takes the connection, somebody may have repaired it while the call was out, so the same request asks once more.
   */
  async wait(areaId: string, wanted: WantedConnection & { code?: string }, by: { runId: string; requestKey: string }): Promise<string | null> {
    const { store, clock, isOn } = this.deps
    const { connection, kind, isMissing, code } = wanted
    if (!isOn(areaId)) return null
    if (!isMissing && code === undefined && !this.isRefusedNow(areaId, connection)) return null
    if (!isMissing && code !== undefined) {
      const standing = mayNeedRepair(code) ? await this.stands(areaId, connection) : null
      if (standing === null || (standing === 'taken' && this.hasAskedAgain(JSON.stringify([areaId, by.runId, by.requestKey])))) return null
    }
    return store.inArea(areaId, (tx) => waitForConnection(tx, { connection, kind, isMissing, wasRefused: code !== undefined }, by, randomUUID(), clock.now()), 'connection_repairs.wait')
  }

  /** Whether it counts as refused, as far as this program knows. Another one may have found out otherwise within the last round. */
  isRefusedNow(areaId: string, connection: string): boolean {
    return this.refusedNow.has(keyOf({ areaId, connection }))
  }

  private hasAskedAgain(request: string): boolean {
    const now = this.deps.clock.now().getTime()
    const has = (this.onceMore.get(request) ?? 0) > now
    if (!has) this.onceMore.set(request, now + this.times.onceMoreMs)
    return has
  }

  /**
   * A system has refused the sign-in of a call: whether the connection itself is refused, so that all who need it wait, or is taken. It is tested when
   * nobody has found that out yet, by one of the calls for all of them. Null: nobody can say it.
   */
  async stands(areaId: string, connection: string): Promise<Standing | null> {
    const { store, clock, isOn, log } = this.deps
    if (!isOn(areaId)) return null
    const key = keyOf({ areaId, connection })
    const running = this.looking.get(key)
    if (running) return running
    const look = async (): Promise<Standing | null> => {
      if ((await store.inArea(areaId, (tx) => getConnectionTest(tx, connection), 'connection_repairs.known'))?.refusedSince) return 'refused'
      const last = this.lately.get(key)
      if (last && last.until > clock.now().getTime()) return last.standing
      const found = await this.lookAt(areaId, connection, 0)
      if (found?.isRefused) return 'refused'
      const standing = found && isTaken(found.test) ? 'taken' : null
      this.lately.set(key, { standing, until: clock.now().getTime() + this.times.fineMs })
      return standing
    }
    // whoever made the call gets its own answer, whatever goes wrong here
    const looked = look()
      .catch((error: unknown) => {
        log.warn('connection_not_looked_at', { area: areaId, connection, error: errorName(error) })
        return null
      })
      .finally(() => this.looking.delete(key))
    this.looking.set(key, looked)
    return looked
  }

  /** A person tests a connection. What the test finds is kept, and the runs that waited go on when it is good. `test`: the way to ask the system. */
  async tested(asked: Pick<TestAsked, 'areaId' | 'connection'>, by: string, test: () => Promise<ConnectionTest | null>): Promise<ConnectionTest | null> {
    const { areaId, connection } = asked
    const { store, clock, isOn } = this.deps
    const [mark, at] = [isOn(areaId) ? await this.markOf(areaId, connection) : null, clock.now()]
    const found = await test()
    if (found && mark) await this.keep(areaId, connection, { mark, test: found, by, at, looks: 0 })
    return found
  }

  /**
   * For whoever wants to know whether the connection answers, such as an alert: the Runtime tests it now as itself, and what it finds is kept. Nothing leaves
   * over a connection that a person holds back.
   */
  async look(areaId: string, connection: string, signal: AbortSignal): Promise<void> {
    if (!(await this.deps.stopped({ areaId, connection }))) await this.lookAt(areaId, connection, 0, signal)
  }

  /** How each connection of the area stands that somebody has tested or for which a run waits. */
  async list(areaId: string): Promise<Map<string, RepairState>> {
    const [tests, waits] = await this.deps.store.inArea(areaId, async (tx) => [await listConnectionTests(tx), await countConnectionWaits(tx)] as const, 'connection_repairs.list')
    const states = new Map<string, RepairState>(tests.map((last) => [last.connection, { last, waiting: 0 }]))
    for (const [connection, waiting] of waits) states.set(connection, { last: states.get(connection)?.last ?? null, waiting })
    return states
  }

  /** Looks at what is due, and lets the runs go on for which nothing is wrong any more. */
  async round(): Promise<void> {
    const { store, clock, log } = this.deps
    const refused = await store.asAdministrator((tx) => listRefusedConnections(tx), 'connection_repairs.refused')
    this.refusedNow = new Set(refused.map(keyOf))
    const now = clock.now().getTime()
    for (const [key, { until }] of this.lately) if (until <= now) this.lately.delete(key)
    for (const [key, until] of this.onceMore) if (until <= now) this.onceMore.delete(key)
    // a system that does not answer holds up no other
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        for (let one = refused.shift(); one !== undefined && !this.closing.signal.aborted; one = refused.shift()) {
          const { areaId, connection } = one
          await this.lookAgain(one).catch((error: unknown) => log.warn('connection_not_looked_at', { area: areaId, connection, error: errorName(error) }))
        }
      }),
    )
    for (const { areaId, connection, kind } of await store.asAdministrator((tx) => listConnectionsWaitedFor(tx, this.tellAgain()), 'connection_repairs.waited_for')) {
      if (this.closing.signal.aborted) return
      await this.letGo(areaId, { connection, kind }).catch((error: unknown) => log.warn('runs_not_told', { area: areaId, connection, error: errorName(error) }))
    }
  }

  private async goRound(): Promise<void> {
    const { signal } = this.closing
    while (!signal.aborted) {
      await this.round().catch((error: unknown) => this.deps.log.warn('connection_repairs_failed', { error: errorName(error) }))
      await pause(this.deps.clock, this.times.roundMs, signal).catch(() => {})
    }
  }

  private async lookAgain({ areaId, connection, of, lookAt, looks }: RefusedConnection): Promise<void> {
    const { store, clock, stopped, isOn } = this.deps
    const mark = await this.markOf(areaId, connection)
    if (!mark) return
    const [now, isChanged] = [clock.now(), mark.of !== of]
    if (isOn(areaId) && !isChanged && now < lookAt) return
    // from now on this look is ours, and the other programs see nothing that has changed
    const isOurs = await store.inArea(areaId, (tx) => takeConnectionLook(tx, { connection, lookAt }, { until: new Date(now.getTime() + this.times.leaseMs), of: mark.of, isOver: !isOn(areaId) || mark.isOfPeople }), 'connection_repairs.take')
    if (!isOurs || !isOn(areaId) || mark.isOfPeople || (await stopped({ areaId, connection }))) return
    const round = isChanged ? 0 : looks + 1
    const found = await this.lookAt(areaId, connection, round, this.closing.signal)
    // somebody has tried to repair it, and it was not enough
    if (found?.isRefused && isChanged) await store.inArea(areaId, (tx) => this.tell(tx, connection, found.test), 'connection_repairs.still_refused')
  }

  /** The operators read it once: that the account of the area is gone stands in an entry of its own, with what an administrator does. */
  private async tell(tx: AreaTx, connection: string, { message = 'Its sign-in is refused.' }: ConnectionTest): Promise<void> {
    const about = { connection }
    if (await hasTrouble(tx, { code: ACCOUNT_TROUBLE, about })) return
    await addTrouble(tx, { code: REFUSED_TROUBLE, about, message: `The connection "${connection}" does not work: ${message} Runs that need it wait, and go on by themselves when it is repaired.`, at: this.deps.clock.now() })
  }

  /** The test of the Runtime itself. Null: there is nothing to test. A call that waits for it also gets its answer while the program ends, or its step would fail. */
  private async lookAt(areaId: string, connection: string, looks: number, signal?: AbortSignal): Promise<{ test: ConnectionTest; isRefused: boolean } | null> {
    const { store, clock, connectors } = this.deps
    const [mark, at] = [await this.markOf(areaId, connection), clock.now()]
    // of what each person signs in to with an account of their own, no test says anything for all of them
    if (!mark || mark.isOfPeople) return null
    const test = await connectors.test({ areaId, connection, forPerson: null, byItself: true, signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(this.times.testMs)]) })
    if (!test || signal?.aborted) return null
    return { test, isRefused: await this.keep(areaId, connection, { mark, test, by: null, at, looks }) }
  }

  /** Keeps what a test has found, and lets the runs go on when the system takes the connection. True: it is refused now. */
  private async keep(areaId: string, connection: string, { mark, test, by, at, looks }: { mark: Mark; test: ConnectionTest; by: string | null; at: Date; looks: number }): Promise<boolean> {
    const { store, clock, log } = this.deps
    // where no run waits for it, it is not looked after either
    const isRefused = mark.isOfPeople || !this.deps.isOn(areaId) ? false : isRefusedIn(test)
    const { looksMs, silentMs } = this.times
    const isQuick = isRefused === null || test.code === 'sign_in_not_possible'
    const kept = await store.inArea(areaId, async (tx) => {
      const now = await putConnectionTest(tx, { connection, of: mark.of, test, by, at, isRefused, looks, lookAt: new Date(clock.now().getTime() + (isQuick ? silentMs : looksMs[Math.min(looks, looksMs.length - 1)]!)) })
      if (now?.refusedSince && !now.was) await this.tell(tx, connection, test)
      // also one of a call that no test had confirmed
      if (now && !now.refusedSince && test.steps.some(({ question, state }) => question === 'sign_in' && state === 'yes')) {
        await deleteTrouble(tx, { code: REFUSED_TROUBLE, about: { connection } })
        const secret = (await getConnection(tx, connection))?.secret
        if (secret) await deleteTrouble(tx, newRefused(secret))
      }
      return now
    }, 'connection_repairs.keep')
    if (!kept) return false
    if (kept.refusedSince) {
      this.refusedNow = new Set([...this.refusedNow, keyOf({ areaId, connection })])
      if (!kept.was) log.warn('connection_refused', { area: areaId, connection, code: test.code ?? null })
      return true
    }
    if (kept.was) {
      log.info('connection_repaired', { area: areaId, connection, by, refused_for_s: Math.round((clock.now().getTime() - kept.was.getTime()) / 1000) })
      this.refusedNow = new Set([...this.refusedNow].filter((key) => key !== keyOf({ areaId, connection })))
      // what goes wrong here is done by the next round
      const row = await store.inArea(areaId, (tx) => getConnection(tx, connection), 'connection_repairs.kind')
      if (row) await this.letGo(areaId, { connection, kind: row.kind }).catch((error: unknown) => log.warn('runs_not_told', { area: areaId, connection, error: errorName(error) }))
    }
    return false
  }

  /** Wakes all runs that wait for a connection of this kind, when the settings have it. Each of them asks for the same again. */
  private async letGo(areaId: string, { connection, kind }: Pick<WantedConnection, 'connection' | 'kind'>): Promise<void> {
    const { store, clock, engine, connectors, isOn } = this.deps
    if (isOn(areaId) && (await connectors.of(areaId, connection))?.kind !== kind) return
    for (;;) {
      const waits = await store.inArea(areaId, (tx) => takeConnectionWaits(tx, { connection, kind }, { at: clock.now(), tellAgain: this.tellAgain(), limit: LIMIT }), 'connection_repairs.take_waits')
      await Promise.all(
        waits.map(async ({ id, runId }) => {
          const name = workerSignal(id)
          await engine.signal({ runId, name, signalId: name, value: null }).catch((error: unknown) => {
            // a run that no engine knows, such as one of a test, has nobody to tell
            if (!(error instanceof Error) || error.name !== 'UnknownRun') throw error
          })
        }),
      )
      if (waits.length > 0) await store.inArea(areaId, (tx) => endConnectionWaits(tx, waits.map(({ id }) => id)), 'connection_repairs.told')
      if (waits.length < LIMIT) return
    }
  }

  /** A program that ended between the two steps of telling has told nobody. */
  private readonly tellAgain = (): Date => new Date(this.deps.clock.now().getTime() - this.times.leaseMs)

  /** Null: the settings do not have it. */
  private async markOf(areaId: string, connection: string): Promise<Mark | null> {
    const { store, accounts, secrets, digest } = this.deps
    const found = await store.inArea(areaId, async (tx) => {
      const row = await getConnection(tx, connection)
      if (!row) return null
      const account = (await accounts.listIn(tx)).find((one) => one.connection === connection)
      const rows: Array<Awaited<ReturnType<typeof getSecret>>> = []
      for (const one of secretRows(row)) rows.push(await getSecret(tx, one.row))
      return { row, account, rows }
    }, 'connection_repairs.mark')
    if (!found) return null
    const { row, account, rows } = found
    // of a stored one its number. What lies elsewhere can change there without a word, so its value counts
    const shown = await Promise.all(rows.map((one) => (one === null || one.source === 'stored' ? (one?.version ?? null) : secrets.look(areaId, one.name).then(({ value }) => value, whyNot))))
    return { of: digest(JSON.stringify([digestOf(row), shown, account ? [account.state, account.connectedAt] : null])), isOfPeople: isOfPeople(row) }
  }
}

function whyNot(error: unknown): string {
  if (error instanceof SecretUnreadable) return error.code
  throw error
}

const errorName = (error: unknown): string => (error instanceof Error ? error.name : typeof error)
