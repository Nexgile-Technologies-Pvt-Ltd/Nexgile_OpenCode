/**
 * The company map as a graph (GRF-1, docs/cloud/company-map-graph.md): everything of it that a person may see in one small answer, and where its boxes stand.
 *
 * Under /api/v1/orgs/:orgId/company-map:
 *
 * GET /graph         companyMapGraph.get     company_map.read   the entries without their texts, and the places of their boxes
 * PUT /graph/places  companyMapGraph.place   company_map.write  these boxes stand here from now on, for everybody
 *
 * An entry that a person may not see is not there, no other one names it, and neither its place nor the place of a group that holds nothing else is given out.
 * Nobody is told that a place was for such an entry: it is left out without a word.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'
import { COMPANY_MAP_LIMITS } from './company-map.ts'

export const COMPANY_MAP_GRAPH_LIMITS = {
  /** Places in one request. A larger map sends several. */
  places: 2_000,
  keyChars: 300,
  /** How far from the middle a box can stand. */
  far: 1_000_000,
} as const
const L = COMPANY_MAP_GRAPH_LIMITS

/** The kinds that stand in the graph. A variant of a rule stands in its rule. */
export const COMPANY_MAP_GRAPH_KINDS = ['thing', 'object', 'link', 'number', 'word', 'rule', 'read', 'action', 'example'] as const
/** Without groups, or by what they are made. Each has places of its own. */
export const COMPANY_MAP_GRAPH_VIEWS = ['none', 'source', 'area', 'owner'] as const
export type CompanyMapGraphView = (typeof COMPANY_MAP_GRAPH_VIEWS)[number]

/** `object/order`. */
const Key = z.string().min(3).max(L.keyChars).regex(/^[a-z]+\/[^\n\r]+$/)
/** `object/order`, or a group by its name: `group/Sales`, and `group/` for what is in none. */
const Box = z.string().max(L.keyChars).regex(/^(?:group\/|[a-z]+\/.)/)
const Name = z.string().max(300)

export const CompanyMapGraphField = z.strictObject({
  name: Name,
  title: Name,
  type: Name.optional(),
  isKey: z.literal(true).optional(),
  isPersonal: z.literal(true).optional(),
}).meta({ id: 'CompanyMapGraphField' })

export const CompanyMapGraphEntry = z.strictObject({
  kind: z.enum(COMPANY_MAP_GRAPH_KINDS),
  id: z.string().min(1).max(64),
  title: Name,
  state: z.enum(['draft', 'tested', 'approved', 'outdated']),
  /** `person:<id>` or `role:<id>`. */
  owner: Name.optional(),
  area: z.string().max(COMPANY_MAP_LIMITS.areaChars).optional(),
  /** What it stands in, by the keys of the list of sources. What only a person or a document has said stands where that stands about which it speaks. */
  sources: z.array(Name).max(200),
  /** The documents that say it. */
  papers: z.array(Name).max(200).optional(),
  also: z.array(Name).max(200).optional(),
  /** Of an object: its table, and its first fields. */
  place: z.string().max(500).optional(),
  fields: z.array(CompanyMapGraphField).max(40).optional(),
  /** Of a link: what it joins, as keys of entries. */
  from: Key.optional(),
  to: Key.optional(),
  many: Name.optional(),
  /** Of a thing: its objects, as keys. */
  parts: z.array(Key).max(200).optional(),
  /** Of everything else: what it speaks about, as keys. */
  about: z.array(Key).max(200).optional(),
  unit: Name.optional(),
  /** How sure a proposal is, from 0 to 1. */
  share: z.number().min(0).max(1).optional(),
}).meta({ id: 'CompanyMapGraphEntry' })
export type CompanyMapGraphEntry = z.infer<typeof CompanyMapGraphEntry>

const Coordinate = z.number().int().min(-L.far).max(L.far)
export const CompanyMapGraphPlace = z.strictObject({ key: Box, x: Coordinate, y: Coordinate }).meta({ id: 'CompanyMapGraphPlace' })
export type CompanyMapGraphPlace = z.infer<typeof CompanyMapGraphPlace>

export const CompanyMapGraph = z.strictObject({
  entries: z.array(CompanyMapGraphEntry).max(COMPANY_MAP_LIMITS.entries),
  places: z.record(z.enum(COMPANY_MAP_GRAPH_VIEWS), z.array(CompanyMapGraphPlace).max(2 * COMPANY_MAP_LIMITS.entries)),
  /** The names of the people who are responsible for these entries, by `person:<id>`. */
  people: z.record(z.string().max(300), Name),
  /** What the sources are called that these entries stand in, by their keys. */
  sources: z.record(z.string().max(300), Name),
  may: z.strictObject({ write: z.boolean(), approve: z.boolean() }),
}).meta({ id: 'CompanyMapGraph' })
export type CompanyMapGraph = z.infer<typeof CompanyMapGraph>

export const CompanyMapGraphPlaces = z.strictObject({
  view: z.enum(COMPANY_MAP_GRAPH_VIEWS),
  places: z.array(CompanyMapGraphPlace).min(1).max(L.places).refine((all) => new Set(all.map(({ key }) => key)).size === all.length, { error: 'has the same box twice' }),
}).meta({ id: 'CompanyMapGraphPlaces' })
export type CompanyMapGraphPlaces = z.infer<typeof CompanyMapGraphPlaces>

const MAP = '/api/v1/orgs/:orgId/company-map'
const ofOrg = z.strictObject({ orgId: Id })
export const COMPANY_MAP_GRAPH_ROUTES = {
  'companyMapGraph.get': defineRoute({ id: 'companyMapGraph.get', method: 'GET', path: `${MAP}/graph`, auth: 'session_or_token', scopes: ['company_map:read'], scope: 'org', params: ofOrg, response: CompanyMapGraph }),
  'companyMapGraph.place': defineRoute({ id: 'companyMapGraph.place', method: 'PUT', path: `${MAP}/graph/places`, auth: 'session', scope: 'org', params: ofOrg, body: CompanyMapGraphPlaces, response: z.undefined(), status: 204 }),
} as const
