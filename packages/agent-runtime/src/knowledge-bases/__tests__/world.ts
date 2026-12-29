/** Knowledge bases of an area on a real PostgreSQL, with the reading of files in this program, and people who may do different things with them. */
import { SQL } from 'bun'
import { systemClock } from '../../clock/index.ts'
import type { Clock } from '../../contracts/index.ts'
import { Files, type FileRules, USUAL_FILE_RULES } from '../../files/index.ts'
import { DocumentSearch, SearchIndexer, type VectorModels } from '../../search/index.ts'
import { giveRole, putPerson } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { madeUpModels, madeUpVectorModel } from '../../testing/index.ts'
import type { DraftWanted } from '../drafts.ts'
import { ONLY_HERE, type RightsThere } from '../there.ts'
import { type Asker, BaseKeeper, type BaseKeeperParts, BaseSearching, type BaseUser, KnowledgeBases, KnownQuestions, Measurements, Measurer, type MeasurerParts } from '../index.ts'

export const AREA = 'finance'
export const DAY = 86_400_000
export const KEYS = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }

const asker = (id: string, roles: readonly string[], kind: Asker['kind'] = 'person'): Asker => ({ kind, id, roles: new Set(roles) })
/** Olga owns the bases of the tests, Eddie brings documents, Sven only searches, Ada looks after the area, and Nils has nothing to do with any of it. */
export const OLGA = asker('olga', ['finance-head'])
export const EDDIE = asker('eddie', ['editors'])
export const SVEN = asker('sven', ['clerk'])
export const ADA = asker('ada', ['administrator'])
export const BRITTA = asker('britta', ['builder'])
export const NILS = asker('nils', ['stranger'])
/** A program with an access key, which has the role of the owner. */
export const ROBOT = asker('key-1', ['finance-head'], 'access_key')
export const PEOPLE = [OLGA, EDDIE, SVEN, ADA, BRITTA, NILS]

export const RULES = { title: 'Refund rules', about: 'What a customer gets back, and when.', owner: 'finance-head', editors: ['editors'], searchers: ['clerk'], agents: ['*'], needsApproval: false, forTests: false, keepDays: 365 }

export interface BasesWorld {
  t: TestStore
  sql: SQL
  files: Files
  search: DocumentSearch
  searching: BaseSearching
  /** The areas whose model that sorts was woken. */
  woken: string[]
  /** The drafts that a search has asked for. No model writes any here. */
  drafts: DraftWanted[]
  bases: KnowledgeBases
  questions: KnownQuestions
  measurements: Measurements
  /** One that asks the known questions in the background. */
  measurer(more?: Partial<MeasurerParts>): Measurer
  keeper: BaseKeeper
  indexer: SearchIndexer
  clock: Clock
  /** Moves the time of the program. */
  later(ms: number): void
  rules: { now: FileRules }
  users: Map<string, BaseUser[]>
  stopped: Set<string>
  lines: Array<[event: string, details: Record<string, string | number>]>
  program(more?: Partial<BaseKeeperParts>): BaseKeeper
  /** Reads what is there, and ends what can end. */
  read(area?: string): Promise<void>
  record(area?: string): Promise<Array<{ type: string; by: string; details: Record<string, unknown> }>>
  drop(): Promise<void>
}

/** Some documents of a base have their rights from another system. */
export type AsThere = (parts: { store: TestStore['store']; clock: Clock; search: DocumentSearch; isStopped(area: string): Promise<boolean>; log: { info(event: string, details: Record<string, string | number>): void; warn(event: string, details: Record<string, string | number>): void } }) => { there: RightsThere; asks: Pick<DocumentSearch, 'ask'> }

