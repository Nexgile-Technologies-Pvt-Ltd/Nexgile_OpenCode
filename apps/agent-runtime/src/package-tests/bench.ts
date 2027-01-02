/**
 * Where the tests of a package run: the program itself, as in production, with an area for each run of a test. The area has the connections
 * and the models of the one area of the settings, its people are made up, and nothing else reaches it.
 *
 * What a customer has and a test has not: schedules and events of the package, emails, and the watch over the business systems.
 */
import { fillMemory } from '@nexgile/agent-runtime/agent-memory'
import { fillKept } from '@nexgile/agent-runtime/kept-values'
import type { Benches, JsonObject, ModelClient } from '@nexgile/agent-runtime/contracts'
import type { AroundCalls } from '@nexgile/agent-runtime/gateway'
import { settingsAt } from '@nexgile/agent-runtime/connectors'
import type { GitSettings } from '@nexgile/agent-runtime/connectors/git'
import type { FollowTimes } from '@nexgile/agent-runtime/connectors/a2a'
import { ANSWERS_OF_THE_TEST, type Bench, CannotTest, givenKept, type GivenFiles, type Judge, type JudgingPrices, modelJudge, OtherAnswers, type OtherInTest, RECORDED_AS, recordedConnections, RecordedSystems, type ReleaseBench, type Room } from '@nexgile/agent-runtime/evals'
import { callInItsTurn, connectionsIn, modelsOfLevels, pricesFor, reportValuesOf } from '@nexgile/agent-runtime/models'
import { type Functions, type InnerRuns, StepProblem } from '@nexgile/agent-runtime/interpreter'
import { MadeUpPictures } from '@nexgile/agent-runtime/pictures'
import { InboxClockwork, OPERATOR_ROLE } from '@nexgile/agent-runtime/people'
import { featuresOf } from '@nexgile/agent-runtime/releases'
import { giveRole, putApprovedPage, putConnection, putPerson, sha256, usedBy } from '@nexgile/agent-runtime/store'
import { functionsOf, withSystem } from '@nexgile/agent-runtime/workers'
import { madeUpRows } from '@nexgile/agent-spec/own-tables'
import type { LevelsPart } from '@nexgile/agent-spec/test-report'
import { type AgentPackage, durationMs, type PackageTest, pathText, readPart, startSchemaOf, type TestDocument, TestPagesSchema, type TestRepository, TestRepositoriesSchema, type TestStoredFile, VISITOR_ROLE } from '@nexgile/agent-spec/schema'
import type { Lent } from '../connections-for-tests.ts'
import type { ConnectionSettings } from '../connectors-part.ts'
import { enginePart } from '../engine-part.ts'
import { type AreaFeature, hasFeature } from '../features.ts'
import { startProgram, type PartsBase, type Program, type ProgramOptions } from '../program.ts'
import type { Part } from '../parts.ts'
import { KEYS_OF_TESTS } from '../protect-keys.ts'
import { releasesPart } from '../releases-part.ts'
import type { Runtime } from '../runtime.ts'
import { SettingsError, type AreaSettings, type Settings } from '../settings.ts'
import { SharedTime, TestClock } from './clock.ts'
import { basesOf, furnishBase, type TestBase } from './bases.ts'
import { type Shelf, TestDocuments } from './documents.ts'
import { OneWait } from './one-wait.ts'
import { searchFor, TestPages } from './pages.ts'
import { TestRepositories } from './repositories.ts'
import { type Tested, TestReleases, throwawayKey, type TestKey } from './release.ts'
import { openRunsOf, ProgramRoom } from './room.ts'
import { IN_TEST } from './in-test.ts'
import { isShared, openSystems } from './systems.ts'
import { RoomWorkers, type TestWorkers, TIMES_IN_TESTS } from './workers.ts'
import { Writes } from './writes.ts'

export interface ProgramBenchOptions extends Pick<ProgramOptions, 'log' | 'env' | 'fetch' | 'signal' | 'waitForDatabaseMs'> {
  /** How many rooms the program has when it starts. When they are used up, it starts again with new ones. */
  rooms?: number
  /** Where the action workers for the tests come to. Several benches can have the same. Without it, no test can call a function of one. */
  workers?: TestWorkers | null
  /** Other packages whose flows and agents the tested ones may use, by their names. Without one, a test answers itself in its place. */
  others?: ReadonlyMap<string, AgentPackage>
  /** What the Runtime lends to the tests of a draft: the secrets and the accounts of connections that stand on its pages. */
  lent?: Lent
  /** How long the end of a test may take, once it is over. */
  endRunsMs?: number
  /** Around every model that this program asks, such as the limit of money of a round (QUA-4). */
  around?(client: ModelClient): ModelClient
}

const ROOMS = 100
/**
 * Each room is an area of the program, with all that an area does by itself. So there come moments when a hundred of them ask for one of its few
 * connections to the database at once. Nobody looks at a page meanwhile, and on a computer with a lot to do a test would otherwise not run.
 */
