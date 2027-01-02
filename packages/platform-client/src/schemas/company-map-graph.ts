/**
 * The company map as a graph (GRF-1, docs/cloud/company-map-graph.md): everything of it that a person may see in one small answer, and where its boxes stand.
 *
 * Under /api/v1/orgs/:orgId/company-map:
 *
 * GET  /graph           companyMapGraph.get      company_map.read   the entries without their texts, and the places of their boxes
 * PUT  /graph/places    companyMapGraph.place    company_map.write  these boxes stand here from now on, for everybody
 * GET  /graph/parts     companyMapGraph.parts    company_map.read   some of the entries, with everything that the graph has of them
 * GET  /graph/find      companyMapGraph.find     company_map.read   which entries have these letters anywhere in them
 * GET  /graph/texts     companyMapGraph.texts    company_map.write  what these entries say, with everything that hangs on them
 * PUT  /graph/here      companyMapGraph.here     company_map.read   I look at it, and have this entry open: the others who look hear it, and nothing is kept
 * POST /graph/try-link  companyMapGraph.tryLink  company_map.write  asks two sources how many of their keys a link finds; it keeps nothing
 * POST /graph/changes   companyMapGraph.save     company_map.write  saves everything that somebody has changed, or nothing of it
 *
 * An entry that a person may not see is not there, no other one names it, and neither its place nor the place of a group that holds nothing else is given out.
 * Nobody is told that a place was for such an entry: it is left out without a word.
 *
 * A large map comes short (GRF-5): every entry with its title, its state and what it names, and without what is in it. That comes with `parts`, for the boxes that somebody looks at. A page
 * also reads an entry with it that somebody else has changed, and not the whole map again.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, isFlatEnough, isOneLine, noBidiControls, TOO_DEEP_MESSAGE } from './common.ts'
import { COMPANY_MAP_KEEPS, COMPANY_MAP_KINDS, COMPANY_MAP_LIMITS, COMPANY_MAP_LOOKERS, COMPANY_MAP_REFUSALS, COMPANY_MAP_STATES, CompanyMapKey, CompanyMapVersionMark } from './company-map.ts'

export const COMPANY_MAP_GRAPH_LIMITS = {
  /** Places in one request. A larger map sends several. */
  places: 2_000,
  keyChars: 300,
  /** How far from the middle a box can stand. */
  far: 1_000_000,
  /** Entries that somebody can name in one question for texts, and entries and bytes of one answer. */
  textsOf: 40,
  texts: 3_000,
  textBytes: 16 * 1024 * 1024,
  /** With more entries than this the graph comes short. */
  whole: 2_000,
  /** Entries of one answer of `parts`. Is there more that names what was asked for, it says so. */
  near: 1_000,
  /** Entries that are found with one question. */
  found: 2_000,
  /** People who look at the map at the same time and are named, and entries that one of them has open in several windows. */
  lookers: COMPANY_MAP_LOOKERS.people,
  opened: COMPANY_MAP_LOOKERS.open,
  /** Of a table of a side of a link, and tables of a thing. */
  columns: 2_000,
  parts: 20,
  keyParts: 10,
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
})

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
  /** In a short graph, in the place of `fields`: how many there are. */
  fieldCount: z.number().int().min(1).max(40).optional(),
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
  /** Of a proposal: of so many keys, so many have a partner. */
  keys: z.strictObject({ found: z.number().int().min(0), of: z.number().int().min(1) }).optional(),
  /** Of what waits: why it is decided by itself. Left out: it may be accepted together with others. */
  keeps: z.enum(COMPANY_MAP_KEEPS).optional(),
  /** It counts, and somebody wants it out of the map, which waits for a yes. Only for whoever writes or approves. */
  leaving: z.literal(true).optional(),
  /** It counts, and a change waits beside it. Only for whoever writes or approves. */
  proposed: z.literal(true).optional(),
})
export type CompanyMapGraphEntry = z.infer<typeof CompanyMapGraphEntry>

const Coordinate = z.number().int().min(-L.far).max(L.far)
export const CompanyMapGraphPlace = z.strictObject({ key: Box, x: Coordinate, y: Coordinate })
export type CompanyMapGraphPlace = z.infer<typeof CompanyMapGraphPlace>

