/**
 * What is in a test database, for the entries of the business map about its tables (DAT-4, docs/agents/questions.md), behind the switch
 * `studio.gaps.dat`. Studio has no way to a database of a customer: it asks a connected Runtime, in an area for tests, over a connection that
 * its settings mark with `test: true`.
 *
 * `list` says which tables there are, `draft` proposes what some of them mean, and `check` asks the database about entries of the map, also
 * whether the known answer of a number is still right. Drafts come back to the person, who takes them into the map with `studio.map.drafts`.
 * Results of a check are written into the map as soon as they are there, also when nobody waits for them.
 *
 * Under /api/v1/orgs/:orgId/studio/projects/:projectId/map/databases:
 *
 * GET    /                    studio.tables.places  studio.project.view   the databases that can be asked, and the last work of the caller
 * POST   /work                studio.tables.ask     studio.package.edit
 * GET    /work/:workId        studio.tables.work    studio.project.view
 * POST   /work/:workId/stop   studio.tables.stop    studio.package.edit
 *
 * And under …/map: GET /questions, studio.tables.asked, studio.project.view: the tables and numbers of the map in one answer, so that a page
 * finds a column while somebody types.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { STUDIO_MAP_STATES, StudioMapChecked, StudioMapKey } from './studio-map.ts'
import { STUDIO_PACKAGE_WORK, StudioPerson } from './studio-projects.ts'
import { studioRead, studioWrite } from './studio-rights.ts'

export const STUDIO_TABLES_LIMITS = {
  places: 500,
  /** Tables of one draft, entries of one check, and characters of the name of a table, as `TABLES_LIMITS` of `@nexgile/agent-spec/studio-link` says. */
  drafted: 200,
  checked: 2_000,
  name: 300,
  /** Results of the last days are there again after a reload. */
  lastHours: 24,
  /** Tables, numbers and links in the answer about the map, as `PACKAGE_LIMITS.entries`, and columns of all tables together. */
  asked: 1_000,
  columns: 50_000,
} as const
const L = STUDIO_TABLES_LIMITS

const Count = z.number().int().min(0)
const Name = z.string().min(1).max(100)
/** As the connections of an area are named in the settings of a Runtime. */
const ConnectionName = Name.regex(/^[a-z0-9][a-z0-9-]*$/, 'is a name: small letters, digits and "-"')
const TableName = z.string().min(1).max(L.name)

export const StudioDatabase = z.strictObject({
  runtimeId: Id,
  runtime: z.string(),
  area: z.string(),
  /** The id of the connection. Entries of the map name the database with it. */
  connection: z.string(),
  /** False: nothing is heard of the Runtime now. */
  isThere: z.boolean(),
  /** The models of the area by their roles, for the proposals. */
  models: z.array(z.strictObject({ role: z.string(), model: z.string() })),
})
export type StudioDatabase = z.infer<typeof StudioDatabase>

/** Why a connected Runtime has no database for Studio. */
export const STUDIO_DATABASE_MISSING = [
  /** An older program. */
  'too_old',
  /** `studio.orders` of its settings does not name `tables`. */
  'not_taken',
  /** No area for tests, or none with a connection of the kind `sql` that is marked with `test: true`. */
  'no_database',
] as const

export const STUDIO_TABLES_WORKS = ['list', 'draft', 'check'] as const
export type StudioTablesWorkKind = (typeof STUDIO_TABLES_WORKS)[number]

export const StudioTablesState = z.enum(['waiting', 'running', 'done', 'failed', 'stopped'])
const WorkHead = {
  id: Id,
  do: z.enum(STUDIO_TABLES_WORKS),
  runtimeId: Id,
  runtime: z.string(),
  area: z.string(),
  connection: z.string(),
  state: StudioTablesState,
  startedBy: StudioPerson.nullable(),
  startedAt: Timestamp,
  endedAt: Timestamp.nullable(),
}

export const StudioTablesPlaces = z.strictObject({
  databases: z.array(StudioDatabase).max(L.places),
  /** Connected Runtimes without one, and why. */
  others: z.array(z.strictObject({ runtimeId: Id, runtime: z.string(), why: z.enum(STUDIO_DATABASE_MISSING) })).max(L.places),
  /** The last draft that the caller asked for in this project within a day, so that it is not lost with the page. */
  last: z.strictObject(WorkHead).nullable(),
})
export type StudioTablesPlaces = z.infer<typeof StudioTablesPlaces>