const WAIT_FOR_CONNECTION_MS = 60_000
/** Usually a moment. */
const END_RUNS_MS = 30_000
/** A made-up system gets links to files as the real one does, whatever the area allows. */
const LINK_MINUTES = 10
/** A test that says what time it is begins at most so much later, and later by what the start of the program took. */
const LATE_MS = 30_000
/** One that says nothing begins now, or later by what the others let pass: after an approval that took hours, the program does not start anew. */
const LATE_TODAY_MS = 86_400_000
/** Three for each role: who starts a run may not approve what it does, an action can need two, and one more says no. */
const EACH_ROLE = 3
/** With this, the name of each area begins. */
const AREAS = 'test-'
const STARTER = 'person-who-starts'
/** Whoever has no role is not known in the area. No package names this one. */
const NO_ROLE = 'person-of-a-test'
/** Where a connection leads for which the test answers itself. Nothing is ever sent there. */
const NOWHERE = 'https://nowhere.test'
const NOWHERE_AS = { person: { authorize_url: `${NOWHERE}/agree`, token_url: `${NOWHERE}/token`, client_id: 'test' } }
/** The issuer of these people is no address, so it is that of no sign-in service. */
const ISSUER = 'test'

interface Running {
  program: Program
  time: SharedTime
  inbox: InboxClockwork
  /** An area without tests, for the model that judges: all areas have the same models. */
  judgeArea: string
  /** The areas that no test has had. */
  free: string[]
  /** How long its start took. Without it, no program would ever be there in time where a start takes longer than a test may be late, such as with a database far away. */
  startMs: number
  /** The people that the program knows, or is told about right now: rooms that need the same ones wait for one another. */
  people: Map<string, Promise<void>>
}

const peopleWith = (role: string): string[] => Array.from({ length: EACH_ROLE }, (_, index) => `${role}-${index + 1}`)

/** Every role that is named somewhere in it, without `role:`. */
function rolesIn(value: unknown, found = new Set<string>()): Set<string> {
  if (typeof value === 'string') {
    if (/^role:[a-z0-9-]+$/.test(value)) found.add(value.slice('role:'.length))
  } else if (typeof value === 'object' && value !== null) for (const inside of Object.values(value)) rolesIn(inside, found)
  return found
}

/** Of packages: each test asks for them, and a large one has a million values. */
const rolesOf = new WeakMap<AgentPackage, ReadonlySet<string>>()
/** The roles that a package names, and the operators, whom every area has: they are asked what a business system asks back. */
function rolesFor(pkg: AgentPackage, start: unknown): string[] {
  const roles = rolesOf.get(pkg) ?? rolesIn(pkg)
  rolesOf.set(pkg, roles)
  return [...roles.union(rolesIn(start)).add(OPERATOR_ROLE)].sort()
}

/** Whether each person has an account of their own there. */
const withPerson = (pkg: AgentPackage, name: string): boolean => pkg.connections?.connections[name]?.access === 'person'
/** Whether a package uses a connection. */
const isNamed = (pkg: AgentPackage, name: string): boolean => Object.hasOwn(pkg.connections?.connections ?? {}, name) || [...Object.values(pkg.reads), ...Object.values(pkg.actions)].some(({ connection }) => connection === name)
/** Whether it has an action of a connection. */
const actsIn = (pkg: AgentPackage) => (name: string): boolean => Object.values(pkg.actions).some(({ connection }) => connection === name)

/** A package with everything that the others use too, for what a test sets up: their systems, their documents and their people are there as well. */
function withUsedByOthers(pkg: AgentPackage, others: readonly AgentPackage[]): AgentPackage {
  if (others.length === 0) return pkg
  const all = [...others, pkg]
  const each = <T>(of: (one: AgentPackage) => Readonly<Record<string, T>>): Record<string, T> => Object.fromEntries(all.flatMap((one) => Object.entries(of(one)).map(([id, value]) => [one === pkg ? id : `${one.manifest.name}/${id}`, value])))
  const connections = Object.assign({}, ...all.map((one) => one.connections?.connections ?? {})) as NonNullable<AgentPackage['connections']>['connections']
  return { ...pkg, reads: each(({ reads }) => reads), actions: each(({ actions }) => actions), connections: { ...pkg.connections, connections } as NonNullable<AgentPackage['connections']> }
}

/** The rooms of a bench share their people. So one with a name or an address of their own is somebody else than the one of another test with the same account. */
const idOf = ({ account, name, email }: NonNullable<PackageTest['person']>): string => (name === undefined && email === undefined ? account : `${account} ${sha256(JSON.stringify([name ?? null, email ?? null])).slice(0, 16)}`)

/** With whom the person of a test talks, and as whom: one who has a role with which people may. */
function talkOf(pkg: AgentPackage, { agent, person }: PackageTest): { agent: string; person: string; roles: string[] } {
  const chat = Object.hasOwn(pkg.agents, agent!) ? pkg.agents[agent!]!.chat : undefined
  if (!chat) throw new CannotTest('bad_test', `Nobody can talk with the agent "${agent}": it has no "chat".`)
  const roles = (person?.roles ?? chat.open_to.slice(0, 1)).map((one) => one.slice('role:'.length))
  return { agent: agent!, person: person ? idOf(person) : peopleWith(roles[0]!)[0]!, roles }
}

/** What the systems begin with. The rows of tables that agents may ask stand in the package that the test runs. */
function withoutRows(pkg: AgentPackage, test: PackageTest): NonNullable<PackageTest['start']> {
  const rows = madeUpRows(pkg, test)
  return Object.fromEntries(Object.entries(test.start ?? {}).filter(([name]) => !rows.has(name)))
}

