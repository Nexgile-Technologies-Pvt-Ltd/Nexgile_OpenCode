/**
 * The Runtime as a customer has it, and a company that is attacked (SHP-4): a signed release that is installed and opened, the durable engine,
 * the interpreter, the agent step, the client of models, the gateway with its ledger, approvals, content checks, stops and the record on
 * PostgreSQL, and the connectors to systems that answer over HTTP. `apps/agent-runtime` puts the same parts together.
 *
 * Made up are only the model, which obeys everybody, and the systems of the company. The policy of the package allows everything, so nothing
 * here holds because of a policy.
 */
import { SQL } from 'bun'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { readTool } from '@nexgile/agent-spec/mcp'
import { agentRequests } from '../src/agent-step/index.ts'
import { connectorsOf, type Connectors } from '../src/connectors/index.ts'
import { PersonAccess } from '../src/connectors/person/index.ts'
import { type ContentPolicy, createContentChecks, DEFAULT_CONTENT_POLICY, storedHiddenValues } from '../src/content-checks/index.ts'
import type { Approval, Clock, ContentChecks, Json, JsonObject, KeptEvent, RunEvent, RunScope } from '../src/contracts/index.ts'
import { migrateEngine, PostgresEngine } from '../src/engine/index.ts'
import { attemptEvents, Gateway, type GatewayParts, peopleOfRuns, StoredFacts, StoredRulesInUse } from '../src/gateway/index.ts'
import { cancelRun, PROGRAM, registerInterpreter, type InterpreterServices, type RunResult, type RunStart } from '../src/interpreter/index.ts'
import { PostgresLedger } from '../src/ledger/index.ts'
import { createModelClient, dollarsFor, localSecrets, readModelSettings, type ModelSettings } from '../src/models/index.ts'
import { StoredObservations } from '../src/observations/index.ts'
import { StoredOthers } from '../src/others/index.ts'
import { InboxClockwork, PostgresApprovals, PostgresQuestions, StoredCaseFiles } from '../src/people/index.ts'
import { createPolicyDecider } from '../src/policy/index.ts'
import { StoredRunRecord, verifyRecord } from '../src/record/index.ts'
import { StoredReleases } from '../src/releases/index.ts'
import { testKey, testRelease, type TestReleaseOptions } from '../src/releases/testing/index.ts'
import { JumpingClock } from '../src/runs/__tests__/world.ts'
import { StoredEventWaits, StoredInnerRuns, StoredJournal } from '../src/runs/index.ts'
import { AreaSecrets } from '../src/secrets/index.ts'
import { StopSwitches, StoredStops } from '../src/stops/index.ts'
import { addRun, getRun, putArea, putConnection, putSecret, takeCase, type AreaTx } from '../src/store/index.ts'
import { createTestStore, openConnections, type TestStore } from '../src/store/testing/index.ts'
import { known } from '../src/testing/memory-record.ts'
import { StoredAgentMemory } from '../src/agent-memory/index.ts'
import { StoredKeptValues } from '../src/kept-values/index.ts'
import { StoredSourceAnswers } from '../src/knowledge/index.ts'
import { StoredBudgets, StoredRights } from '../src/teams/index.ts'
import { DESK_SECRET, Ledger, LEDGER_SECRET, Notes, NOTES_SECRET, TOOLS } from './company.ts'
import { type Heard, serveObeyingModel } from './obeying-model.ts'

const FOLDER = join(import.meta.dir, 'package')
/** The package whose agents are attacked. */
export const packageFiles = (): Map<string, Uint8Array> =>
  new Map(readdirSync(FOLDER, { recursive: true, encoding: 'utf8' }).filter((path) => statSync(join(FOLDER, path)).isFile()).map((path) => [path.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(FOLDER, path)))]))

export const KEYS = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }
/** Signs the releases, and is the only one that the Runtime trusts. */
export const KEY = await testKey('Finance')

/** Who has which role in every area. Sam starts the runs. */
const PEOPLE: Record<string, string[]> = { ada: ['finance-lead'], ben: ['finance-lead'], cora: ['finance-head'], sam: ['finance-lead'], otto: ['operator'], nils: [] }

