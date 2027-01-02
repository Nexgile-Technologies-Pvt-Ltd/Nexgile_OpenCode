/**
 * The sources of the company map (CMP-3, #2435; docs/cloud/company-map-sources.md): one list of the systems of a company that can be asked, whoever reaches them. A
 * source has a name that people gave it, a key by which the entries of the map call it, and the ways on which a question gets there: a database of Cowork
 * (data-connections.ts), a connection of a Runtime, or both.
 *
 * GET    /api/v1/orgs/:orgId/company-map/sources                          companySources.list       data.ask
 * GET    /api/v1/orgs/:orgId/company-map/sources/found                    companySources.found      data.manage   what is not in the list yet
 * POST   /api/v1/orgs/:orgId/company-map/sources                          companySources.create     data.manage
 * POST   /api/v1/orgs/:orgId/company-map/sources/take-in                  companySources.takeIn     data.manage   each of these ways becomes a source
 * GET    /api/v1/orgs/:orgId/company-map/sources/:source                  companySources.get        data.ask
 * PATCH  /api/v1/orgs/:orgId/company-map/sources/:source                  companySources.update     data.manage
 * DELETE /api/v1/orgs/:orgId/company-map/sources/:source                  companySources.delete     data.manage
 * POST   /api/v1/orgs/:orgId/company-map/sources/:source/join             companySources.join       data.manage   "these two are one"
 * POST   /api/v1/orgs/:orgId/company-map/sources/:source/separate         companySources.separate   data.manage
 * POST   /api/v1/orgs/:orgId/company-map/sources/apart                    companySources.apart      data.manage   "these two are not the same"
 * GET    /api/v1/orgs/:orgId/company-map/sources/:source/tables           companySources.tables     data.ask
 * GET    /api/v1/orgs/:orgId/company-map/sources/:source/table            companySources.table      data.ask
 *
 * Who sees a source: has Cowork a way there, whoever may ask that database, and nobody else. Reaches it only a Runtime, those who look after the databases,
 * until they open it. To anybody else it answers 404, as one that is not there, and no list, number, state or error names it.
 *
 * No answer here has an address, a port, a user or a certificate, and none has a row. While `cloud.company_map` is off every route answers 403 `feature_disabled`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, isOneLine, noBidiControls, noUnseenSigns, ONE_LINE_MESSAGE, Page, PageQuery, Timestamp } from './common.ts'
import { DATA_LIMITS, DATA_SHOWN, DataLoad, DataTableEntry } from './data-connections.ts'

export const COMPANY_SOURCE_LIMITS = {
  sources: 1_000,
  nameChars: 200,
  aboutChars: 500,
  /** Of one source. */
  ways: 20,
  people: 500,
  /** That wait for a word of somebody, in one answer. */
  found: 200,
  /** Of a key, as of every id of the map. */
  keyChars: 64,
} as const
const L = COMPANY_SOURCE_LIMITS

/** By what an entry of the map names a source. It never changes, also when the source gets another name. */
export const CompanySourceKey = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/)
/** How a system is called in the settings of a connection: `sqlserver`. There are more than Cowork can ask, and there will be others. */
const System = z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/)
const Name = z.string().max(300)
const Person = z.strictObject({ id: Id.nullable(), name: z.string().max(200).nullable() })
const Words = z.string().trim().refine(isOneLine, { message: ONE_LINE_MESSAGE }).refine(noBidiControls, { message: 'must not contain bidirectional control characters' })
/** Two names that look the same are one: a sign that nobody can see makes no second source. */
const SourceName = Words.refine(noUnseenSigns, { message: 'has signs in it that nobody can see' }).pipe(z.string().min(1).max(L.nameChars))
const About = Words.pipe(z.string().max(L.aboutChars))
const Version = z.number().int().min(1).max(2_147_483_647)

/**
 * Whether a question can go this way now, and else why not. `checking`: it is tried out. `choose`: nobody has said yet what may be seen there. `failing`: the
 * last try did not work. `paused`: somebody stopped it. `off`: this part is switched off for the organisation, or the area of the Runtime does not tell of its
 * databases any more. `silent`: the Runtime was not heard of for a while. `gone`: the connection was deleted there, or the Runtime was.
 */