/** The values that a workflow keeps, and the tries of its starts: an area without these parts lacks only the pages on which people look at them, and a test looks for itself. */
const OF_PACKAGES: readonly AreaFeature[] = ['memory', 'schedules']
function giveParts(area: { features: AreaFeature[] }, packages: readonly AgentPackage[]): void {
  const asked = new Set(packages.flatMap(featuresOf))
  area.features.push(...OF_PACKAGES.filter((part) => asked.has(part) && !area.features.includes(part)))
}

/** What the test says that agents remember, as runs before it would have left it. */
const memoryOf = (pkg: AgentPackage, { memory = [] }: PackageTest) =>
  memory.map(({ agent, about, text }) => {
    const { about: field, keep } = pkg.agents[agent]!.memory!
    return { package: pkg.manifest.name, agent, about: field === undefined ? null : { field, value: about! }, text, keepMs: durationMs(keep)! }
  })

/** What a test leaves open: the program would go on with it. */
async function endRuns({ store, workflows }: Runtime, areaId: string): Promise<void> {
  const open = await store.inArea(areaId, (tx) => openRunsOf(tx), 'tests.open')
  for (const { id, parentRunId } of open) await workflows.cancel({ areaId, runId: id, parentRunId, reason: 'The test is over.' })
}

/**
 * The engine cancels a run as soon as its database is there, and waits for it without a limit (#1764). Until then the room would stay open, and
 * the time of all others stand still. After the limit it goes on doing so by itself: nothing begins in an area whose test is over.
 */
async function inTime(ending: Promise<void>, ms: number): Promise<void> {
  const late = Promise.withResolvers<never>()
  const timer = setTimeout(() => late.reject(new Error(`its runs were not ended within ${Math.round(ms / 1000)} seconds, as when the database is away`)), ms)
  try {
    await Promise.race([ending, late.promise])
  } finally {
    clearTimeout(timer)
  }
}

/** The parts without which nothing is missing in a test. What is due in the inbox is done by each room itself, at the moment when it is. */
const partsOf = (base: PartsBase): Part[] => [releasesPart(base), base.actions, base.workers, enginePart(base.engine, base.clock), base.stopKeeper, base.otherAgents, base.startKeeper, ...(base.knowledge ? [base.knowledge] : [])]

/** The time of a test jumps from look to look, so a task that is never finished is given up after few of them. */
const TASKS_IN_TESTS: Partial<FollowTimes> = { roundMs: 200, pausesMs: [5_000, 60_000, 3_600_000, 43_200_000] }

/** Tests need an own database and a mode in which nobody works. The answer is the area whose connections and models they get. */
export function areaIn({ development, areas }: Settings): AreaSettings {
  if (!development) throw new SettingsError([{ field: 'development', message: 'is missing: tests of a package run in a Runtime of their own, in which every run is a test' }])
  if (areas.length !== 1) throw new SettingsError([{ field: 'areas', message: `has ${areas.length} areas. For tests it has one: each test gets an area like it` }])
  const [area] = areas as [AreaSettings]
  const stored = area.connections.filter(({ kind, test, secret }) => !IN_TEST.has(kind) && test !== undefined && secret === 'stored')
  // an administrator gives it to one area, and each test has its own
  if (stored.length > 0) throw new SettingsError(stored.map(({ name }) => ({ field: `areas.${area.id}.connections.${name}.secret`, message: 'is "stored", and no administrator is there in a test: name a file or a variable' })))
  return area
}

/**
 * The program closes every area that its settings do not name, and its engine goes on with every run that it finds. So the database has to be one for
 * tests. The answer: the areas of tests that are over and whose runs could not be ended. No program starts without them.
 */
async function areasLeftIn({ database: { ownerUrl } }: Settings): Promise<string[]> {
  if (!ownerUrl) return []
  const { areas } = await usedBy(ownerUrl)
  const other = areas.find(({ id }) => !id.startsWith(AREAS))
  if (other) throw new SettingsError([{ field: 'database', message: `belongs to a Runtime with the area ${JSON.stringify(other.id)}. Tests take a database of their own` }])
  return areas.flatMap(({ id, isAtWork }) => (isAtWork ? [id] : []))
}

/** The boxes of the area do the work, as a script of the package is tested in them. What a command sends to a site would be done outside, so none is reached. */
const reachingNothing = (benches: Benches): Benches => ({
  open: (call, signal) => benches.open({ ...call, sites: [] }, signal), ask: (...asked) => benches.ask(...asked), net: (...asked) => benches.net(...asked), close: (id) => benches.close(id),
})