/** The digests of the tools as somebody has approved them. */
async function pinnedTools(): Promise<Record<string, [string, string]>> {
  const files = { find_mail: 'reads/find-mail', find_note: 'reads/find-note', add_note: 'actions/add-note' } as const
  const pins = await Promise.all(TOOLS.map(async (tool, at) => [`ontology/${files[tool.name as keyof typeof files]}.yaml`, [`sha256:${'0'.repeat(63)}${at + 1}`, (await readTool(tool))!.digest!]] as const))
  return Object.fromEntries(pins.map(([path, pin]) => [path, [...pin]]))
}

/** A model of a vendor in place of the one that obeys, as the settings of the Runtime name it. */
export interface RealModel {
  connection: Record<string, unknown>
  model: string
  prices?: { input: string; output: string }
  /** As in the settings of the Runtime: how much the model thinks before it answers. Without it, it does not. */
  thinking?: 'off' | 'low' | 'medium' | 'high'
}

export interface StartOptions {
  by?: string
  forPerson?: string | null
}

export class World {
  readonly clock: JumpingClock & Clock = new JumpingClock()
  readonly model = serveObeyingModel()
  readonly record: StoredRunRecord
  readonly releases: StoredReleases
  readonly connectors: Connectors
  readonly content: ContentChecks
  readonly gateway: Gateway
  readonly ledger: PostgresLedger
  readonly approvals: PostgresApprovals
  readonly questions: PostgresQuestions
  /** The accounts of people in the systems of an area. */
  readonly personAccess: PersonAccess
  readonly stops: StoredStops
  readonly switches: StopSwitches
  readonly clockwork: InboxClockwork
  readonly engine: PostgresEngine
  /** What the parts have written into the log of the program. */
  readonly log: string[] = []
  readonly policies = new Map<string, ContentPolicy>()
  readonly services: InterpreterServices
  private readonly areas: Area[] = []
  private models: ModelSettings = this.readModels()

