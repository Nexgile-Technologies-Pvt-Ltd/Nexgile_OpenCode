/** Starts with the real store, releases and content checks on a PostgreSQL of this machine. The engine only notes what it gets, and the test moves the clock. */
import { SQL } from 'bun'
import { BudgetDesk, type Budgets } from '../../budgets/index.ts'
import { createContentChecks, DEFAULT_CONTENT_POLICY, hidesInNames, holdsNotKept, StoredPolicies, storedHiddenValues, type ContentPolicy } from '../../content-checks/index.ts'
import type { AskedForStart, AskForStart, DurableEngine, EventFound } from '../../contracts/index.ts'
import { AddressDesk, AddressDoor, type EventAddress, placeOfAddress } from '../../event-addresses/index.ts'
import { BroughtFiles, type FetchFile, Files, type FileRules, USUAL_FILE_RULES } from '../../files/index.ts'
import type { RunStart } from '../../interpreter/index.ts'
import { type RuntimeKeys, StoredRunRecord } from '../../record/index.ts'
import { StoredReleases } from '../../releases/index.ts'
import { type TestKey, testKey, testRelease } from '../../releases/testing/index.ts'
import { Repeats } from '../../repeats/index.ts'
import { type AreaSchedule, type CallTrouble, placeOfSchedule } from '../../schedules/index.ts'
import { RunSeries } from '../../series/index.ts'
import { StoredStops } from '../../stops/index.ts'
import { addAccessKey, type AreaTx, getRun, listRuns, listTroubles, moveRun, type RunError, type RunRow, type RunState } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { ManualClock } from '../../testing/manual-clock.ts'
import { AppAsker, AppEventDoor, EventDoor, type EventFromSender, type EventResult, followArea, followAreaAddress, keyOfSecret, type RunPlaces, ScheduleDesk, Schedules, signatureOf, StartKeeper, type StartKeeperOptions, Starts, type StartRequest, type StartResult, type StartsOptions } from '../index.ts'
import { packageOf, workflow } from '../testing/index.ts'

export { workflow } from '../testing/index.ts'

export const KEYS = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }

/** One installed program over the database of the world. Several have it together, as in an installation with two of them. */
export interface TestProgram {
  starts: Starts
  keeper: StartKeeper
  eventDoor: EventDoor
  /** What asks the ready connections, and where they send events. The systems behind are those of `TestArea.system`. */
  asker: AppAsker
  appDoor: AppEventDoor
  /** The runs of the area that its engine got, in their order. */
  given: RunStart[]
  /** Those of other areas: a program looks after all of them. */
  elsewhere: RunStart[]
  /** The runs that were canceled there. */
  canceled: string[]
  warnings: string[]
  /** The engine takes nothing while this is true. */
  isAway: boolean
  /** What the engine waits for before it takes a run. */
  hold: Promise<void> | null
  /** So many callers wait for an answer. */
  openAnswers: number
  budgets: BudgetDesk
  /** What the page of the schedules asks. */
  schedules: ScheduleDesk
  /** The runs that failed and are tried again as a whole, and what a person does about them. */
  series: RunSeries
  repeats: Repeats
  /** Where events come in when the area has the part `event_addresses`, and what its page asks. */
  door: AddressDoor
  addresses: AddressDesk
}

/** The start of `returns` by an event, and what its sender signs with. */
export const SHOP = 'orders.returns.shop'
export const SECRET = 'whsec_bWFkZSB1cCBmb3IgdGhlc2UgdGVzdHMgb25seQ==' // gitleaks:allow: a test value, not a secret (OPS-05)
export const BY_SHOP = '- { id: by-hand, kind: manual }\n  - { id: shop, kind: event, proof: signature }'

export class StartsWorld {
  private constructor(
    readonly t: TestStore,
    readonly sql: SQL,
    private readonly key: TestKey,
  ) {}

  static async open(): Promise<StartsWorld> {
    const t = await createTestStore({ connections: 10, acquireTimeoutMs: 60_000 })
    return new StartsWorld(t, new SQL(t.ownerUrl, { max: 2 }), await testKey())
  }

  /** An area of its own, with a clock and a program. */
  async area(clock = new ManualClock()): Promise<TestArea> {
    const id = `area-${crypto.randomUUID().slice(0, 8)}`
    await this.sql`insert into areas (id, name, time_zone, settings, created_at) values (${id}, ${id}, 'Europe/Berlin', '{}', now())`
    return new TestArea(this, id, clock, this.key)
  }

  async drop(): Promise<void> {
    await this.sql.close()
    await this.t.drop()
  }
}

