/**
 * The interpreter with the real parts around it: the engine, the store, the record, the inbox and its clockwork, on a PostgreSQL of this
 * machine. Only the models, the business systems and the clock are made up.
 */
import { SQL } from 'bun'
import { withAsked } from '@nexgile/agent-spec/others'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { agentRequests, tellOfRoom } from '../../agent-step/index.ts'
import { type ActionGateway, type Clock, type ContentChecks, type ContentKind, type Json, type JsonObject, type KeptEvent, type ModelClient, type Question, type RunEvent, type RunEventType } from '../../contracts/index.ts'
import { type HarmDesk, harmDesk } from '../../content-checks/index.ts'
import { type ContentNote, saysSomething } from '../../content-checks/note.ts'
import { BudgetDesk, type Budgets } from '../../budgets/index.ts'
import { MadeUpBoxes } from '../../box/testing/index.ts'
import { StoredCalculations } from '../../calculations/index.ts'
import { CodeDesk } from '../../code/index.ts'
import { type EngineNotice, migrateEngine, PostgresEngine } from '../../engine/index.ts'
import {
  cancelRun, CannotRun, checkedWorkflow, type Functions, type InterpreterServices, PROGRAM, registerInterpreter, type RunResult, type RunStart,
} from '../../interpreter/index.ts'
import { type PackageSource, peopleOfRuns, StoredFacts, StoredRulesInUse, ValuesOfPapers } from '../../gateway/index.ts'
import { createPrinter, type Printer } from '../../documents/index.ts'
import { Files, USUAL_FILE_RULES, type VirusScanner } from '../../files/index.ts'
import { StoredObservations } from '../../observations/index.ts'
import { InboxClockwork, PostgresApprovals, PostgresQuestions, StoredCaseFiles, StoredFilesToSend, tellsOfHarm } from '../../people/index.ts'
import type { PictureModels } from '../../pictures/index.ts'
import { StoredPlanTalk } from '../../plans/index.ts'
import { recordRetry, type RuntimeKeys, StoredRunRecord } from '../../record/index.ts'
import { StopKeeper, StopSwitches, StoredStops } from '../../stops/index.ts'
import { activateRelease, addRelease, addRun, addStart, type AreaTx, getActiveRelease, getRelease, getRun, giveFilesToRun, listSteps, putTrigger, type RunRow, sha256, type StepRow, takeCase } from '../../store/index.ts'
import { addTestRelease, createTestStore, type TestStore } from '../../store/testing/index.ts'
import { StoredAgentMemory } from '../../agent-memory/index.ts'
import { StoredKeptValues } from '../../kept-values/index.ts'
import { StoredSourceAnswers } from '../../knowledge/index.ts'
import type { BaseDesk, PlaceOfStep } from '../../knowledge-bases/from-runs.ts'
import { StoredBudgets, StoredRights } from '../../teams/index.ts'
import { StoredOthers } from '../../others/index.ts'
import { known, MadeUpProtectKeys, MemoryComputers, MemoryGateway, MemoryWorkbenches, ScriptedModel } from '../../testing/index.ts'
import { MemoryBases } from '../../testing/memory-bases.ts'
import { LiveTalks, type LiveTalksOptions, StoredChatTurns } from '../../conversations/index.ts'
import { StoredDeeds } from '../../deeds/index.ts'
import { Repeats, StoredRepeatSupport } from '../../repeats/index.ts'
import { type ProtectKeys, StoredProtectedFiles } from '../../protect/index.ts'
import { StoredWrittenFiles } from '../../written-files/index.ts'
import { StoredCallsAtWork, StoredEventWaits, StoredInnerRuns, StoredJournal } from '../index.ts'

export const KEYS: RuntimeKeys = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }

/** Goes as fast as the time of this machine, and jumps when a test does not want to wait. */
export class JumpingClock implements Clock {
  /** It begins on a day on which the entries of the examples hold and the made-up test reports are new, whatever day it is really. */
  private ahead = new Date('2027-01-04T08:00:00Z').getTime() - Date.now()
  now(): Date {
    return new Date(Date.now() + this.ahead)
  }
  forward(ms: number): void {
    this.ahead += ms
  }
  async waitUntil(time: Date, signal?: AbortSignal): Promise<void> {
    for (;;) {
      signal?.throwIfAborted()
      if (this.now() >= time) return
      await Bun.sleep(10)
    }
  }
}