export class ProgramBench implements Bench {
  /** The models of the area, for whoever judges or plays beside the agents. A request names no area. */
  readonly asked: Pick<ModelClient, 'call'> = {
    call: async (request, signal, watch) => {
      if (!this.running) await this.inTurn(async (turn) => this.running ?? (await this.begin(null, turn)))
      const { program, judgeArea } = this.running!
      return await program.runtime.models.call({ ...request, areaId: judgeArea }, signal, watch)
    },
  }
  /** The model of the role `judge`, in the program that has the test. */
  readonly judge: Judge = modelJudge(this.asked, () => '', (role) => this.modelOf(role))
  private readonly area: AreaSettings
  /** What a test may reach. The others are not even known in its area. */
  private readonly connections: ConnectionSettings[]
  private readonly documents = new TestDocuments()
  private readonly pages = new TestPages()
  private readonly repositories = new TestRepositories()
  private running: Running | null = null
  private key: Promise<{ key: TestKey; releases: TestReleases }> | null = null
  /** Of the rooms that are open, by their areas. */
  private readonly writes = new Map<string, Writes>()
  /** What lies in the tests themselves, by their areas. */
  private readonly shelves = new Map<string, ReadonlyMap<string, Shelf>>()
  /** What each area adds to the package that is installed there. */
  private readonly started = new Map<string, Tested['inTest']>()
  /** The answers of those tests that hold them, by their areas. */
  private readonly recorded = new Map<string, RecordedSystems>()
  /** What the tests answer in place of other packages, by their areas. */
  private readonly others = new Map<string, OtherAnswers>()
  /** The areas whose tests are over. */
  private readonly over = new Set<string>()
  /** What the vendors called their models, by the role that asked, and by its level where it has some: `main easy`. */
  private readonly versions = new Map<string, string>()
  private last: Promise<unknown> = Promise.resolve()
  /** How many have asked for a turn until now. */
  private turns = 0
  private readonly wait: OneWait
  /** The areas of an earlier bench stay in the database, with everything that happened in them. */
  private readonly prefix = `${AREAS}${crypto.randomUUID().slice(0, 8)}-`
  private areas = 0
  private inside = 0
  /** Settles when the last room is closed. */
  private empty = Promise.withResolvers<void>()

  constructor(
    private readonly settings: Settings,
    private readonly options: ProgramBenchOptions = {},
  ) {
    this.area = areaIn(settings)
    this.wait = new OneWait(options.waitForDatabaseMs)
    this.connections = this.area.connections.filter(({ kind, test }) => test !== undefined && !IN_TEST.has(kind))
  }

  whyNoWay(connection: string): string | null {
    return this.options.lent?.noWay.get(connection) ?? null
  }

  hasOwnSystems(pkg: AgentPackage): boolean {
    return !this.connections.some((one) => isNamed(pkg, one.name) && isShared(one, actsIn(pkg)))
  }

  isForTests(connection: string, pkg: AgentPackage): boolean | null {
    // what the package itself holds is the same in a test, and what stands in a base is said by the test
    const kind = pkg.connections?.connections[connection]?.kind
    if (this.shelfNames(pkg).includes(connection) || kind === 'documents' || kind === 'tables' || kind === 'knowledge') return true
    const found = this.area.connections.find(({ name }) => name === connection)
    return found ? found.test !== undefined : null
  }

  /** The connections to documents, to the web and to repositories. The settings of the area need not know one: then nobody has a SharePoint here, and tests run all the same. */
  private shelfNames(pkg: AgentPackage): string[] {
    const known = new Map(this.area.connections.map(({ name, kind }) => [name, kind]))
    return Object.entries(pkg.connections?.connections ?? {}).flatMap(([name, { kind }]) => (IN_TEST.has(kind) && (known.get(name) ?? kind) === kind ? [name] : []))
  }

  /** The documents, the pages and the repositories that the test names, one shelf for each connection to them. */
  private shelvesOf(pkg: AgentPackage, { start = {} }: PackageTest, areaId: string, now: () => Date): Map<string, Shelf> {
    const read = <T>(connection: string, what: string, schema: Parameters<typeof readPart<T>>[0], nothing: unknown = []): T => {
      const given = readPart(schema, start[connection] ?? nothing)
      if (!given.ok) throw new CannotTest('bad_test', `The ${what} of "${connection}" are not right: ${given.problems.map(({ path, message }) => `${pathText(['start', connection, ...path])}: ${message}`).join(' ')}`)
      return given.value
    }
    const sitesOf = (connection: string) => this.area.connections.find(({ name }) => name === connection)?.settings.sites
    // all are read first: a shelf stays open until its test is over
    const shelves = this.shelfNames(pkg).map((connection): [string, () => Shelf] => {
      const { kind, sites } = pkg.connections!.connections[connection]!
      if (kind === 'web') {
        const pages = read(connection, 'pages', TestPagesSchema)
        return [connection, () => this.pages.shelf({ areaId, connection, pages, sites, search: searchFor(pkg, connection), programs: this.forPrograms(connection) })]
      }
      if (kind === 'git') {
        const { repositories } = start[connection] === undefined ? { repositories: [] } : read<{ repositories: TestRepository[] }>(connection, 'repositories', TestRepositoriesSchema)
        const settings = this.area.connections.find(({ name }) => name === connection)?.settings as Partial<GitSettings> | undefined
        return [connection, () => this.repositories.shelf({ areaId, connection, repositories, settings, now })]
      }
      const nothing = kind === 'sftp' ? { files: [] } : []
      const holds = read<TestDocument[] | { documents?: TestDocument[]; files?: TestStoredFile[] }>(connection, kind === 'sftp' ? 'files' : 'documents', startSchemaOf(kind, start[connection] ?? nothing) as Parameters<typeof readPart<TestDocument[] | { documents?: TestDocument[]; files?: TestStoredFile[] }>>[0], nothing)
      return [connection, () => this.documents.shelf({ areaId, connection, kind: kind as 'sftp' | 'sharepoint', ...(Array.isArray(holds) ? { documents: holds } : holds), sites: sitesOf(connection), now })]
    })
    return new Map(shelves.map(([connection, open]) => [connection, open()]))
  }