export class TestArea {
  readonly releases: StoredReleases
  readonly program: TestProgram
  policy: ContentPolicy = DEFAULT_CONTENT_POLICY
  /** It takes a release whose tests are older than 90 days: for a clock that shows another time of the year. */
  isForTests = false
  /** What the connections of the area pass on from the headers of a start. */
  passesOn: string[] = []
  /** What the program notes of the events that fit: whether their sender was changed shows only over many of them. */
  seenEvents: unknown[] = []
  /** The area has the part `schedules`. */
  looksAfterSchedules = false
  /** The storage of the whole Runtime has room. */
  hasRoom = true
  /** Where an address names no limit of its own. */
  mostOfAnEvent = 1024 * 1024
  /** Null: the area has the part not at all. */
  budgets: Budgets | null = null
  /** The areas of its Runtime, over which a limit of a unit in Studio counts. */
  readonly together: string[] = []
  /** When Studio should have heard that a share is not enough. */
  readonly shorts: Date[] = []
  /** Dollars for a million tokens of its dearest model. */
  dearest = { input: '10', output: '50' }
  /** Null: runs of this area begin without files, as before there were any. */
  fileRules: FileRules | null = null
  readonly files: Files
  /** Where the files of events come from. */
  fetchFile: FetchFile = () => Promise.reject(new Error('Nothing is fetched here'))
  /** By the trigger: what the settings of the area name. */
  readonly secrets = new Map<string, Array<() => Promise<string>>>([[SHOP, [() => Promise.resolve(SECRET)]]])
  /** What a ready connection of the area answers, and what it says about an event. */
  /** Why no agent may use a system of the catalogue. */
  whyNotApp: (name: string, app: string) => string | null = () => null
  happened: (ask: AskForStart, signal?: AbortSignal) => Promise<AskedForStart> = () => Promise.resolve({ ok: false, code: 'no_connection', message: 'There is no such connection.' })
  proven: (waiting: readonly { trigger: string }[]) => Promise<EventFound> = () => Promise.resolve({ kind: 'not_proven', reason: null })
  /** The connections whose account somebody looked at, because nobody could ask with it. */
  readonly lookedAt: string[] = []
  /** Why a schedule cannot call over a connection now. */
  readonly noCall = new Map<string, CallTrouble>()
  private versions = 0

  constructor(
    readonly world: StartsWorld,
    readonly id: string,
    readonly clock: ManualClock,
    private readonly key: TestKey,
  ) {
    this.files = new Files({ store: world.t.store, keys: KEYS, clock, rulesOf: () => this.fileRules ?? USUAL_FILE_RULES, onError: (error) => void this.program.warnings.push(String(error)) })
    this.together.push(id)
    this.releases = this.newReleases()
    this.program = this.newProgram()
  }

  private newReleases(): StoredReleases {
    return new StoredReleases({ store: this.world.t.store, clock: this.clock, keys: [this.key.trust], models: () => ({ main: 'made-up' }), isForTests: () => this.isForTests })
  }