export const CompanyMapGraph = z.strictObject({
  entries: z.array(CompanyMapGraphEntry).max(COMPANY_MAP_LIMITS.entries),
  places: z.record(z.enum(COMPANY_MAP_GRAPH_VIEWS), z.array(CompanyMapGraphPlace).max(2 * COMPANY_MAP_LIMITS.entries)),
  /** The names of the people who are responsible for these entries, by `person:<id>`. */
  people: z.record(z.string().max(300), Name),
  /** What the sources are called that these entries stand in, by their keys. */
  sources: z.record(z.string().max(300), Name),
  may: z.strictObject({ write: z.boolean(), approve: z.boolean() }),
  /** The entries are without `fields`, `place`, `papers` and `also`, because there are many. `parts` has these. */
  short: z.literal(true).optional(),
  /** Entries that the caller sees and that do not stand in the picture, such as a match of two lists: how many, and how many of them wait for a decision. Left out when there are none. */
  beside: z.strictObject({ entries: z.number().int().min(1), waiting: z.number().int().min(0) }).optional(),
})
export type CompanyMapGraph = z.infer<typeof CompanyMapGraph>

export const CompanyMapGraphPlaces = z.strictObject({
  view: z.enum(COMPANY_MAP_GRAPH_VIEWS),
  places: z.array(CompanyMapGraphPlace).min(1).max(L.places).refine((all) => new Set(all.map(({ key }) => key)).size === all.length, { error: 'has the same box twice' }),
})
export type CompanyMapGraphPlaces = z.infer<typeof CompanyMapGraphPlaces>

// ── changing it ──────────────────────────────────────────────────────────────

const EntryId = z.string().min(1).max(64)
const Revision = z.number().int().min(1).max(2_147_483_647)
const Kind = z.enum(COMPANY_MAP_KINDS)
const Content = z.record(z.string().max(200), z.unknown()).refine(isFlatEnough, TOO_DEEP_MESSAGE)
const Area = z.string().trim().min(1).max(COMPANY_MAP_LIMITS.areaChars).refine(isOneLine, { message: 'must be one line' }).refine(noBidiControls, BIDI_CONTROLS_MESSAGE).nullable()
const keysText = z.string().max(L.textsOf * L.keyChars).transform((text) => [...new Set(text.split(',').filter((one) => one !== ''))]).pipe(z.array(Key).min(1).max(L.textsOf))

/** `of`: `thing/customer,object/order`. */
export const CompanyMapGraphTextsQuery = z.strictObject({ of: keysText })
/** `near`: also the entries that name these, which an entry that is new to a page needs: a link to it is drawn from then on. */
export const CompanyMapGraphPartsQuery = z.strictObject({ of: keysText, near: z.literal('true').transform((): true => true).optional() })
/** An entry that was asked for and is not among these is not there for the caller. */
export const CompanyMapGraphParts = CompanyMapGraph.pick({ places: true, people: true, sources: true }).extend({
  entries: z.array(CompanyMapGraphEntry).max(L.near),
  /** More name these than one answer holds: read the graph. */
  more: z.literal(true).optional(),
})
export type CompanyMapGraphParts = z.infer<typeof CompanyMapGraphParts>

/** For a short graph: a page finds a name by itself, and asks for what it does not have, such as the name of a field. */
export const CompanyMapGraphFindQuery = z.strictObject({ words: z.string().trim().min(1).max(200) })
/** Keys of entries, in the order of the graph. */
export const CompanyMapGraphFound = z.strictObject({ keys: z.array(Key).max(L.found), more: z.literal(true).optional() })
export type CompanyMapGraphFound = z.infer<typeof CompanyMapGraphFound>

/** What an entry says, for somebody who changes it. */
export const CompanyMapGraphText = CompanyMapKey.extend({
  /** As `CompanyMapEntry.content` has it. */
  content: z.record(z.string(), z.unknown()),
  area: z.string().nullable(),
  /** `database crm`, `document refund-policy.pdf`. */
  sources: z.array(z.string()),
  state: z.enum(COMPANY_MAP_STATES),
  /** An approved text counts now. */
  counts: z.boolean(),
  revision: Revision,
  /** There is more in it than the caller may see, so they cannot change it. */
  more: z.boolean(),
}).meta({ id: 'CompanyMapGraphText' })
export type CompanyMapGraphText = z.infer<typeof CompanyMapGraphText>
/** The entries that were asked for, those that name them, those that name these, and everything that one of them names. One that is not there for the caller is left out. */
export const CompanyMapGraphTexts = z.strictObject({ entries: z.array(CompanyMapGraphText).max(L.texts) }).meta({ id: 'CompanyMapGraphTexts' })
export type CompanyMapGraphTexts = z.infer<typeof CompanyMapGraphTexts>