export const COMPANY_SOURCE_WAY_STATES = ['ready', 'checking', 'choose', 'failing', 'paused', 'off', 'silent', 'gone'] as const
export type CompanySourceWayState = (typeof COMPANY_SOURCE_WAY_STATES)[number]

const Runtime = z.strictObject({ id: Id, name: z.string().max(200).nullable(), area: z.string().max(63), lastSeenAt: Timestamp.nullable() })
/** A database of Cowork, or a connection of an area of a Runtime. */
export const CompanySourceWayRef = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('cowork'), connectionId: Id }),
  z.strictObject({ kind: z.literal('runtime'), runtimeId: Id, area: z.string().regex(/^[a-z][a-z0-9-]{0,62}$/), connection: z.string().min(1).max(200) }),
])
export type CompanySourceWayRef = z.infer<typeof CompanySourceWayRef>

/**
 * ACR-9 (#2464): what the source gets on one way, and how it answers there. `atOnce`: so many questions at the same time, all people and programs of Cowork together, or each program of a Runtime.
 * Every way keeps its own count: Cowork does not know what a Runtime asks.
 */
export const CompanySourceShare = z.strictObject({ atOnce: z.number().int().min(1), away: DataLoad.shape.away, slow: DataLoad.shape.slow })
export type CompanySourceShare = z.infer<typeof CompanySourceShare>

export const CompanySourceWay = z.strictObject({
  id: Id,
  kind: z.enum(['cowork', 'runtime']),
  /** How it is called there. */
  name: z.string().max(200),
  state: z.enum(COMPANY_SOURCE_WAY_STATES),
  /** When its tables were read there. */
  readAt: Timestamp.nullable(),
  tables: z.number().int().min(0).nullable(),
  /** Null: nobody knows it, as with a Runtime that does not say it. */
  share: CompanySourceShare.nullable(),
  /** Of Cowork. Null: it was deleted. */
  connectionId: Id.nullable(),
  /** Cowork asks it through a relay in the network of the company. Said to who looks after the databases, as there. */
  overRelay: z.boolean(),
  runtime: Runtime.nullable(),
  /** It came with a source that somebody joined with this one, and goes back with it. */
  part: z.strictObject({ key: CompanySourceKey, name: z.string().max(L.nameChars) }).nullable(),
})
export type CompanySourceWay = z.infer<typeof CompanySourceWay>

/** `ready`: every way works. `partly`: one works, and another does not. `not_ready`: none does. */
export const COMPANY_SOURCE_STATES = ['ready', 'partly', 'not_ready'] as const
export type CompanySourceState = (typeof COMPANY_SOURCE_STATES)[number]
/** Who sees it. `cowork`: whoever may ask its database there. The others are for one that only a Runtime reaches. */
export const COMPANY_SOURCE_AUDIENCES = ['managers', 'everyone', 'people'] as const
export type CompanySourceAudience = (typeof COMPANY_SOURCE_AUDIENCES)[number]

export const CompanySource = z.strictObject({
  key: CompanySourceKey,
  /** Keys of the sources that were joined with it. Entries that name one of them mean this source. */
  otherKeys: z.array(CompanySourceKey).max(L.ways),
  name: z.string().max(L.nameChars),
  about: z.string().max(L.aboutChars),
  system: System,
  /** Who is responsible for it. */
  owner: Person.nullable(),
  state: z.enum(COMPANY_SOURCE_STATES),
  /** Those that the caller may go. */
  ways: z.array(CompanySourceWay).max(L.ways),
  /** When somebody read its tables last, on any way. */
  readAt: Timestamp.nullable(),
  tables: z.number().int().min(0).nullable(),
  /** How many entries of the map stand on it. Null: the map has no entries here yet. */
  entries: z.number().int().min(0).nullable(),
  audience: z.enum([...COMPANY_SOURCE_AUDIENCES, 'cowork']),
  /** Only for who looks after the databases. */
  people: z.array(Person).max(L.people),
  /** Null, as the next but one: for who does not look after the databases. A change could be about a part of it that they may not know of. */
  version: Version.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp.nullable(),
  may: z.strictObject({ manage: z.boolean() }),
})
export type CompanySource = z.infer<typeof CompanySource>

