/**
 * ONE-5 (#2445): which system leads for a field that several of them have, and where they do not say the same (docs/agents/who-counts.md). A person decides in the map (`leads` of a thing, with the
 * routes of every entry). Here is what they need for it: how many records differ, what a program proposes, and the records themselves, live from the sources.
 *
 * Under /api/v1/orgs/:orgId/company-map/things/:entryId/fields:
 *
 * GET  /                     companyMap.leads.get    company_map.read             the fields, which system leads for each, and the numbers of the last count
 * POST /count                companyMap.leads.count  company_map.write, data.ask  has them counted again
 * POST /:field/differences   companyMap.leads.list   company_map.read, data.ask   the records of which the systems say two things: for whoever writes or approves in the map, or is responsible for the thing
 *
 * The list is read with the rights of this person, and nothing of it is kept. Whoever may not read a system as a whole gets no number about it and no record of it. Only people come here: no token
 * does. While `cloud.company_map` is off every route answers 403 `feature_disabled`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

export const MAP_LEADS_LIMITS = {
  /** Records in one answer: what a file holds. */
  listed: 50_000,
  /** What a page shows of them. */
  shown: 100,
  fields: 2_000,
} as const
const L = MAP_LEADS_LIMITS

const Count = z.number().int().min(0)
const Share = z.number().min(0).max(1)

/** `different`: the systems say two things. `spelling`: the same, written in another way. `apart`: amounts in two currencies or quantities in two units, which nobody can compare. */
export const MAP_DIFFER_KINDS = ['different', 'spelling', 'apart'] as const
export type MapDifferKind = (typeof MAP_DIFFER_KINDS)[number]

export const MapSystem = z.strictObject({
  /** As the map calls this part of the thing. */
  part: z.string(),
  /** What people call it: the name of its connection, where there is one. */
  name: z.string(),
})
export type MapSystem = z.infer<typeof MapSystem>

/** `fuller`: the share of its records that have a value, and the best share of another system. `newer`: in `times` of `of` records that differ it was changed last. `entered`: the thing is entered there. */
export const MapLeadReason = z.discriminatedUnion('why', [
  z.strictObject({ why: z.literal('fuller'), share: Share, other: Share }),
  z.strictObject({ why: z.literal('newer'), times: Count, of: Count }),
  z.strictObject({ why: z.literal('entered') }),
])
export type MapLeadReason = z.infer<typeof MapLeadReason>

export const MapFieldNumbers = z.strictObject({
  /** Records of which at least two systems have a value. */
  compared: Count,
  differ: Count,
  spelling: Count,
  apart: Count,
  /** The system that leads has none, and another one has. */
  empty: Count,
})
export type MapFieldNumbers = z.infer<typeof MapFieldNumbers>

export const MapThingField = z.strictObject({
  field: z.string(),
  title: z.string(),
  /** The parts that have it, the one whose value an answer has first. Only those that this person may know. */
  parts: z.array(z.string()).min(1),
  /** `decided`: the first part leads. `open`: nobody has decided. `only`: one system has it. `elsewhere`: a system leads that is not for this person. */
  state: z.enum(['decided', 'open', 'only', 'elsewhere']),
  /** What somebody wrote and nobody has approved yet: another part, or null for nobody. Not there: nothing waits. */
  waits: z.string().nullable().optional(),
  /** Parts whose field the map keeps out of every answer, while it is open in another one. If one of them leads, nobody gets an answer about it. Not there: none. */
  kept: z.array(z.string()).optional(),
  /** Of the last count. Null: nobody has counted, or this person may not read one of these systems as a whole. */
  numbers: MapFieldNumbers.nullable(),
  /** What a program proposes, and what speaks for another system. */
  proposal: z.strictObject({ part: z.string(), reason: MapLeadReason, but: z.strictObject({ part: z.string(), reason: MapLeadReason }).nullable() }).nullable(),
})
export type MapThingField = z.infer<typeof MapThingField>