const Column = z.string().min(1).max(300)
/** How a key of a source becomes the one that all sources share, as the key rule of a thing says it. */
const Rule = z.record(z.string().max(100), z.unknown()).refine(isFlatEnough, TOO_DEEP_MESSAGE)
/** `isFirst`: several of its rows are one thing, and only the first of them counts (`first_by` of a part). */
const LinkPlace = z.strictObject({ source: z.string().min(1).max(300), table: z.string().min(1).max(1_000), columns: z.array(Column).max(L.columns), key: z.array(Column).max(L.keyParts), rule: Rule.optional(), isFirst: z.literal(true).optional() })
const LinkEnd = z.strictObject({ title: Name.refine(noBidiControls, BIDI_CONTROLS_MESSAGE), isThing: z.boolean(), isNew: z.literal(true).optional(), places: z.array(LinkPlace).min(1).max(L.parts) })
/** Two sides of a link, each with the tables in which it lies, as the map names them. `isNew`: it becomes a thing with this link, so a rule for its own key is looked for too. `chosen`: only these columns, and this rule when there is one. */
export const CompanyMapLinkTry = z.strictObject({
  from: LinkEnd,
  to: LinkEnd,
  chosen: z.strictObject({ holds: z.enum(['from', 'to']), place: z.number().int().min(0).max(L.parts), columns: z.array(Column).min(1).max(L.keyParts), rule: Rule.optional() }).optional(),
}).meta({ id: 'CompanyMapLinkTry' })
export type CompanyMapLinkTry = z.input<typeof CompanyMapLinkTry>

const Count = z.number().int().min(0)
const TriedLink = z.strictObject({
  /** The side whose columns hold the key of the other one, and the place of their table in its list. */
  holds: z.enum(['from', 'to']),
  place: Count,
  columns: z.array(Column).max(L.keyParts),
  rule: z.record(z.string(), z.unknown()),
  /** How the key of the other side becomes the one that both share. */
  keyRule: z.record(z.string(), z.unknown()),
  many: z.enum(['from', 'to', 'both', 'none']),
  /** Different keys on that side, those of them that were compared, and how many of these find one row, none or several. `empty`: rows without a key. */
  count: z.strictObject({ keys: Count, looked: Count, one: Count, none: Count, several: Count, empty: Count }),
  /** Every key was compared, and not only a part of them. */
  all: z.boolean(),
  /** The share of made-up keys of the same shape that would find a partner too. */
  byChance: z.number().min(0).max(1),
})
export const COMPANY_MAP_NO_LINK = [
  /** The caller has no way to ask this source, or there is none. */
  'no_way', 'no_table',
  /** Two objects in two sources: one of them has to be a thing. */
  'two_sources', 'no_key', 'no_column', 'no_rule', 'no_keys',
  /** A source gave no answer: `because` says why. */
  'not_asked',
] as const
/** What was found. No key of a source is in it, only counts. */
export const CompanyMapLinkTried = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), link: TriedLink, others: z.array(TriedLink).max(3) }),
  z.strictObject({
    ok: z.literal(false), why: z.enum(COMPANY_MAP_NO_LINK),
    /** What the source is called that gave no answer, or that cannot be asked. */
    source: z.string().nullable(),
    because: z.string().max(40).nullable(),
  }),
]).meta({ id: 'CompanyMapLinkTried' })
export type CompanyMapLinkTried = z.infer<typeof CompanyMapLinkTried>
export type CompanyMapTriedLink = z.infer<typeof TriedLink>

/**
 * Everything that somebody has changed in the graph, saved with one press. `make`: a new entry, whose `id` the others may name; is it taken by one that the caller does not see, it gets the
 * next one, and they follow. Each of the others names the `revision` that the caller has seen.
 *
 * `approve`: what the caller may approve counts at once, which is so only for somebody who is alone in the organisation. Everything else becomes a draft.
 */