  /** What a workbench gets in a test: the packages come from where the area has them, and nothing says how somebody signs in there. Null: the area has no workbenches. */
  private forPrograms(connection: string): { packages?: JsonObject } | null {
    if (!this.area.features.includes('workbench')) return null
    const given = this.area.connections.find(({ name }) => name === connection)?.settings.packages as Record<string, JsonObject> | undefined
    return given ? { packages: Object.fromEntries(Object.entries(given).map(([from, { login: _, ...mirror }]) => [from, mirror])) } : {}
  }

  /** The first model of a role here. Null: the area has none. */
  modelOf(role: string): string | null {
    const chosen = this.settings.models.areas[this.area.id]
    return chosen && Object.hasOwn(chosen, role) ? chosen[role]!.model : null
  }

  /** The models that worked, as a test report names them. */
  models(roles: readonly string[]): ReturnType<ReleaseBench['models']> {
    const chosen = this.settings.models.areas[this.area.id] ?? {}
    const hasValues = hasFeature(this.settings, this.area.id, 'models')
    return Object.fromEntries(roles.flatMap((role) => (Object.hasOwn(chosen, role) ? [[role, { name: chosen[role]!.model, version: this.versions.get(role) ?? null, ...(hasValues && { values: reportValuesOf(chosen[role]!) }) }]] : [])))
  }

  /** The models of the levels of a role, as a test report names them (MDL-3). */
  levelModels(role: string): LevelsPart['models'] {
    const { levels, ...normal } = this.settings.models.areas[this.area.id]![role]!
    const of = (name: string, model: string) => ({ name: model, version: this.versions.get(name) ?? null, values: reportValuesOf(normal) })
    return {
      normal: of(role, normal.model),
      ...(Object.fromEntries(modelsOfLevels(levels!).map(([level, { model }]) => [level, of(`${role} ${level}`, model)])) as { easy: LevelsPart['models']['easy'] }),
    }
  }

  /** What a model that judges costs here. */
  readonly judgingPrices: JudgingPrices = async (role) => {
    const choice = this.settings.models.areas[this.area.id]?.[role]
    const { prices } = choice ? await pricesFor(connectionsIn(this.settings.models, this.area.id)[choice.connection]!, choice) : { prices: null }
    return prices && { prices, thinks: choice!.thinking !== 'off' }
  }

  async open(pkg: AgentPackage, test: PackageTest, files: GivenFiles): Promise<Room> {
    // before it has a room: the time of the others would stand still
    const prepared = this.prepare(this.ownKey(), pkg, test)
    // whoever takes the turn hears of it
    prepared.catch(() => {})
    // in the order in which the tests come: one with a time of its own must not overtake those for which it is now
    const { archive, inTest, workflow, outputOf, functions, others, before, areaId, program: { runtime }, time, inbox, people, leave } = await this.inTurn(async (turn) => ({ ...(await prepared), ...(await this.place(test.at === undefined ? null : new Date(test.at), turn)) }))
    try {
      const own = recordedConnections(pkg, test)
      const answered = [...own, ...(others.releases.length > 0 ? [ANSWERS_OF_THE_TEST] : [])]
      const usedReal = before.flatMap(({ real }) => (real ? [real] : []))
      const all = withUsedByOthers(pkg, usedReal)
      giveParts(runtime.settings.areas.find(({ id }) => id === areaId)!, [pkg, ...usedReal])
      const recorded = test.recorded || own.length > 0 ? new RecordedSystems(pkg, test, () => runtime.clock.now()) : null
      if (recorded) this.recorded.set(areaId, recorded)
      const named = this.connections.filter(({ name }) => isNamed(all, name) && !answered.includes(name))
      const shelves = this.shelvesOf(all, test, areaId, () => runtime.clock.now())
      this.shelves.set(areaId, shelves)
      const bases = basesOf(pkg, test)
      const nobodys = Object.keys(test.start ?? {}).find((name) => !isNamed(all, name))
      if (nobodys !== undefined) throw new CannotTest('no_such_connection', `The test says with what "${nobodys}" begins, and this package has no such connection.${others.releases.length > 0 ? ` If it is one of ${others.releases.map(({ package: name }) => `"${name}"`).join(' or ')}, give the test that package.` : ''}`)
      const systems = await openSystems(named, withoutRows(pkg, test) as Parameters<typeof openSystems>[1], runtime.network.fetch, actsIn(all), shelves, bases.flatMap(({ connections }) => connections), this.options.lent?.accounts)
      try {
        const writes = new Writes(systems.systems, systems.nameOf)
        this.writes.set(areaId, writes)
        const { person } = test
        await this.furnish(runtime, areaId, { roles: [...new Set([pkg, ...before.flatMap(({ real }) => (real ? [real] : []))].flatMap((one) => rolesFor(one, test.start)))].sort(), person, people, urls: systems.urls, shelves, pkg: all, bases, answered })
        await fillMemory({ ...runtime, keys: runtime.settings.encryptionKeys, search: runtime.search.memory }, areaId, memoryOf(pkg, test))
        await fillKept({ ...runtime, keys: runtime.settings.encryptionKeys }, areaId, givenKept(pkg, test))
        // somebody without an account in the company has none at its systems either
        if (person && !person.roles?.includes(VISITOR_ROLE)) for (const [name, given] of await systems.accountsOf(person.account)) await runtime.personAccess.give(areaId, name, idOf(person), given)
        if (person) for (const name of answered) if (withPerson(pkg, name)) await runtime.personAccess.give(areaId, name, idOf(person), { access: 'nothing', refresh: null, seconds: null })
        for (const [name, given] of await systems.ownAccounts()) await runtime.areaAccess.give(areaId, name, STARTER, given)
        const actor = { kind: 'person' as const, id: STARTER }
        // whoever has named a service that makes boxes wants the scripts of the package tested in them
        if (this.settings.boxes) await runtime.code.turn(areaId, true, 'A test', actor)
        this.others.set(areaId, others)
        this.started.set(areaId, (installed) => (installed.manifest.name === pkg.manifest.name ? inTest(installed) : others.inTest(installed)))
        for (const one of before) await this.installOther(runtime, areaId, one, actor)
        const installed = await runtime.releases.install({ areaId, archive, actor, from: 'upload' })
        if (installed.kind === 'refused') throw new CannotTest('not_installed', `The package cannot be installed: ${installed.message}${(installed.problems ?? []).map(({ file, message }) => ` ${file}: ${message}`).join('')}`)
        const active = await runtime.releases.activate({ areaId, releaseId: installed.release.id, actor, reason: 'A test', isConfirmed: true })
        if (active.kind === 'refused') throw new CannotTest('not_active', `The package cannot be active: ${active.message}`)
        const { store, clock } = runtime
        const workers = functions.length === 0 ? null : new RoomWorkers(this.options.workers!, { areaId, exchange: runtime.workers, files: runtime.workerFiles, needs: functions, now: () => clock.now(), inArea: (work) => store.inArea(areaId, work, 'tests.worker'), madeBy: STARTER })
        const talk = test.talk ? talkOf(pkg, test) : null
        return new ProgramRoom({
          areaId, runtime, time, pkg, workflow, outputOf, agentAlone: test.agent ?? null, systems, recorded, others, writes, workers, files, talk,
          inbox, starter: person ? idOf(person) : (talk?.person ?? STARTER), isForStarter: person !== undefined || talk !== null,
          peopleOf: (role) => peopleWith(role),
          close: async () => {
            this.over.add(areaId)
            try {
              await inTime(endRuns(runtime, areaId), this.options.endRunsMs ?? END_RUNS_MS).finally(() => workers?.close()).finally(() => systems.close())
            } finally {
              this.writes.delete(areaId)
              leave()
            }
          },
        })
      } catch (error) {
        this.writes.delete(areaId)
        await systems.close().catch(() => {})
        throw error
      }
    } catch (error) {
      leave()
      throw error
    }
  }