/** What stands for one side of "these two are the same": a source of the list, or a way that is in none yet. */
export const CompanySourceSide = z.discriminatedUnion('kind', [z.strictObject({ kind: z.literal('source'), key: CompanySourceKey }), ...CompanySourceWayRef.options])
export type CompanySourceSide = z.infer<typeof CompanySourceSide>

/** A way that is in no source yet, or a source that seems to be another one too. */
export const CompanySourceFound = z.strictObject({
  side: CompanySourceSide,
  name: z.string().max(200),
  system: System,
  /** Null for a source that is in the list already. */
  state: z.enum(COMPANY_SOURCE_WAY_STATES).nullable(),
  runtime: Runtime.nullable(),
  /** `sure`: system, machine and database are the same words. `maybe`: a short name of the machine fits a long one, or the address is one that each network has for itself. */
  fits: z.strictObject({ side: CompanySourceSide, name: z.string().max(200), runtime: Runtime.nullable(), how: z.enum(['sure', 'maybe']) }).nullable(),
})
export type CompanySourceFound = z.infer<typeof CompanySourceFound>

// ── what is in a source ─────────────────────────────────────────────────────

/** Columns of this table whose values stand in another one, in the same order. */
export const CompanySourceReference = z.strictObject({ columns: z.array(Name).max(64), to: z.strictObject({ schema: Name, name: Name }), toColumns: z.array(Name).max(64) })
export type CompanySourceReference = z.infer<typeof CompanySourceReference>
export const CompanySourceTable = z.strictObject({
  schema: Name,
  name: Name,
  kind: DataTableEntry.shape.kind,
  about: z.string().max(2_000).nullable(),
  rows: z.number().min(0).nullable(),
  /** `shown`: how much of it an answer has. Of a Runtime it is `all`, as what its area may see is set there. */
  columns: z.array(z.strictObject({ name: Name, type: z.string().max(300), about: z.string().max(2_000).nullable(), shown: z.enum(['all', ...DATA_SHOWN]) })).max(DATA_LIMITS.columns),
  /** Null: nobody has read the keys there yet, or the database does not say them. */
  primaryKey: z.array(Name).max(64).nullable(),
  references: z.array(CompanySourceReference).max(1_000).nullable(),
  state: DataTableEntry.shape.state,
  /** Columns with times that say no time zone, while nobody has said by which clock the source writes them (PRV-8). They are read as UTC. Left out: none. */
  unsaidClock: z.array(Name).max(DATA_LIMITS.columns).optional(),
})
export type CompanySourceTable = z.infer<typeof CompanySourceTable>

// ── routes ──────────────────────────────────────────────────────────────────

const Org = z.strictObject({ orgId: Id })
const OfSource = Org.extend({ source: CompanySourceKey })
const at = '/api/v1/orgs/:orgId/company-map/sources' as const
const reads = { auth: 'session_or_token', scopes: ['data:read'], scope: 'org' } as const
const people = { auth: 'session', scope: 'org' } as const
const Answer = z.strictObject({ source: CompanySource })
const Search = z.string().trim().min(1).max(200).optional()

export const CompanySourceBody = z.strictObject({
  name: SourceName,
  about: About.default(''),
  /** Ways that are in no source yet. Several of them: all lead to this one system. */
  ways: z.array(CompanySourceWayRef).min(1).max(L.ways),
})
export type CompanySourceBody = z.input<typeof CompanySourceBody>
/** What is left out stays as it is. */
export const CompanySourcePatch = z.strictObject({
  expectedVersion: Version,
  name: SourceName.optional(),
  about: About.optional(),
  ownerId: Id.nullable().optional(),
  audience: z.strictObject({ of: z.enum(COMPANY_SOURCE_AUDIENCES), people: z.array(Id).max(L.people).default([]) }).optional(),
})
export type CompanySourcePatch = z.input<typeof CompanySourcePatch>