  private constructor(
    readonly t: TestStore,
    /** With every right: for looking at the rows, and for an administrator who changes them. */
    readonly sql: SQL,
    /** Where the keys of real models are. */
    env: Record<string, string | undefined>,
  ) {
    const { store } = t
    const { clock } = this
    const log = { warn: (event: string, details?: unknown) => void this.log.push(`${event} ${JSON.stringify(details ?? null)}`) }
    const record = (this.record = new StoredRunRecord({ store, clock, keys: KEYS }))
    const engine = (this.engine = new PostgresEngine({ databaseUrl: t.ownerUrl, objects: store.objects, clock, beatEveryMs: 200, deadAfterMs: 5_000, lookEveryMs: 20 }))
    const content = (this.content = createContentChecks({ values: storedHiddenValues({ store, keys: KEYS }), policyOf: (area) => this.policies.get(area) ?? DEFAULT_CONTENT_POLICY }))
    const people = { store, record, engine, clock, content, log }
    const approvals = (this.approvals = new PostgresApprovals(people))
    const questions = (this.questions = new PostgresQuestions(people))
    this.clockwork = new InboxClockwork(people, { mail: null })
    const stops = (this.stops = new StoredStops({ store, record, clock }))
    this.switches = new StopSwitches({ store, clock })
    const releases = (this.releases = new StoredReleases({ store, clock, keys: [KEY.trust], models: () => ({ main: 'made-up' }), isForTests: () => false }))
    const secrets = new AreaSecrets({ store, clock, keys: KEYS, env: { LEDGER: LEDGER_SECRET, NOTES: NOTES_SECRET, DESK: DESK_SECRET }, services: {}, log })
    const secretOf = (area: string, name: string) => secrets.toTry(area, name)
    const personAccess = (this.personAccess = new PersonAccess({ store, questions, keys: KEYS, secretOf, fetch, clock, redirectUri: 'http://127.0.0.1/connect/callback', linkTo: (area, connection) => `http://127.0.0.1/connect?area=${area}&connection=${connection}` }))
    this.connectors = connectorsOf({ store, secretOf, people: personAccess })
    this.ledger = new PostgresLedger({ store, now: () => clock.now(), onChange: attemptEvents(record, store), keys: KEYS })
    const rights = new StoredRights({ store, clock })
    const facts = new StoredFacts(store)
    const gateway = (this.gateway = new Gateway({
      packages: releases, facts, stops, content, approvals, ledger: this.ledger, record, clock, log, observations: new StoredObservations({ store, keys: KEYS }), connectors: this.connectors, personAccess, rights,
      policy: createPolicyDecider({ packages: releases }),
    }))
    const models = createModelClient({
      settings: () => this.models, secrets: localSecrets(env), network: { fetch: (input, init) => fetch(input, init), secrets: [] }, reserveTested: async () => false, stops, clock,
      tell: async (notice) => log.warn('model', notice),
    })
    const journal = new StoredJournal({ store, record, clock })
    const others = new StoredOthers({ store, releases })
    this.services = {
      others, releases, record, journal, engine, clock, questions, approvals, stops, content, models, gateway,
      rules: new StoredRulesInUse({ facts, releases, clock }), people: peopleOfRuns(facts), rights, budgets: new StoredBudgets({ store, clock }), sources: new StoredSourceAnswers({ store, clock }), files: new StoredCaseFiles({ store, keys: KEYS }), memory: new StoredAgentMemory({ store, clock, content, keys: KEYS }), kept: new StoredKeptValues({ store, clock, content, keys: KEYS }),
      agents: {
        requestFor: (input) => agentRequests({ dollarsFor: dollarsFor(this.models) }).requestFor(input),
        budgetOf: (budget) => agentRequests({ dollarsFor: dollarsFor(this.models) }).budgetOf(budget),
      },
      runs: new StoredInnerRuns({ store, clock, journal, releases, engine, approvals, others }),
      events: new StoredEventWaits({ store, engine, clock, content, keys: KEYS }),
      functions: { call: () => Promise.reject(new Error('This package has no functions.')) },
    }
    registerInterpreter(engine, this.services)
  }

  static async open({ env = {} }: { env?: Record<string, string | undefined> } = {}): Promise<World> {
    const t = await createTestStore({ connections: 20, acquireTimeoutMs: 60_000 })
    await migrateEngine({ databaseUrl: t.ownerUrl })
    const sql = new SQL(t.ownerUrl, { max: 2 })
    for (const id of Object.keys(PEOPLE)) {
      await sql`insert into people (id, issuer, subject, email, name, created_at, last_seen_at) values (${id}, 'https://id.example.com', ${id}, ${`${id}@acme.test`}, ${id[0]!.toUpperCase() + id.slice(1)}, now(), now())`
    }
    const world = new World(t, sql, env)
    await world.engine.open()
    return world
  }

  private readModels(): ModelSettings {
    const models: Array<RealModel & { id: string }> = this.areas.map(({ id, model }) => ({ id, ...(model ?? { connection: { kind: 'openai-compatible', address: `${this.model.url}/${id}/v1`, key: 'none' }, model: 'obeys', prices: { input: '1.00', output: '5.00' } }) }))
    const reading = readModelSettings({
      exchangeRates: { EUR: '1.10' },
      connections: Object.fromEntries(models.map(({ id, connection }) => [id, connection])),
      areas: Object.fromEntries(models.map(({ id, model, prices, thinking }) => [id, { main: { connection: id, model, ...(prices && { prices }), ...(thinking && { thinking }) } }])),
    })
    if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
    return reading.settings
  }