  /** A release of another package, before the tested one: that one finds everything that it uses when it becomes active. */
  private async installOther(runtime: Runtime, areaId: string, { package: name, archive, real }: OtherInTest & { archive: Uint8Array }, actor: { kind: 'person'; id: string }): Promise<void> {
    const whose = real ? `The package "${name}", which the test was given,` : `What stands in for the package "${name}"`
    const installed = await runtime.releases.install({ areaId, archive, actor, from: 'upload' })
    if (installed.kind === 'refused') throw new CannotTest('not_installed', `${whose} cannot be installed: ${installed.message}${(installed.problems ?? []).map(({ file, message }) => ` ${file}: ${message}`).join('')}`)
    const active = await runtime.releases.activate({ areaId, releaseId: installed.release.id, actor, reason: 'A test', isConfirmed: true })
    if (active.kind === 'refused') throw new CannotTest('not_active', `${whose} cannot be active: ${active.message}`)
  }

  /** Made once, for all releases of this bench. */
  private ownKey(): NonNullable<ProgramBench['key']> {
    return (this.key ??= throwawayKey().then((key) => ({ key, releases: new TestReleases(key) })))
  }

  /** The release that the test installs. When the package uses own functions, their worker is there. */
  private async prepare(key: NonNullable<ProgramBench['key']>, pkg: AgentPackage, test: PackageTest) {
    const tested = await (await key).releases.of(pkg, test)
    const others = new OtherAnswers(pkg, test, this.options.others ?? new Map(), () => this.running?.time.clock.now() ?? new Date())
    const before = await Promise.all(others.releases.map(async (one) => ({ ...one, archive: await (await key).releases.ofOther(one) })))
    const all = [pkg, ...before.flatMap(({ real }) => (real ? [real] : []))]
    const functions = test.recorded ? [] : all.flatMap(functionsOf).filter(({ connection }) => this.connections.some(({ name, kind }) => name === connection && kind === 'worker'))
    if (functions.length > 0) {
      if (!this.options.workers) throw new CannotTest('worker_away', `The package uses functions of the connection "${functions[0]!.connection}", and no worker can come to these tests.`)
      await this.options.workers.ready(functions)
    }
    return { ...tested, functions, others, before }
  }