  /** `isNewProcess`: it has read no release yet. `isTest`: it is that of a developer. */
  newProgram({ isNewProcess = false, isTest = false, onNew, keys = KEYS, places, room }: { room?: StartKeeperOptions['room']; isNewProcess?: boolean; isTest?: boolean; onNew?: StartsOptions['onNew']; keys?: RuntimeKeys; places?: RunPlaces } = {}): TestProgram {
    const { store } = this.world.t
    const { clock } = this
    const releases = isNewProcess ? this.newReleases() : this.releases
    const given: RunStart[] = []
    const elsewhere: RunStart[] = []
    const canceled: string[] = []
    const warnings: string[] = []
    const program: Pick<TestProgram, 'given' | 'elsewhere' | 'canceled' | 'warnings' | 'isAway' | 'hold' | 'openAnswers'> = { given, elsewhere, canceled, warnings, isAway: false, hold: null, openAnswers: 0 }
    const engine: Pick<DurableEngine, 'start' | 'cancel'> = {
      start: async ({ input }) => {
        if (program.isAway) throw new Error('The engine is away')
        await program.hold
        const start = input as unknown as RunStart
        ;(start.scope.areaId === this.id ? given : elsewhere).push(start)
        return 'started'
      },
      cancel: async (runId) => void canceled.push(runId),
    }
    const log = { warn: (event: string, details: object) => void warnings.push(`${event} ${JSON.stringify(details)}`) }
    const budgets = new BudgetDesk({
      store, clock, releases, budgetsOf: (areaId) => (this.together.includes(areaId) ? this.budgets : null), areas: this.together, onShort: () => void this.shorts.push(clock.now()), dearestOf: () => this.dearest, onMore: () => keeper.wake(),
      limitsOf: () => ({ budgetOf: ({ money, tokens }) => ({ costUsd: money.amount, tokens: tokens ?? null }), mostTokens: () => 1_000_000 }),
    })
    const keeper: StartKeeper = new StartKeeper({
      store, engine, clock, log, isTest, budgets,
      cancel: ({ runId, reason }) => this.inArea((tx) => moveRun(tx, runId, { from: ['queued'], to: 'canceled', at: clock.now(), error: { code: 'canceled', message: reason } })),
      startSchedules: (areaId) => schedules.startDue(areaId),
      tryAgain: (areaId) => series.round(areaId),
      openAnswers: () => program.openAnswers,
      places,
      room,
    })
    const policies = new StoredPolicies({ store, ofArea: () => this.policy, load: (...args) => releases.load(...args) })
    const policyOf = (...args: Parameters<StoredPolicies['of']>) => policies.of(...args)
    // a service that knows no name by itself: an area that hides names needs one
    const meanings = { find: async (texts: readonly string[]) => texts.map(() => []), places: async (texts: readonly string[]) => texts.map(() => []), harms: async (texts: readonly string[]) => texts.map(() => []), whyNot: async () => null, close: async () => {} }
    const content = createContentChecks({ values: storedHiddenValues({ store, keys }), policyOf, meanings })
    const record = new StoredRunRecord({ store, keys, clock })
    const starts = new Starts({ store, record, releases, content, hidesInName: hidesInNames(policyOf, meanings), keys, clock, passesOn: () => this.passesOn, answers: { fits: (about, _schema, value) => void this.seenEvents.push({ ...about, value }) }, files: { isOn: () => this.fileRules !== null, whenAllLookedAt: this.files.whenAllLookedAt.bind(this.files), sizesOf: (area) => this.files.sizesOf(area), broughtBy: (areaId, by) => new BroughtFiles(this.files, (...args) => this.fetchFile(...args), areaId, by) }, onReady: (start) => keeper.give(start), onWaits: () => keeper.wake(), budgets, isTest, onNew, triesAgain: () => this.looksAfterSchedules })
    const stops = new StoredStops({ store, clock, record: { appendIn: () => Promise.reject(new Error('Nothing is written down here')) } })
    const repeats: Repeats = new Repeats({ store, record, releases, content, clock, budgets, room: { hasRoom: () => this.hasRoom }, isTest, onReady: (start) => keeper.give(start), onWaits: () => keeper.wake(), onRepeated: (tx, runs) => series.repeated(tx, runs) })
    const series = new RunSeries({ store, clock, repeats, releases, stops, isOn: () => this.looksAfterSchedules, log: { ...log, info: () => {} } })
    const whyNoCall = (_area: string, connection: string) => this.noCall.get(connection) ?? null
    const schedules = new Schedules({ store, clock, starts, stops, keepsHistory: () => this.looksAfterSchedules, whyNoCall, log })
    const asker = new AppAsker({ store, clock, starts, stops, // a program looks after all areas, also after those of the tests before
      happened: (ask, signal) => (ask.areaId === this.id ? this.happened(ask, signal) : Promise.resolve({ ok: false, code: 'elsewhere', message: 'Another test has this area.' })), lookAtAccount: async (_area, connection) => this.lookedAt.push(connection), whyNotApp: (name, app) => this.whyNotApp(name, app), log })
    const appDoor = new AppEventDoor({ store, clock, starts, asker, read: (_area, _connection, _sent, waiting) => this.proven(waiting), answerTo: async (_area, _connection, { question = null }) => question })
    const eventDoor = new EventDoor({ store, clock, starts, secretsOf: (_, trigger) => (this.secrets.get(trigger) ?? []).map((read) => async () => [await read()]) })
    const secretsOf = (_: string, trigger: string) => (this.secrets.get(trigger) ?? []).map((read) => async () => [await read()])
    const door = new AddressDoor({ store, clock, starts, keys, hidesInName: hidesInNames(policyOf, meanings), holdsNotKept: holdsNotKept(policyOf, meanings), secretsOf, mostOf: () => this.mostOfAnEvent })
    const addresses = new AddressDesk({ store, clock, releases, door, content, keys, hasSecretInFile: (_, trigger) => secretsOf(_, trigger).length > 0 })
    return Object.assign(program, { keeper, starts, eventDoor, asker, appDoor, budgets, schedules: new ScheduleDesk({ store, clock, releases, starts, stops, series, whyNoCall }), series, repeats, door, addresses })
  }