/** Knowledge bases of which each run can have its own. */
export const basesOfRuns = (of: (runId: string) => BaseDesk): BaseDesk => ({
  isForTests: () => Promise.resolve(false),
  look: (place, ...args) => of(runOf(place)).look(place, ...args),
  change: (place, ...args) => of(runOf(place)).change(place, ...args),
  whatBecame: (place) => of(runOf(place)).whatBecame(place),
  forget: (place) => of(runOf(place)).forget(place),
  addressOf: ({ base, name, version }) => `memory:/${base}/${name}@${version}`,
})
const runOf = ({ scope: { runId } }: PlaceOfStep): string => runId

export interface Outside {
  gateway: ActionGateway
  models: ModelClient
  functions: Functions['call']
  /** What runs the scripts. Left out: each of them ends with an error. */
  boxes?: Pick<MadeUpBoxes, 'run' | 'state'>
  /** What looks for viruses in files. Left out: nothing does. */
  scanner?: VirusScanner
  /** The area does not work with files. */
  hasNoFiles?: boolean
  /** What makes pictures for agents. Left out: the area has no model for it. */
  pictures?: PictureModels
  /** What makes a PDF. Left out: the LibreOffice of this machine. */
  printer?: Printer
  /** The knowledge bases into which steps put documents. Left out: some that nobody looks at. */
  bases?: BaseDesk
  content: ContentChecks['check']
  /** Which topics an agent speaks about, and whether a text has to say something (GRD-5). Left out: no rule. */
  fitRules?: NonNullable<ContentChecks['fitRules']>
  reveal: ContentChecks['reveal']
  /** Left out: no step can open anything. */
  keepOpened?: NonNullable<ContentChecks['keepOpened']>
  /** The keys of the area. Left out: made-up ones for every step of the packages. */
  protectKeys?: ProtectKeys
  settledTo: NonNullable<ContentChecks['settledTo']>
  /** What knows whether an answer confirms a promise of which only somebody else speaks. Left out: nobody looks. */
  confirmed?: NonNullable<InterpreterServices['confirmed']>
  grants?: NonNullable<InterpreterServices['grants']>
  theirWord?: NonNullable<InterpreterServices['theirWord']>
  howItStands?: NonNullable<InterpreterServices['howItStands']>
  /** What knows whether an answer speaks of a file that did not come. Left out: nobody looks. */
  notAttached?: NonNullable<InterpreterServices['notAttached']>
  /** What says whose letter it is that a colleague has passed on. Left out: nobody does. */
  passedOn?: NonNullable<InterpreterServices['passedOn']>
  shownToPeople?: readonly ContentKind[]
  harm: HarmDesk
}

const nothingFound: ContentChecks['check'] = async ({ value }) => ({ verdict: 'pass', value: value as never, found: [], marks: [], raisesApproval: false, gaps: [] })
const nothingHidden: ContentChecks['reveal'] = async ({ value }) => ({ value: value as never, revealed: [], unknown: [] })