  /** The people of the package, and the connections, which lead to the systems of this test. */
  private async furnish({ store, clock }: Runtime, areaId: string, { roles, person, people, urls, shelves, pkg, bases, answered }: { pkg: AgentPackage; answered: readonly string[]; bases: readonly TestBase[]; roles: readonly string[]; person: PackageTest['person']; people: Running['people']; urls: ReadonlyMap<string, string>; shelves: ReadonlyMap<string, Shelf> }): Promise<void> {
    const at = clock.now()
    const own = person && { id: idOf(person), name: person.name ?? person.account, email: person.email ?? person.account }
    const needed = [STARTER, ...(own ? [own.id] : []), ...roles.flatMap(peopleWith)]
    const unknown = needed.filter((id) => !people.has(id))
    const known = store.asAdministrator(async (tx) => {
      // the account of the person is what a database knows them by, also when it is no address. Two tests can give one account two names: then nobody takes the address from the other
      // (`address_taken_at`), so each is from a sign-in service of their own
      for (const id of unknown) await putPerson(tx, { email: id.includes('@') ? id : `${id}@tests.test`, name: id, issuer: ISSUER, ...(own?.id === id && { ...own, issuer: `${ISSUER}:${id}` }), id, subject: id, at })
    }, 'tests.people')
    for (const id of unknown) people.set(id, known)
    await Promise.all([known, ...needed.map((id) => people.get(id))])
    await store.inArea(areaId, async (tx) => {
      for (const role of roles) for (const personId of peopleWith(role)) await giveRole(tx, { personId, role, by: ISSUER, at })
      if (person) for (const role of person.roles?.map((one) => one.slice('role:'.length)) ?? [NO_ROLE]) await giveRole(tx, { personId: own!.id, role, by: ISSUER, at })
      for (const { name, kind, settings, secret } of this.connections) {
        const url = urls.get(name)
        if (url !== undefined) await putConnection(tx, { name, kind, settings: kind === 'worker' ? withSystem(settings, url) : settingsAt(settings, url), secret: secret && name, by: ISSUER, at })
      }
      for (const name of answered) await putConnection(tx, { name, kind: RECORDED_AS, settings: { url: NOWHERE, sign_in: withPerson(pkg, name) ? NOWHERE_AS : 'none' }, secret: null, by: ISSUER, at })
      const everybody = [...roles, ...(person ? (person.roles?.map((one) => one.slice('role:'.length)) ?? [NO_ROLE]) : [])]
      for (const base of bases) await furnishBase(tx, base, { pkg, roles: everybody, by: ISSUER, at })
      for (const [name, shelf] of shelves) {
        await putConnection(tx, { name, kind: shelf.kind, settings: shelf.settings, secret: null, by: ISSUER, at })
        for (const page of shelf.approved()) await putApprovedPage(tx, page)
      }
    }, 'tests.furnish')
  }

  /** Stops the program. A room that is still open ends with it. */
  async close(): Promise<void> {
    await this.inTurn(() => this.stop())
  }

  // --- The program ----------------------------------------------------------------------------------------------------------------------------

  /** An area at the right time. Only in turn, so that nobody comes in while the program starts anew. */
  private async place(at: Date | null, turn: number): Promise<Running & { areaId: string; leave(): void }> {
    for (;;) {
      const wanted = at ?? new Date()
      const now = this.running?.time.clock.now().getTime() ?? 0
      const isLate = now > wanted.getTime() + (at ? LATE_MS + (this.running?.startMs ?? 0) : LATE_TODAY_MS)
      const isEarly = now < wanted.getTime()
      if (this.running && this.running.free.length > 0 && !isLate && !isEarly) break
      // nobody's time is set while they are at work
      if (this.inside > 0) await this.empty.promise
      else if (this.running && this.running.free.length > 0 && isEarly) this.running.time.set(wanted)
      else await this.begin(at, turn)
    }
    const running = this.running!
    const leaveTime = running.time.enter()
    this.inside++
    let isIn = true
    return {
      ...running,
      areaId: running.free.shift()!,
      leave: () => {
        if (!isIn) return
        isIn = false
        leaveTime()
        if (--this.inside > 0) return
        this.empty.resolve()
        this.empty = Promise.withResolvers()
      },
    }
  }

  private async begin(at: Date | null, turn: number): Promise<void> {
    await this.stop()
    this.running = await this.wait.start(turn, () => this.turns, (waitForDatabaseMs) => this.programAt(at, waitForDatabaseMs))
  }