/**
 * Why there are no new numbers. `nobody`: who is responsible for the thing may not read all of its systems as a whole. `runtime`: only a Runtime of agents reaches one of them. `away`: one did not
 * answer. `nothing`: no two of them can be compared. `limit`: a source gives less than was needed. `no_room`: the machine had no memory for it. `failed`: something else went wrong.
 */
export const MAP_NO_FIELDS = ['nobody', 'runtime', 'away', 'nothing', 'limit', 'no_room', 'failed'] as const
export type MapNoFields = (typeof MAP_NO_FIELDS)[number]

export const MapThingFields = z.strictObject({
  entryId: z.string(),
  /** An approved text of this thing is in use. Without one nothing is counted. */
  counts: z.boolean(),
  systems: z.array(MapSystem),
  fields: z.array(MapThingField).max(L.fields),
  /** Null: nobody has counted what the map says now. `part`: only so many records were looked at, because there are very many. */
  counted: z.strictObject({ at: Timestamp, things: Count, part: Count.nullable() }).nullable(),
  /** Somebody waits for new numbers, or the first ones are on their way. */
  isCounting: z.boolean(),
  why: z.enum(MAP_NO_FIELDS).nullable(),
  /** Who is responsible for this thing. Null: nobody by name, so whoever may approve in the map. */
  responsible: z.string().nullable(),
  may: z.strictObject({ decide: z.boolean(), count: z.boolean(), list: z.boolean() }),
})
export type MapThingFields = z.infer<typeof MapThingFields>

export const MapFieldDifference = z.strictObject({
  /** As the system that leads the thing writes it: one text for each field of the key. */
  key: z.array(z.string()),
  /** By which a person knows the record, such as its name. */
  label: z.string().nullable(),
  is: z.enum(MAP_DIFFER_KINDS),
  /** In the order of `parts`. Null: it has none, or no such record. */
  values: z.array(z.string().nullable()),
  /** Whose row was changed last. Null: nobody can say. */
  newest: z.string().nullable(),
})
export type MapFieldDifference = z.infer<typeof MapFieldDifference>
export const MapFieldDifferences = z.strictObject({
  /** The systems that were read, in the order of the values. */
  parts: z.array(MapSystem),
  /** Whose value counts. Null: nobody has decided. */
  leads: z.string().nullable(),
  /** So many there are, of which `items` holds the first ones. */
  all: Count,
  items: z.array(MapFieldDifference).max(L.listed),
  /** Only so many records were looked at, because there are very many. */
  part: Count.nullable(),
  at: Timestamp,
  /** Why there is no list now. `said`: what the source or its limits said, in their words. */
  why: z.strictObject({ reason: z.enum(MAP_NO_FIELDS), said: z.string().nullable() }).nullable(),
})
export type MapFieldDifferences = z.infer<typeof MapFieldDifferences>

const FIELDS = '/api/v1/orgs/:orgId/company-map/things/:entryId/fields' as const
const ofThing = z.strictObject({ orgId: Id, entryId: z.string().min(1).max(64) })
const people = { auth: 'session', scope: 'org', params: ofThing } as const

export const MAP_LEADS_ROUTES = {
  'companyMap.leads.get': defineRoute({ ...people, id: 'companyMap.leads.get', method: 'GET', path: FIELDS, response: MapThingFields }),
  'companyMap.leads.count': defineRoute({ ...people, id: 'companyMap.leads.count', method: 'POST', path: `${FIELDS}/count`, body: z.strictObject({}), response: MapThingFields }),
  'companyMap.leads.list': defineRoute({
    auth: 'session', scope: 'org', params: ofThing.extend({ field: z.string().min(1).max(200) }), id: 'companyMap.leads.list', method: 'POST', path: `${FIELDS}/:field/differences`,
    body: z.strictObject({ kinds: z.array(z.enum(MAP_DIFFER_KINDS)).min(1).max(MAP_DIFFER_KINDS.length).default(['different', 'apart']), most: z.number().int().min(1).max(L.listed).default(L.shown) }), response: MapFieldDifferences,
  }),
} as const