export class RunsWorld {
  readonly clock = new JumpingClock()
  readonly record: StoredRunRecord
  readonly journal: StoredJournal
  /** `cannot`: why nobody can open the release now. */
  readonly packages = new Map<string, { pkg: AgentPackage; releaseId: string; cannot?: CannotRun }>()
  /** What new runs of a package take now, by its name. Empty: there is no active release, as the clock of most tests needs none. */
  readonly active = new Map<string, AgentPackage>()
  readonly packageSource: PackageSource = {
    load: async (_area, digest) => {
      const found = this.packages.get(digest)
      return found && !found.cannot ? found.pkg : null
    },
    active: async (_area, name) => this.active.get(name) ?? null,
  }
  private readonly added = new Map<AgentPackage, Promise<string>>()
  outside: Outside = { gateway: new MemoryGateway({}), models: new ScriptedModel([]), functions: async () => ({ kind: 'done', output: 1 }), content: nothingFound, reveal: nothingHidden, settledTo: async () => null, harm: harmDesk() }
  /** What the area does with texts that can hurt people, as the test has it now. */
  readonly harm: HarmDesk = { tells: (...args) => this.outside.harm.tells(...args), answer: (...args) => this.outside.harm.answer(...args) }
  engine!: PostgresEngine
  services!: InterpreterServices
  waits!: StoredEventWaits
  live!: LiveTalks
  files!: Files
  private readonly printer = createPrinter(null)
  inner!: StoredInnerRuns
  /** The budgets of the area. Null: it has none. The calls of models and of other packages ask them: `start` lets every run begin. */
  budgets: Budgets | null = null
  desk!: BudgetDesk
  /** Of the runs that began with `isStart`. */
  repeats!: Repeats
  approvals!: PostgresApprovals
  questions!: PostgresQuestions
  /** Those of agents. Like a service of their own, they are still there when the program is another one. */
  readonly computers = new MemoryComputers()
  readonly observations: StoredObservations
  readonly workbenches = new MemoryWorkbenches()
  private readonly nobodysBases = new MemoryBases()
  readonly stops: StoredStops
  readonly switches: StopSwitches
  keeper!: StopKeeper
  /** What the keeper of the stops has warned of. */
  readonly warnings: string[] = []
  /** What the engines of this world told the operator. */
  readonly notices: EngineNotice[] = []
  private clockwork!: InboxClockwork

  private constructor(
    readonly t: TestStore,
    readonly sql: SQL,
    private readonly putAsideAfterMs: number | undefined,
  ) {
    this.observations = new StoredObservations({ store: t.store, keys: KEYS })
    this.record = new StoredRunRecord({ store: t.store, clock: this.clock, keys: KEYS, tell: tellsOfHarm(this.harm) })
    const onCallsTold = (areaId: string, runId: string, keys: readonly string[]) => void Promise.all(keys.map((callKey) => this.desk.endCall({ areaId, runId, callKey }))).catch((error: unknown) => void this.warnings.push(`calls ${String(error)}`))
    this.journal = new StoredJournal({ store: t.store, record: this.record, clock: this.clock, onCallsTold })
    this.stops = new StoredStops({ store: t.store, record: this.record, clock: this.clock })
    this.switches = new StopSwitches({ store: t.store, clock: this.clock })
  }