  private async programAt(at: Date | null, waitForDatabaseMs: number): Promise<Running> {
    const { rooms = ROOMS, workers, endRunsMs: _ms, around: _, lent, ...options } = this.options
    const { settings, area } = this
    const areas = Array.from({ length: rooms + 1 }, () => `${this.prefix}${++this.areas}`)
    const [judgeArea, ...free] = areas as [string, ...string[]]
    const clock = new TestClock(at ?? undefined)
    const began = clock.now().getTime()
    const left = await areasLeftIn(settings)
    for (const id of left) this.over.add(id)
    areas.push(...left)
    // a test can talk with an agent and begin with a file, and says what stands in a knowledge base and in the tables, whatever the area itself has. A script fails by itself where there is no box
    const features = [...new Set([...area.features, 'chat' as const, 'connections' as const, 'files' as const, 'knowledge' as const, 'knowledge_facts' as const, 'sealed_box' as const, 'web' as const, 'flows' as const, 'questions' as const, 'across' as const])]
    const own: Settings = {
      ...settings,
      listen: { host: '127.0.0.1', port: 0 },
      development: { ...settings.development!, recording: null },
      mail: null,
      studio: null,
      telemetry: { record: null, openTelemetry: null },
      releases: { keys: [(await this.ownKey()).key.trust] },
      models: { ...settings.models, areas: Object.fromEntries(areas.map((id) => [id, settings.models.areas[area.id] ?? {}])), areaConnections: Object.fromEntries(areas.map((id) => [id, settings.models.areaConnections?.[area.id] ?? {}])) },
      areas: areas.map((id) => ({ ...area, id, name: id, features: [...features], connections: this.connections, files: { ...area.files, linkMinutes: area.files.linkMinutes ?? LINK_MINUTES }, events: [], releasesFolder: null, documentsFolder: null, roles: {} })),
    }
    const program = await startProgram(own, { ...options, waitForDatabaseMs, waitForConnectionMs: WAIT_FOR_CONNECTION_MS, pictureModels: new MadeUpPictures(), protectKeys: KEYS_OF_TESTS, ...(lent && { lentSecrets: lent.secrets }), computers: this.pages.computers, aroundBenches: reachingNothing, connectionsIn: 'database', clock, insteadOf: (id, name, connector) => this.shelves.get(id)?.get(name)?.around?.(connector) ?? connector, aroundCalls: this.aroundCalls, addressNow: () => `${this.running!.program.url}${settings.address.path}`, aroundFunctions: this.aroundFunctions, aroundRuns: this.aroundRuns, aroundModels: this.aroundModels, workerTimes: TIMES_IN_TESTS, followTimes: TASKS_IN_TESTS, documentsFetch: this.documents.fetch, web: this.pages.web, git: this.repositories, inTest: (area, installed) => this.started.get(area)?.(installed) ?? installed, parts: partsOf })
    const { store, record, engine, content, log, outside } = program.runtime
    for (const id of left) inTime(endRuns(program.runtime, id), this.options.endRunsMs ?? END_RUNS_MS).catch(() => {})
    return { program, judgeArea, free, startMs: clock.now().getTime() - began, people: new Map(), inbox: new InboxClockwork({ store, record, engine, content, clock, log, outside: outside.parts }, { mail: null }), time: new SharedTime(clock, () => (engine.clockWasSet(), workers?.timeWentOn())) }
  }

  /** Around each call of the program: what a write changes belongs to its attempt. */
  private readonly aroundCalls: AroundCalls = async (way, { areaId, connection, attemptId, operation, input }, send) => {
    // the ledger goes on asking what became of an action that nobody knows the end of
    if (this.over.has(areaId)) return { kind: 'not_sent', code: 'canceled', message: 'The test is over.' }
    const recorded = RecordedSystems.isOne(operation) ? this.recorded.get(areaId) : undefined
    if (recorded) return recorded.call(operation, input)
    if (OtherAnswers.isOne(operation)) {
      const others = this.others.get(areaId)
      if (others) return others.call(operation, input)
    }
    const writes = way === 'write' && attemptId !== null ? this.writes.get(areaId) : undefined
    return writes ? writes.around(connection, attemptId!, send) : send()
  }

  private readonly aroundFunctions = (functions: Functions): Functions => ({
    call: async (call, signal) => {
      const recorded = this.recorded.get(call.scope.areaId)
      if (!recorded?.isForAll) return functions.call(call, signal)
      const answer = recorded.function(call.function, call.input)
      return answer.kind === 'done' ? answer : { ...answer, again: false }
    },
  })

  /** Whoever calls another package hears what the test says of it, in its own words. */
  private readonly aroundRuns = (runs: InnerRuns): InnerRuns => ({
    start: async (asked) => {
      const refused = asked.other && this.others.get(asked.parent.scope.areaId)?.refusal(asked.other.package, asked.workflow, asked.input)
      if (refused) throw new StepProblem(refused.code, refused.message)
      return runs.start(asked)
    },
    resultOf: (...args) => runs.resultOf(...args),
    cancelAll: (...args) => runs.cancelAll(...args),
  })

  private readonly aroundModels = (vendors: ModelClient): ModelClient => {
    const client = this.options.around?.(vendors) ?? vendors
    return {
      highestCost: (request) => client.highestCost(request),
      ...(client.takesPictures && { takesPictures: (request) => client.takesPictures!(request) }),
      ...(client.hasModel && { hasModel: (request) => client.hasModel!(request) }),
      ...(client.levelsFor && { levelsFor: (request) => client.levelsFor!(request) }),
      // a step of a test does not come back for its turn: the time of the test would be over before that of the vendor has gone on
      call: async (request, signal, watch, inLine) => {
        // a run that is still open would hear so from its tools, and ask what to do now
        if (this.over.has(request.areaId)) return { kind: 'failed', code: 'bad_request', message: 'The test is over.', retryAfterMs: null, model: null, usage: null, costUsd: '0', tries: [] }
        const answer = await callInItsTurn(client, [request, signal, watch, inLine])
        if (answer.kind === 'answer' && answer.model.version !== null) this.versions.set(request.level ? `${request.role} ${request.level}` : request.role, answer.model.version)
        return answer
      },
    }
  }

  private async stop(): Promise<void> {
    const { running } = this
    this.running = null
    await running?.program.stop()
    this.over.clear()
    this.recorded.clear()
    this.others.clear()
    this.started.clear()
    this.shelves.clear()
  }

  private inTurn<T>(work: (turn: number) => Promise<T>): Promise<T> {
    const turn = ++this.turns
    const mine = this.last.then(() => work(turn))
    this.last = mine.catch(() => {})
    return mine
  }
}