export const CompanyMapGraphSave = z.strictObject({
  entries: z.array(z.discriminatedUnion('do', [
    z.strictObject({ do: z.literal('make'), kind: Kind, id: EntryId, content: Content, area: Area.optional() }),
    z.strictObject({ do: z.literal('change'), kind: Kind, id: EntryId, revision: Revision, content: Content }),
    z.strictObject({ do: z.literal('take_out'), kind: Kind, id: EntryId, revision: Revision }),
  ])).min(1).max(COMPANY_MAP_LIMITS.saved).refine((all) => new Set(all.map(({ kind, id }) => `${kind}/${id}`)).size === all.length, { error: 'has the same entry twice' }),
  approve: z.boolean().default(false),
  note: z.string().trim().max(COMPANY_MAP_LIMITS.note).refine(noBidiControls, BIDI_CONTROLS_MESSAGE).default(''),
}).meta({ id: 'CompanyMapGraphSave' })
export type CompanyMapGraphSave = z.input<typeof CompanyMapGraphSave>
export const COMPANY_MAP_SAVED_AS = [
  /** It counts from now on, or is out and does not any more. */
  'counts', 'out',
  /** It waits for somebody else's yes. */
  'draft',
  /** It counts as before, until somebody who may decides that it goes. */
  'leaving',
  /** It said this already. */
  'same',
] as const
export const CompanyMapGraphSaved = z.strictObject({
  /** The version of the map that this made, or null: what counts is the same as before. */
  version: CompanyMapVersionMark.nullable(),
  /** What `counts` is measured first, and answers come out of it after that (PRV-2). */
  waits: z.boolean(),
  entries: z.array(CompanyMapKey.extend({
    /** The id that was sent, when the entry has another one. */
    was: EntryId.nullable(),
    became: z.enum(COMPANY_MAP_SAVED_AS),
    revision: Revision,
    /** Of a draft whose approval was wished: what keeps it from counting at once. */
    why: z.enum(COMPANY_MAP_REFUSALS).nullable(),
  })).max(COMPANY_MAP_LIMITS.saved),
}).meta({ id: 'CompanyMapGraphSaved' })
export type CompanyMapGraphSaved = z.infer<typeof CompanyMapGraphSaved>

/**
 * A page says it when its graph opens, when another entry is opened in it, and each half minute. `window`: the line on which it hears what changes (`companyMap.events`); when that ends it is
 * over. An entry that is not there for this person is taken as none, without a word.
 */
export const CompanyMapGraphHere = z.strictObject({ window: Id, entry: Key.nullable(), gone: z.literal(true).optional() }).meta({ id: 'CompanyMapGraphHere' })
export type CompanyMapGraphHere = z.infer<typeof CompanyMapGraphHere>

const MAP = '/api/v1/orgs/:orgId/company-map'
const ofOrg = z.strictObject({ orgId: Id })
export const COMPANY_MAP_GRAPH_ROUTES = {
  'companyMapGraph.get': defineRoute({ id: 'companyMapGraph.get', method: 'GET', path: `${MAP}/graph`, auth: 'session_or_token', scopes: ['company_map:read'], scope: 'org', params: ofOrg, response: CompanyMapGraph, packed: true }),
  'companyMapGraph.parts': defineRoute({ id: 'companyMapGraph.parts', method: 'GET', path: `${MAP}/graph/parts`, auth: 'session_or_token', scopes: ['company_map:read'], scope: 'org', params: ofOrg, query: CompanyMapGraphPartsQuery, response: CompanyMapGraphParts, packed: true }),
  'companyMapGraph.find': defineRoute({ id: 'companyMapGraph.find', method: 'GET', path: `${MAP}/graph/find`, auth: 'session_or_token', scopes: ['company_map:read'], scope: 'org', params: ofOrg, query: CompanyMapGraphFindQuery, response: CompanyMapGraphFound }),
  'companyMapGraph.place': defineRoute({ id: 'companyMapGraph.place', method: 'PUT', path: `${MAP}/graph/places`, auth: 'session', scope: 'org', params: ofOrg, body: CompanyMapGraphPlaces, response: z.undefined(), status: 204 }),
  'companyMapGraph.here': defineRoute({ id: 'companyMapGraph.here', method: 'PUT', path: `${MAP}/graph/here`, auth: 'session', scope: 'org', params: ofOrg, body: CompanyMapGraphHere, response: z.undefined(), status: 204 }),
  'companyMapGraph.texts': defineRoute({ id: 'companyMapGraph.texts', method: 'GET', path: `${MAP}/graph/texts`, auth: 'session', scope: 'org', params: ofOrg, query: CompanyMapGraphTextsQuery, response: CompanyMapGraphTexts, packed: true }),
  'companyMapGraph.tryLink': defineRoute({ id: 'companyMapGraph.tryLink', answerSeconds: 60, method: 'POST', path: `${MAP}/graph/try-link`, auth: 'session', scope: 'org', params: ofOrg, body: CompanyMapLinkTry, response: CompanyMapLinkTried }),
  'companyMapGraph.save': defineRoute({ id: 'companyMapGraph.save', answerSeconds: 50, method: 'POST', path: `${MAP}/graph/changes`, auth: 'session', scope: 'org', params: ofOrg, body: CompanyMapGraphSave, response: CompanyMapGraphSaved, idempotency: 'supported', maxBodyBytes: COMPANY_MAP_LIMITS.draftBytes }),
} as const