  /** `putAsideAfterMs`: a run that has waited for so long leaves the memory. Without it none does in the time of a test. */
  static async open({ putAsideAfterMs, countsTrips }: { putAsideAfterMs?: number; countsTrips?: boolean } = {}): Promise<RunsWorld> {
    const t = await createTestStore({ connections: 10, acquireTimeoutMs: 60_000, countsTrips })
    await migrateEngine({ databaseUrl: t.ownerUrl })
    const sql = new SQL(t.ownerUrl, { max: 2 })
    for (const [id, role] of [['lea', 'finance-lead'], ['hugo', 'finance-head']]) {
      await sql`insert into people (id, issuer, subject, email, name, created_at, last_seen_at) values (${id!}, 'https://id.example.com', ${id!}, ${`${id}@acme.test`}, ${id!}, now(), now())`
      await sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values ('finance', ${id!}, ${role!}, 'hand', 'test', now())`
    }
    const world = new RunsWorld(t, sql, putAsideAfterMs)
    await world.startProgram()
    return world
  }

  async startProgram(): Promise<void> {
    const { store } = this.t
    const { clock, record, journal } = this
    const engine = new PostgresEngine({
      databaseUrl: this.t.ownerUrl, objects: store.objects, clock, beatEveryMs: 50, deadAfterMs: 1_000, lookEveryMs: 20, maxInterruptions: 1_000, onRetry: retry => recordRetry({ store, record, clock }, retry), onNotice: notice => void this.notices.push(notice),
      ...(this.putAsideAfterMs !== undefined && { putAsideAfterMs: this.putAsideAfterMs }),
    })
    const content: ContentChecks = { check: (...args) => this.outside.content(...args), reveal: (...args) => this.outside.reveal(...args), keepOpened: (...args) => this.outside.keepOpened!(...args), knownIn: () => Promise.resolve([]), settledTo: (...args) => this.outside.settledTo(...args), fitRules: async (...args) => (await this.outside.fitRules?.(...args)) ?? null }
    const people = { store, record, engine, clock, content, log: { warn: () => {} } }
    this.engine = engine
    this.live = this.newLive(content)
    this.approvals = new PostgresApprovals(people)
    this.questions = new PostgresQuestions(people)
    this.clockwork = new InboxClockwork(people, { mail: null })
    this.waits = new StoredEventWaits({ store, engine, clock, content, keys: KEYS })
    const releases: InterpreterServices['releases'] & Pick<PackageSource, 'active'> = {
      active: this.packageSource.active,
      open: async (_areaId, digest) => {
        const found = this.packages.get(digest)
        if (!found) throw new CannotRun('There is no such release.')
        if (found.cannot) throw found.cannot
        return found.pkg
      },
    }
    const load = this.packageSource.load
    const others = new StoredOthers({ store, releases: { open: releases.open, load } })
    this.desk = new BudgetDesk({
      store, clock, releases: { load }, others, budgetsOf: () => this.budgets, dearestOf: () => ({ input: '10', output: '50' }), onMore: () => {}, wake: (_area, waiting) => tellOfRoom(engine, waiting),
      limitsOf: () => ({ budgetOf: ({ money, tokens }) => ({ costUsd: money.amount, tokens: tokens ?? null }), mostTokens: () => 1_000_000 }),
    })
    this.inner = new StoredInnerRuns({ store, clock, journal, releases, engine, approvals: this.approvals, budgets: this.desk, others })
    this.repeats = new Repeats({
      store, clock, record, content, releases: { load }, isTest: false, onWaits: () => {},
      onReady: start => void engine.start({ runId: start.scope.runId, program: PROGRAM, input: start as unknown as Json }),
    })
    const nobody = new MadeUpBoxes(() => ({ kind: 'refused', code: 'too_large', message: 'This test has no boxes.' }))
    const code = new CodeDesk({ store, clock, record, content, stops: this.stops, isHere: () => true, boxes: { state: nobody.state, run: call => (this.outside.boxes ?? nobody).run(call) } })
    const files = (this.files = new Files({ store, keys: KEYS, clock, rulesOf: () => ({ ...USUAL_FILE_RULES, scanner: this.outside.scanner ?? null }), onError: (error) => void this.warnings.push(String(error)) }))
    this.services = {
      code, writtenFiles: new StoredWrittenFiles({ store, keys: KEYS, clock, files, given: new StoredFilesToSend({ store, keys: KEYS, texts: new StoredCaseFiles({ store, keys: KEYS }), rulesFor: async () => 'nothing' }), isOn: () => this.outside.hasNoFiles !== true, office: null, printer: { print: (...args) => (this.outside.printer ?? this.printer).print(...args) } }), calculations: new StoredCalculations({ desk: code, store, keys: KEYS, clock, files, observations: this.observations }),
      protectedFiles: new StoredProtectedFiles({ store, keys: KEYS, clock, files, isOn: () => this.outside.hasNoFiles !== true }), protectKeys: { read: (...args) => (this.outside.protectKeys ?? this.madeUpKeys()).read(...args) },
      releases, record, journal, repeats: new StoredRepeatSupport({ store, record, releases: { load } }), engine, clock, questions: this.questions, approvals: this.approvals, runs: this.inner, others, events: this.waits, plans: new StoredPlanTalk({ store, record, keys: KEYS, clock }), agents: agentRequests({ dollarsFor: () => '1.10' }), stops: this.stops,
      rules: new StoredRulesInUse({ facts: new StoredFacts(store), releases, clock }), rights: new StoredRights({ store, clock }), budgets: new StoredBudgets({ store, clock }), room: this.desk, callsAtWork: new StoredCallsAtWork({ store, clock }), sources: new StoredSourceAnswers({ store, clock }), files: new StoredCaseFiles({ store, keys: KEYS }), papers: new ValuesOfPapers({ store, files: new StoredCaseFiles({ store, keys: KEYS }), observations: this.observations }), memory: new StoredAgentMemory({ store, clock, content, keys: KEYS }), kept: new StoredKeptValues({ store, clock, content, keys: KEYS }),
      models: { highestCost: (...args) => this.outside.models.highestCost(...args), call: (...args) => this.outside.models.call(...args) },
      gateway: { act: (...args) => this.outside.gateway.act(...args), wrongForReader: async (request) => (await this.outside.gateway.wrongForReader?.(request)) ?? [], heardFirst: async (request) => (await this.outside.gateway.heardFirst?.(request)) ?? [] },
      functions: { call: (...args) => this.outside.functions(...args) },
      pictureModels: { of: async (...args) => (await this.outside.pictures?.of(...args)) ?? null, make: (...args) => this.outside.pictures!.make(...args) },
      confirmed: { unfounded: async (...args) => (await this.outside.confirmed?.unfounded(...args)) ?? [] },
      grants: { unallowed: async (...args) => (await this.outside.grants?.unallowed(...args)) ?? [] },
      theirWord: { inTexts: async (...args) => (await this.outside.theirWord?.inTexts(...args)) ?? [] },
      howItStands: { inTexts: async (...args) => (await this.outside.howItStands?.inTexts(...args)) ?? [] },
      notAttached: { stillWithout: async (...args) => (await this.outside.notAttached?.stillWithout(...args)) ?? [], inTexts: async (...args) => (await this.outside.notAttached?.inTexts(...args)) ?? [] },
      passedOn: { tell: async (...args) => (await this.outside.passedOn?.tell(...args)) ?? null, colleagues: async (...args) => (await this.outside.passedOn?.colleagues(...args)) ?? (() => false) },
      bases: basesOfRuns(() => this.outside.bases ?? this.nobodysBases), content, harm: this.harm, computers: this.computers, workbenches: this.workbenches, people: peopleOfRuns(new StoredFacts(store)), deeds: new StoredDeeds({ store }), chats: new StoredChatTurns({ store, keys: KEYS, clock, live: this.live, observations: this.observations, cancel: (run) => cancelRun({ ...this.services, engine }, run) }),
    }
    this.keeper = new StopKeeper({ store, record, engine, clock, cancel: run => cancelRun({ ...this.services, engine }, run), log: { warn: (event, details) => void this.warnings.push(`${event} ${JSON.stringify(details)}`) } })
    registerInterpreter(engine, this.services)
    this.live.start()
    await engine.open()
  }

  /** The process ends in the middle of whatever it does, and another one goes on. */
  async restart(): Promise<void> {
    await this.engine.close({ graceMs: 0 })
    await this.live.stop()
    await this.files.stop()
    await this.startProgram()
  }

  /** What brings the answers to the windows, in this program or in another one of the same installation. */
  newLive(content: Pick<ContentChecks, 'reveal'>, more: Partial<LiveTalksOptions> = {}): LiveTalks {
    return new LiveTalks({ store: this.t.store, keys: KEYS, content, databaseUrl: this.t.ownerUrl, shownToPeople: () => this.outside.shownToPeople ?? [], onProblem: (error) => void this.warnings.push(`live ${String(error)}`), ...more })
  }

  private async add(pkg: AgentPackage, version: string): Promise<string> {
    const digest = sha256(`refunds ${version}`)
    this.packages.set(digest, { pkg, releaseId: await addTestRelease(this.t.store, 'finance', version) })
    return digest
  }

  /** Installs a release of another package, and gives its id. `isActive`: new runs take it from now on. */
  async install(pkg: AgentPackage, { isActive = true }: { isActive?: boolean } = {}): Promise<string> {
    const { name, version } = pkg.manifest
    const digest = sha256(`${name} ${version}`)
    const id = `finance-${name}-${version}`
    const at = this.clock.now()
    this.packages.set(digest, { pkg: withAsked(pkg), releaseId: id })
    await this.t.store.inArea('finance', async (tx) => {
      await addRelease(tx, { id, package: name, version, digest, format: 'nexgile.agents/v1', signer: 'test-key', signedAt: at, statement: { name, version }, archive: { digest: sha256(`archive ${name} ${version}`), size: 1000 }, needsConnections: [], keyIds: [], installedBy: 'operator-1', installedAt: at })
      if (isActive) await this.activate(id, tx)
    })
    return id
  }

  async activate(releaseId: string, tx?: AreaTx): Promise<void> {
    if (!tx) return this.t.store.inArea('finance', (own) => this.activate(releaseId, own))
    const release = (await getRelease(tx, releaseId))!
    const before = await getActiveRelease(tx, release.package)
    const result = await activateRelease(tx, { releaseId, instead: before?.releaseId ?? null, by: 'operator-1', reason: 'A test.', at: this.clock.now() })
    if (!result.isActive) throw new Error(`${releaseId} is not active`)
  }

  /** `isLookedAt`: the content checks go over the input before it is kept, as at a trigger. `isStart`: it stands among the starts, so it can be repeated. `program`: another one than new runs get. `files`: those that its input names, by its field. `above`: a plan has begun a run above it then. */
  async start(
    pkg: AgentPackage,
    input: JsonObject = {},
    { workflow = 'flow', startedAt = this.clock.now(), runId = Bun.randomUUIDv7(), isLookedAt = false, isStart = false, happenedAt, isTry = false, program = PROGRAM, files = {}, startedBy = { kind: 'person', id: 'mia' }, forPerson = null, above, beforeIt }: { /** With whose access it reads. */ forPerson?: string | null; workflow?: string; startedAt?: Date; runId?: string; isLookedAt?: boolean; isStart?: boolean; /** What a system over there has said, with `isStart`. */ happenedAt?: Date; isTry?: boolean; program?: string; files?: Record<string, string>; /** The last thing of the transaction in which the run is written. */ startedBy?: RunStart['startedBy']; above?: Date; beforeIt?: (tx: AreaTx) => Promise<void> } = {},
  ): Promise<string> {
    const { store } = this.t
    // two runs may begin with a new package at the same moment
    if (!this.added.has(pkg)) this.added.set(pkg, this.add(pkg, `1.0.${this.added.size}`))
    const digest = await this.added.get(pkg)!
    const { releaseId } = this.packages.get(digest)!
    const { caseId } = await store.inArea('finance', tx => takeCase(tx, { package: 'refunds', workflow, key: `case of ${runId}`, caseId: Bun.randomUUIDv7(), runId, until: new Date(startedAt.getTime() + 86_400_000), at: startedAt }))
    if (isTry) await this.sql`update cases set is_try = true where area_id = 'finance' and id = ${caseId}`
    let content: ContentNote | null = null
    if (isLookedAt) {
      const { value, ...note } = await this.outside.content({ areaId: 'finance', caseId, place: 'input', value: input })
      input = value as JsonObject
      if (saysSomething(note)) content = note
    }
    await store.inArea('finance', async tx => {
      if (above) await addRun(tx, { id: `above ${runId}`, caseId, releaseId, package: 'refunds', workflow, state: 'running', startedBy: { kind: 'schedule', id: 'nightly' }, input: { inline: {} }, at: above })
      await addRun(tx, {
        id: runId, caseId, releaseId, package: 'refunds', workflow, state: 'queued', startedBy, input: { inline: input }, at: startedAt, ...(above && { parentRunId: `above ${runId}` }),
        ...(pkg.workflows[workflow] && { deadlineAt: new Date(startedAt.getTime() + checkedWorkflow(pkg, workflow).deadlineMs) }),
      })
      const triggerId = `refunds.${workflow}.by-hand`
      if (isStart) await putTrigger(tx, { id: triggerId, package: 'refunds', workflow, kind: 'manual', settings: {}, nextAt: null, at: startedAt })
      if (isStart) await addStart(tx, { runId, triggerId, forPerson: null, accessKey: null, content: content as unknown as Json, at: startedAt, waits: false, ...(happenedAt && { happenedAt }) })
      await giveFilesToRun(tx, Object.entries(files).map(([field, id]) => ({ field, id })), { runId, caseId })
      await beforeIt?.(tx)
    })
    const start: RunStart = {
      scope: { areaId: 'finance', runId, caseId, releaseDigest: digest }, workflow, startedBy, forPerson, input, content, startedAt: startedAt.toISOString(), ...(happenedAt && { happenedAt: happenedAt.toISOString() }), level: 1, parentRunId: above ? `above ${runId}` : null,
    }
    await this.engine.start({ runId, program, input: start as unknown as Json })
    return runId
  }

  /** Until the engine says that the run is over. Then its end stands in the database. */
  /** `patienceMs`: a model of a vendor needs longer than a made-up one. */
  async over(runId: string, patienceMs?: number): Promise<RunResult> {
    await this.until(async () => (await this.engine.result(runId)) !== null, `the end of ${runId}`, patienceMs)
    const { observationIds, ...result } = (await this.journal.resultOf('finance', runId))!
    return result
  }

  async until(is: () => Promise<boolean> | boolean, what = 'something', patienceMs = 20_000): Promise<void> {
    const end = performance.now() + patienceMs
    while (!(await is())) {
      if (performance.now() > end) throw new Error(`Waited in vain for ${what}`)
      await Bun.sleep(5)
    }
  }

  cancel(runId: string, reason = 'A person canceled it.'): Promise<boolean> {
    return cancelRun({ ...this.services, engine: this.engine }, { areaId: 'finance', runId, parentRunId: null, reason })
  }

  private madeUpKeys(): MadeUpProtectKeys {
    return new MadeUpProtectKeys({ workflows: Object.fromEntries([...this.packages.values()].flatMap(({ pkg }, nth) => Object.entries(pkg.workflows).map(([id, workflow]) => [`${nth}-${id}`, workflow]))) })
  }

  /** A file that a person has given, and into which the Runtime has looked. */
  async handIn(name: string, bytes: string | Uint8Array, person = 'mia'): Promise<string> {
    const [content, by] = [typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes, { kind: 'person', id: person } as const]
    const begun = await this.files.begin({ areaId: 'finance', by, name, size: content.length })
    if (begun.kind === 'refused') throw new Error(begun.message)
    const received = await this.files.receive({ areaId: 'finance', id: begun.file.id, by, from: 0, bytes: (async function* () { yield content })() })
    if (received.kind === 'refused') throw new Error(received.message)
    return (await this.files.whenLookedAt('finance', received.file, 20_000)).id
  }

  row(runId: string): Promise<RunRow> {
    return this.t.store.inArea('finance', async tx => (await getRun(tx, runId))!)
  }

  steps(runId: string): Promise<StepRow[]> {
    return this.t.store.inArea('finance', tx => listSteps(tx, runId))
  }

  /** The states of the steps by their key, as the last attempt of each stands. */
  async states(runId: string): Promise<Record<string, string>> {
    return Object.fromEntries((await this.steps(runId)).map(({ key, state }) => [key, state]))
  }

  /** How many steps of a run the engine has kept. */
  async engineSteps(runId: string): Promise<number> {
    return ((await this.sql`select count(*)::int as n from agent_engine.steps where run_id = ${runId}`) as Array<{ n: number }>)[0]!.n
  }

  async kept(runId: string): Promise<KeptEvent[]> {
    const events: KeptEvent[] = []
    for (;;) {
      const page = await this.record.read({ areaId: 'finance', runId, after: events.length, limit: 500 })
      events.push(...page)
      if (page.length < 500) return events
    }
  }

  async events(runId: string): Promise<RunEvent[]>
  async events<T extends RunEventType>(runId: string, type: T): Promise<Array<Extract<RunEvent, { type: T }>>>
  async events(runId: string, type?: RunEventType): Promise<RunEvent[]> {
    return (await this.kept(runId)).map(({ event }) => known(event)).filter(event => type === undefined || event.type === type)
  }

  /** The question that waits in this run now. */
  async openQuestion(runId: string): Promise<Question | null> {
    const [open] = (await this.sql`select id from questions where area_id = 'finance' and run_id = ${runId} and state = 'open'`) as Array<{ id: string }>
    return open ? this.questions.get('finance', open.id) : null
  }

  /** The question of this run, once there is one. */
  async question(runId: string): Promise<Question> {
    let question: Question | null = null
    await this.until(async () => (question = await this.openQuestion(runId)) !== null, 'a question')
    return question!
  }

  /** Lets time pass, and does what the program does by itself then: reminders, stand-ins, last ends. */
  async forward(ms: number): Promise<void> {
    // The row says that a step waits a moment before the engine has kept from when on. Until then the time would pass before the wait begins
    await this.until(async () => ((await this.sql`select count(*)::int as n from agent_engine.steps where ended_at is null and run_id in (select id::text from runs where ended_at is null)`) as Array<{ n: number }>)[0]!.n === 0, 'the end of the steps that are at work')
    this.clock.forward(ms)
    await this.clockwork.round()
  }

  async drop(): Promise<void> {
    await this.engine.close()
    await this.live.stop()
    await this.files.stop()
    await this.sql.close()
    await this.t.drop()
  }
}