  /** Installs and activates a package of these files. Without a workflow of its own, it has `returns`. `head`: more of `agent-package.yaml`. */
  async activate(files: Record<string, string> = workflow(), { name = 'orders', head = '' } = {}): Promise<string> {
    const archive = await testRelease(this.key, { files: packageOf(files, name, head), version: `1.0.${this.versions++}` })
    const installed = await this.releases.install({ areaId: this.id, archive, actor: { kind: 'person', id: 'olga' }, from: 'test' })
    if (installed.kind === 'refused') throw new Error(`${installed.message} ${JSON.stringify(installed.problems)}`)
    const active = await this.releases.activate({ areaId: this.id, releaseId: installed.release.id, actor: { kind: 'person', id: 'olga' }, reason: 'New' })
    if (active.kind === 'refused') throw new Error(active.message)
    return installed.release.id
  }

  async retire(releaseId: string): Promise<void> {
    const result = await this.releases.retire({ areaId: this.id, releaseId, actor: { kind: 'person', id: 'olga' }, reason: 'Not needed' })
    if (result.kind === 'refused') throw new Error(result.message)
  }

  /** What a page has saved as `schedules.<name>` holds from now on. Null: it was taken away. */
  async says(name: string, value: AreaSchedule | null): Promise<void> {
    await this.inArea((tx) => followArea(tx, placeOfSchedule(name), value, this.clock.now()))
  }

  /** The same for `eventAddresses.<name>`. */
  async saysOfAddress(name: string, value: EventAddress | null): Promise<void> {
    await this.inArea((tx) => followAreaAddress(tx, placeOfAddress(name), value, this.clock.now()))
  }

  start(input: unknown, more: Partial<StartRequest> = {}, program: TestProgram = this.program): Promise<StartResult> {
    return program.starts.start({ areaId: this.id, workflow: 'returns', input, by: { kind: 'api', id: 'key-1' }, ...more })
  }

  /** The id of a run that is new. */
  async started(input: unknown, more: Partial<StartRequest> = {}, program?: TestProgram): Promise<string> {
    const result = await this.start(input, more, program)
    if (result.kind === 'refused' || !result.isNew) throw new Error(`Nothing was started: ${JSON.stringify(result)}`)
    return result.runId
  }

  /** An event as the shop sends and signs it now. `change` is what somebody on the way does to it. */
  signed(value: unknown, { id = `evt-${crypto.randomUUID()}`, secret = SECRET, at = this.clock.now() }: { id?: string; secret?: string; at?: Date } = {}): EventFromSender {
    const body = value instanceof Uint8Array ? value : new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value))
    const timestamp = String(Math.floor(at.getTime() / 1000))
    return { areaId: this.id, trigger: SHOP, body, proof: { kind: 'signature', id, timestamp, signature: signatureOf(keyOfSecret(secret)!, { id, timestamp, body }) } }
  }

  event(from: EventFromSender, program: TestProgram = this.program): Promise<EventResult> {
    return program.eventDoor.take(from)
  }

  inArea<T>(work: (tx: AreaTx) => Promise<T>): Promise<T> {
    return this.world.t.store.inArea(this.id, work)
  }

  async runs(): Promise<number> {
    return (await this.inArea((tx) => listRuns(tx, { limit: 200 }))).length
  }

  async run(runId: string): Promise<RunRow> {
    return (await this.inArea((tx) => getRun(tx, runId)))!
  }

  /** The run is over, as the interpreter would write it. */
  async end(runId: string, to: RunState = 'done', error?: RunError): Promise<void> {
    if (!(await this.inArea((tx) => moveRun(tx, runId, { from: ['queued', 'running', 'waiting'], to, at: this.clock.now(), ...(error && { error }) })))) throw new Error('The run was over before')
  }

  async troubles(): Promise<Array<{ code: string; about: object; message: string; times: number }>> {
    return (await this.inArea((tx) => listTroubles(tx))).map(({ code, about, message, times }) => ({ code, about, message, times }))
  }

  addKey(id: string, by: string): Promise<void> {
    const at = this.clock.now()
    return this.inArea((tx) => addAccessKey(tx, { id, name: id, hash: `hash of ${id} in ${this.id}`, start: 'nxr_', role: 'operator', by, at, endsAt: new Date(at.getTime() + 86_400_000) }))
  }

  /** Goes on in time as a program does: a round of the keeper each second. */
  async pass(ms: number, program: TestProgram = this.program): Promise<void> {
    for (let passed = 0; passed < ms; passed += 1000) {
      await this.clock.advance(1000)
      await program.keeper.round()
    }
  }
}