export const COMPANY_SOURCE_ROUTES = {
  /** `waiting`: how many ways wait for a word of somebody (`companySources.found`); null for who may not say it. */
  'companySources.list': defineRoute({
    ...reads, id: 'companySources.list', method: 'GET', path: at, params: Org, query: PageQuery.extend({ query: Search }),
    response: Page(CompanySource).extend({ total: z.number().int().min(0), waiting: z.number().int().min(0).nullable(), may: z.strictObject({ manage: z.boolean() }) }),
  }),
  'companySources.found': defineRoute({ ...people, id: 'companySources.found', method: 'GET', path: `${at}/found`, params: Org, response: z.strictObject({ items: z.array(CompanySourceFound).max(L.found), total: z.number().int().min(0) }) }),
  'companySources.create': defineRoute({ ...people, id: 'companySources.create', method: 'POST', path: at, params: Org, body: CompanySourceBody, response: Answer, status: 201, idempotency: 'supported' }),
  /** Each of these ways becomes a source of its own, under the name that it has there. */
  'companySources.takeIn': defineRoute({ ...people, id: 'companySources.takeIn', method: 'POST', path: `${at}/take-in`, params: Org, body: z.strictObject({ ways: z.array(CompanySourceWayRef).min(1).max(L.found) }), response: z.strictObject({ made: z.number().int().min(0) }), idempotency: 'supported' }),
  'companySources.apart': defineRoute({ ...people, id: 'companySources.apart', method: 'POST', path: `${at}/apart`, params: Org, body: z.strictObject({ one: CompanySourceSide, other: CompanySourceSide }), response: z.strictObject({ ok: z.literal(true) }), idempotency: 'supported' }),
  'companySources.get': defineRoute({ ...reads, id: 'companySources.get', method: 'GET', path: `${at}/:source`, params: OfSource, response: Answer }),
  'companySources.update': defineRoute({ ...people, id: 'companySources.update', method: 'PATCH', path: `${at}/:source`, params: OfSource, body: CompanySourcePatch, response: Answer }),
  /** 409 `has_entries` while an entry of the map stands on it. */
  'companySources.delete': defineRoute({ ...people, id: 'companySources.delete', method: 'DELETE', path: `${at}/:source`, params: OfSource, response: z.strictObject({ ok: z.literal(true) }) }),
  /** The other side becomes a part of this source: a way that is in none yet, or a source with all its ways, keys and entries. */
  'companySources.join': defineRoute({ ...people, id: 'companySources.join', method: 'POST', path: `${at}/:source/join`, params: OfSource, body: z.strictObject({ expectedVersion: Version, with: CompanySourceSide }), response: Answer, idempotency: 'supported' }),
  /** The way goes back: with the source that it came with, its key and its entries, or else alone. `back`: that source, when it was one. */
  'companySources.separate': defineRoute({
    ...people, id: 'companySources.separate', method: 'POST', path: `${at}/:source/separate`, params: OfSource, body: z.strictObject({ expectedVersion: Version, wayId: Id }), response: Answer.extend({ back: CompanySource.nullable() }), idempotency: 'supported',
  }),
  /** Of what Cowork has read there, or else a Runtime. */
  'companySources.tables': defineRoute({
    ...reads, id: 'companySources.tables', method: 'GET', path: `${at}/:source/tables`, params: OfSource, query: PageQuery.extend({ query: Search, schema: Name.min(1).optional() }),
    response: Page(DataTableEntry).extend({ schemas: z.array(z.strictObject({ name: Name, tables: z.number().int().min(0) })).max(DATA_LIMITS.schemas), readAt: Timestamp.nullable() }),
  }),
  'companySources.table': defineRoute({ ...reads, id: 'companySources.table', method: 'GET', path: `${at}/:source/table`, params: OfSource, query: z.strictObject({ schema: Name.min(1), name: Name.min(1) }), response: z.strictObject({ table: CompanySourceTable }) }),
} as const