export async function basesWorld(options: Parameters<typeof createTestStore>[0] & { models?: VectorModels; asThere?: AsThere } = {}): Promise<BasesWorld> {
  const { models = madeUpModels(madeUpVectorModel()), asThere, ...ofStore } = options
  const t = await createTestStore({ connections: 12, acquireTimeoutMs: 60_000, ...ofStore })
  const sql = new SQL(t.ownerUrl, { max: 2 })
  let ahead = 0
  const clock: Clock = { now: () => new Date(Date.now() + ahead), waitUntil: (time, signal) => systemClock.waitUntil(new Date(time.getTime() - ahead), signal) }
  const at = new Date('2026-12-01T08:00:00Z')
  for (const { id } of PEOPLE) await t.store.asAdministrator((tx) => putPerson(tx, { id, issuer: 'https://id.example.com', subject: id, email: `${id}@acme.test`, name: id, at }))
  await t.store.inArea(AREA, async (tx) => {
    for (const { id, roles } of PEOPLE) for (const role of roles) await giveRole(tx, { personId: id, role, by: 'ada', at })
  })
  const rules = { now: USUAL_FILE_RULES }
  const files = new Files({ store: t.store, keys: KEYS, clock, rulesOf: () => rules.now, onError: (error) => console.error(error) })
  const search = new DocumentSearch({ store: t.store, clock: systemClock, models, forVendor: async (_area, text) => text })
  const users = new Map<string, BaseUser[]>()
  const stopped = new Set<string>()
  const woken: string[] = []
  const drafts: DraftWanted[] = []
  const lines: BasesWorld['lines'] = []
  const log = { info: (event: string, details: Record<string, string | number>) => void lines.push([event, details]), warn: (event: string, details: Record<string, string | number>) => void lines.push([event, details]) }
  const isStopped = async (area: string) => stopped.has(area)
  const { there, asks } = asThere?.({ store: t.store, clock, search, isStopped, log }) ?? { there: ONLY_HERE, asks: search }
  const program = (more: Partial<BaseKeeperParts> = {}) => new BaseKeeper({ store: t.store, clock, files, areas: () => [AREA, 'sales'], isStopped, modelOf: (area) => models.of(area)?.model.name ?? null, log, ...more })
  const keeper = program()
  const measurer = (more: Partial<MeasurerParts> = {}) => new Measurer({ store: t.store, clock, search: asks, areas: () => [AREA, 'sales'], isStopped, modelOf: (area) => models.of(area)?.model.name ?? null, wakeSorting: (area) => void woken.push(area), log, ...more })
  const indexer = new SearchIndexer({ store: t.store, clock: systemClock, models, areas: () => [AREA], forVendor: async (_area, one) => one, isStopped: async () => false, hasPgvector: async () => true, releases: async () => [], log })
  return {
    t, sql, files, search, keeper, indexer, clock, rules, users, stopped, lines, woken, drafts, program, measurer,
    questions: new KnownQuestions({ store: t.store, clock, there, ring: () => {} }),
    measurements: new Measurements({ store: t.store, clock, there, modelOf: (area) => models.of(area)?.model.name ?? null, ring: () => {} }),
    later: (ms) => void (ahead += ms),
    bases: new KnowledgeBases({ store: t.store, clock, files, there, usersOf: async () => users, ring: () => {} }),
    searching: new BaseSearching({ store: t.store, clock, search: asks, there, drafts: { of: async (wanted) => (drafts.push(wanted), { why: 'no_model' }) }, modelsOf: (area) => ({ meaning: models.of(area)?.model.name ?? null, sorts: models.sorting(area) !== null, drafts: false }), ring: () => {}, wakeSorting: (area) => void woken.push(area) }),
    read: (area = AREA) => keeper.round(area, new AbortController().signal),
    record: async (area = AREA) => (await sql`select type, actor_kind as kind, actor_id as id, details::text as details from area_events where area_id = ${area} and type like 'base.%' order by number`).map((row: { type: string; kind: string; id: string | null; details: string }) => ({ type: row.type, by: row.id ?? row.kind, details: JSON.parse(row.details) })),
    async drop() {
      await sql.close()
      await t.drop()
    },
  }
}