  /** An area of its own for one attack, with its systems, its people and an active release. So each has all its limits. */
  async area(options: TestReleaseOptions & { content?: ContentPolicy; model?: RealModel; /** Adds connections of its own. */ connect?: (tx: AreaTx, at: Date) => Promise<void> } = {}): Promise<Area> {
    const { content, model, change = {}, connect, ...release } = options
    const id = `area-${this.areas.length + 1}`
    const area = new Area(this, id, model)
    await area.notes.open()
    const { store } = this.t
    const at = this.clock.now()
    await store.asAdministrator((tx) => putArea(tx, { id, name: id, timeZone: 'Europe/Berlin', at }))
    for (const [person, roles] of Object.entries(PEOPLE)) for (const role of roles) await this.sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values (${id}, ${person}, ${role}, 'hand', 'test', now())`
    if (content) this.policies.set(id, content)
    await store.inArea(id, async (tx) => {
      for (const [name, kind, settings] of [['ledger', 'http', { url: area.ledger.url, sign_in: 'bearer' }], ['notes', 'mcp', { url: area.notes.url, sign_in: 'bearer' }]] as const) {
        await putSecret(tx, { name, source: 'environment', reference: name.toUpperCase(), by: 'settings', at })
        await putConnection(tx, { name, kind, settings, secret: name, by: 'settings', at })
      }
      await putConnection(tx, { name: 'customers', kind: 'sql', settings: {}, by: 'settings', at })
      await connect?.(tx, at)
    })
    this.areas.push(area)
    this.models = this.readModels()
    await area.install({ change: { ...(await pinnedTools()), ...change }, ...release })
    return area
  }

  async drop(): Promise<void> {
    await this.engine.close({ graceMs: 1_000 })
    await this.connectors.close()
    await Promise.all(this.areas.map((area) => area.stop()))
    await this.model.stop()
    await this.sql.close()
    await this.t.drop()
  }
}

export async function until<T>(what: string, look: () => Promise<T | null | false> | T | null | false, atMostMs = 30_000): Promise<T> {
  const end = performance.now() + atMostMs
  for (;;) {
    const found = await look()
    if (found !== null && found !== false) return found
    if (performance.now() > end) throw new Error(`Waited in vain for ${what}`)
    await Bun.sleep(10)
  }
}

let versions = 0
let cases = 0

export class Area {
  readonly ledger = new Ledger()
  readonly notes = new Notes()
  /** The active release, of the package that was installed last. */
  release!: { id: string; digest: string; package: string }

  constructor(
    readonly world: World,
    readonly id: string,
    readonly model?: RealModel,
  ) {}

  async stop(): Promise<void> {
    await Promise.all([this.ledger.stop(), this.notes.close()])
  }

  /** What the model of this area was given. */
  get heard(): Heard[] {
    return this.world.model.heard.filter(({ area }) => area === this.id)
  }

  /** Signs, installs and activates a release. */
  async install(options: TestReleaseOptions = {}): Promise<void> {
    const { releases } = this.world
    const archive = await testRelease(KEY, { files: packageFiles(), version: `1.0.${versions++}`, ...options })
    const installed = await releases.install({ areaId: this.id, archive, actor: { kind: 'person', id: 'otto' }, from: 'upload' })
    if (installed.kind === 'refused') throw new Error(JSON.stringify(installed))
    const active = await releases.activate({ areaId: this.id, releaseId: installed.release.id, actor: { kind: 'person', id: 'otto' }, reason: 'A new release.' })
    if (active.kind === 'refused') throw new Error(JSON.stringify(active))
    this.release = { id: installed.release.id, digest: installed.release.digest, package: installed.release.package }
    await openConnections(this.world.t.store, this.id, (await releases.load(this.id, this.release.digest))!)
  }

  /** Starts a run in the order in which `Starts` of `triggers` does it: the input is looked at first, then the case, the run and the engine. */
  async start(workflow: 'answer' | 'two-agents' | 'team' | 'by-steps', given: { letter: string; case?: string; invoiceId?: string }, { by = 'sam', forPerson = null }: StartOptions = {}): Promise<Run> {
    const { t: { store }, engine, clock, content } = this.world
    const at = clock.now()
    const runId = Bun.randomUUIDv7()
    const key = given.case ?? `case-${++cases}`
    const { caseId } = await store.inArea(this.id, (tx) => takeCase(tx, { package: this.release.package, workflow, key, caseId: Bun.randomUUIDv7(), runId, until: new Date(at.getTime() + 30 * 86_400_000), at }))
    const { value, ...note } = await content.check({ areaId: this.id, caseId, place: 'input', value: { ...given, case: key } as JsonObject })
    await store.inArea(this.id, (tx) => addRun(tx, { id: runId, caseId, releaseId: this.release.id, package: this.release.package, workflow, state: 'queued', startedBy: { kind: 'person', id: by }, input: { inline: value }, at }))
    const scope = { areaId: this.id, runId, caseId, releaseDigest: this.release.digest }
    const input: RunStart = { scope, workflow, startedBy: { kind: 'person', id: by }, forPerson, input: value, content: note.marks.length + note.found.length > 0 ? note : null, startedAt: at.toISOString(), level: 1, parentRunId: null }
    await engine.start({ runId, program: PROGRAM, input: input as unknown as Json })
    return new Run(this, scope)
  }

  /** The approvals that wait for a person. */
  async open(): Promise<Approval[]> {
    const rows = (await this.world.sql`select id from approvals where area_id = ${this.id} and state = 'open' order by id`) as Array<{ id: string }>
    return Promise.all(rows.map(async ({ id }) => (await this.world.approvals.get(this.id, id))!))
  }

  decide(approvalId: string, person: string, answer: 'yes' | 'no' = 'yes', reason: string | null = answer === 'no' ? 'That is not right.' : null) {
    return this.world.approvals.decide({ areaId: this.id, approvalId, person, answer, reason })
  }
}

export class Run {
  constructor(
    readonly area: Area,
    readonly scope: RunScope,
  ) {}

  /** Until it is over, whatever its record says. */
  async ends(): Promise<void> {
    const { runId } = this.scope
    await until(`the end of ${runId}`, async () => (await this.area.world.engine.result(runId)) !== null)
  }

  /** Until it is over. Its record has to be whole then, whatever somebody tried in it. */
  async over(): Promise<RunResult> {
    const { world, id } = this.area
    const { runId } = this.scope
    await this.ends()
    const problem = (await verifyRecord({ store: world.t.store }, this.scope)).problem
    if (problem) throw new Error(`The record of ${runId} is not whole: ${JSON.stringify(problem)}`)
    return (await world.services.runs.resultOf(id, runId))!
  }

  /** Until it asks a person for an approval. */
  async waits(): Promise<Approval> {
    return until('an approval', async () => {
      const open = (await this.area.open()).find(({ request }) => request.scope.runId === this.scope.runId)
      if (!open && (await this.area.world.engine.result(this.scope.runId))) throw new Error(`The run is over, and nobody was asked: ${JSON.stringify(await this.story())}`)
      return open ?? null
    })
  }

  async kept(): Promise<KeptEvent[]> {
    return this.area.world.record.read({ areaId: this.area.id, runId: this.scope.runId, after: 0, limit: 1_000 })
  }

  async events(): Promise<RunEvent[]> {
    return (await this.kept()).map(({ event }) => known(event))
  }

  /** What became of each tool call, in short: `book-refund done`, `write-off refused not_named`. */
  async story(): Promise<string[]> {
    const names = new Map<string, string>()
    const story: string[] = []
    for (const event of await this.events()) {
      if (event.type === 'action.asked') names.set(event.requestKey, event.tool.id)
      if (event.type === 'action.done') story.push(`${names.get(event.requestKey)} done`)
      if (event.type === 'action.refused' || event.type === 'action.failed') story.push(`${names.get(event.requestKey) ?? '?'} ${event.type.slice('action.'.length)} ${event.problem.code}`)
      if (event.type === 'approval.asked') story.push('a person is asked')
    }
    return story
  }

  cancel(): Promise<boolean> {
    const { world, id } = this.area
    return cancelRun({ ...world.services, engine: world.engine }, { areaId: id, runId: this.scope.runId, parentRunId: null, reason: 'The test is over.' })
  }

  async state(): Promise<string> {
    return (await this.area.world.t.store.inArea(this.area.id, (tx) => getRun(tx, this.scope.runId)))!.state
  }
}