const at = { runtimeId: Id, area: Name, connection: ConnectionName }
export const StudioTablesAsk = z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('list'), ...at }),
  z.strictObject({
    do: z.literal('draft'),
    ...at,
    tables: z.array(z.strictObject({ schema: TableName, name: TableName })).min(1).max(L.drafted).refine((tables) => new Set(tables.map(({ schema, name }) => JSON.stringify([schema, name]))).size === tables.length, 'A table is there twice.'),
    /** The role of the model that proposes meanings. Null: names, kinds, keys and comments alone. */
    model: Name.nullable(),
    /** Whether a few values of columns that look like a list of choices are read. Never of one that looks personal. */
    examples: z.boolean(),
  }),
  /** Without `entries`: everything in the map that names this connection. */
  z.strictObject({ do: z.literal('check'), ...at, entries: z.array(StudioMapKey).min(1).max(L.checked).optional() }),
])
export type StudioTablesAsk = z.input<typeof StudioTablesAsk>

export const StudioTablesWork = z.strictObject({
  ...WorkHead,
  /** Why there is no result, for people. */
  message: z.string().nullable(),
  /** Of `list` and `draft`, when it is done: read with `TablesListed` and `TablesDrafted` of `@nexgile/agent-spec/studio-link`. */
  result: z.record(z.string(), z.unknown()).nullable(),
  /** Of `check`, when it is done. */
  checked: StudioMapChecked.extend({ /** Entries that were sent to be checked. */ asked: Count }).nullable(),
})
export type StudioTablesWork = z.infer<typeof StudioTablesWork>

/** What the last checks said about the entry as it is now. Null: nothing checked it. */
const Checked = z.enum(['passed', 'failed']).nullable()
const Head = { id: z.string(), title: z.string(), state: z.enum(STUDIO_MAP_STATES), checks: Checked }
const LinkEnd = z.strictObject({ object: z.string(), fields: z.array(z.string()) })
/** What agents may be asked about: drafts too, so any field that a draft can have wrong is null. Entries that somebody took out are not there. */
export const StudioAsked = z.strictObject({
  tables: z.array(z.strictObject({
    ...Head,
    /** Its name in the database: `sales.orders`. */
    table: z.string().nullable(),
    connection: z.string().nullable(),
    also: z.array(z.string()),
    /** `column`: its name in the database, when the map calls it something else. */
    columns: z.array(z.strictObject({ name: z.string(), title: z.string().nullable(), column: z.string().nullable() })),
  })).max(L.asked),
  numbers: z.array(z.strictObject({
    ...Head,
    owner: z.string().nullable(),
    /** The object over whose rows it goes. */
    object: z.string().nullable(),
    also: z.array(z.string()),
    /** As in `StudioMapEntry`: `formula`, `where`, `unit`, `day` and `known` of it. */
    says: z.record(z.string(), z.unknown()),
  })).max(L.asked),
  /** Between two of these tables. */
  links: z.array(z.strictObject({ id: z.string(), title: z.string(), state: z.enum(STUDIO_MAP_STATES), from: LinkEnd, to: LinkEnd })).max(L.asked),
  /** Rules, reads, actions and approved examples of the map, which this answer does not have. None: the project is about questions and nothing else. */
  others: Count,
  /** There are more tables, numbers or links than have room here, or the columns of some tables are left out. */
  more: z.boolean(),
})
export type StudioAsked = z.infer<typeof StudioAsked>
export type StudioAskedTable = StudioAsked['tables'][number]
export type StudioAskedNumber = StudioAsked['numbers'][number]

const DATABASES = '/api/v1/orgs/:orgId/studio/projects/:projectId/map/databases'
const WORK = `${DATABASES}/work` as const
const ofProject = z.strictObject({ orgId: Id, projectId: Id })
const ofWork = z.strictObject({ orgId: Id, projectId: Id, workId: Id })

export const STUDIO_TABLES_ROUTES = {
  'studio.tables.asked': defineRoute({ ...studioRead, id: 'studio.tables.asked', ...STUDIO_PACKAGE_WORK, method: 'GET', path: '/api/v1/orgs/:orgId/studio/projects/:projectId/map/questions', params: ofProject, response: StudioAsked }),
  'studio.tables.places': defineRoute({ ...studioRead, id: 'studio.tables.places', method: 'GET', path: DATABASES, params: ofProject, response: StudioTablesPlaces }),
  'studio.tables.ask': defineRoute({ ...studioWrite, id: 'studio.tables.ask', ...STUDIO_PACKAGE_WORK, method: 'POST', path: WORK, params: ofProject, body: StudioTablesAsk, response: StudioTablesWork, status: 201, idempotency: 'supported' }),
  'studio.tables.work': defineRoute({ ...studioRead, id: 'studio.tables.work', method: 'GET', path: `${WORK}/:workId`, params: ofWork, response: StudioTablesWork }),
  'studio.tables.stop': defineRoute({ ...studioWrite, id: 'studio.tables.stop', method: 'POST', repeatable: true, path: `${WORK}/:workId/stop`, params: ofWork, response: StudioTablesWork }),
} as const
