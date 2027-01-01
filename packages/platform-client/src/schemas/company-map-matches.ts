/**
 * ONE-3 (#2443): matches of the company map (docs/agents/matching.md). Two lists without a common number, such as the clients of Support and the customers of the CRM, are compared
 * by name, address and phone. Which fields, and from where on a pair is sure, is an entry of the map (kind `match`), and somebody approves it there. Here is what came out of it.
 *
 * Under /api/v1/orgs/:orgId/company-map/matches:
 *
 * GET  /:entryId        companyMap.match.get   company_map.read                the last matches, what is kept, and whether one is on its way
 * POST /:entryId/runs   companyMap.match.run   company_map.write, data.ask     makes it now
 * POST /:entryId/stop   companyMap.match.stop  company_map.write, data.ask     ends the one that is on its way
 * PUT  /:entryId/kept   companyMap.match.keep  company_map.approve, data.ask   keeps the pairs of this match, or forgets them
 * GET  /:entryId/pairs  companyMap.match.pairs company_map.read, data.ask      the kept pairs, with what agrees and what does not
 *
 * Both lists are read with the rights of the person. Whoever may not ask both sources gets no number and no pair, and hears of neither. Nothing of a record is kept but, where
 * somebody switched it on, the two keys of a pair, encrypted. Only people start and keep: no token does. While `cloud.company_map` is off every route answers 403 `feature_disabled`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { StudioPerson } from './studio-projects.ts'

export const MAP_MATCH_LIMITS = {
  /** Records of each list, when the match is made anew for each question, and when its pairs are kept. */
  rowsAnew: 50_000,
  rowsKept: 200_000,
  /** The last ones of a match, in one answer. */
  runs: 30,
  /** Pairs on one page. */
  pairs: 50,
  /** What came out is kept so long. Of the pairs only those of the last match are kept, and no longer than the match is. */
  keptDays: 90,
} as const
const L = MAP_MATCH_LIMITS

/** What two records are compared by. */
export const MAP_MATCH_FIELDS = ['name', 'street', 'postalCode', 'town', 'country', 'phone', 'mail', 'born', 'number'] as const
export type MapMatchField = (typeof MAP_MATCH_FIELDS)[number]

const Count = z.number().int().min(0)
const Share = z.number().min(0).max(1)

/** Counts alone. `without`: records without a key or without anything to compare. `same`, `look` and `none` are records of the list `from`. */
export const MapMatchNumbers = z.strictObject({
  lefts: Count, rights: Count, without: z.strictObject({ lefts: Count, rights: Count }), same: Count, look: Count, none: Count, ms: z.number().min(0),
})
export type MapMatchNumbers = z.infer<typeof MapMatchNumbers>

/** What a match does now: it looks at both lists, it reads them (records of each so far, and of how many), it compares. */
export const MapMatchStep = z.discriminatedUnion('at', [
  z.strictObject({ at: z.literal('looking') }),
  z.strictObject({ at: z.literal('reading'), from: Count, to: Count, of: Count }),
  z.strictObject({ at: z.literal('matching') }),
])
export type MapMatchStep = z.infer<typeof MapMatchStep>

/**
 * Why a match found nothing. The page has a sentence for each; `details` holds names of the map and numbers, never a value of a source. `said` in them are words of the
 * database or of its limits. `no_right`: its person may not ask any more. `no_entry`: the text that was to be matched is not there any more. `lost`: it ended its program again and again.
 */
export const MAP_MATCH_REASONS = [
  'no_object', 'no_field', 'closed_field', 'no_source', 'some_rows', 'no_table', 'no_column', 'hidden_column', 'no_key', 'too_many', 'too_many_anew', 'no_room', 'portions', 'day', 'moves', 'not_asked', 'away', 'too_long', 'broken',
  'no_right', 'no_entry', 'stopped', 'lost',
] as const
export type MapMatchReason = (typeof MAP_MATCH_REASONS)[number]
export const MapMatchWhy = z.strictObject({ reason: z.enum(MAP_MATCH_REASONS), details: z.record(z.string(), z.union([z.string(), z.number()])) })
export type MapMatchWhy = z.infer<typeof MapMatchWhy>

export const MapMatchRun = z.strictObject({
  id: Id,
  /** `waiting`: it is on its way, or is tried again at `nextAt`. */
  state: z.enum(['waiting', 'done', 'failed', 'stopped']),
  /** `night`: by itself, for the pairs that are kept. */
  by: z.enum(['person', 'night']),
  /** With whose rights. Null for a person whose account was deleted. */
  person: StudioPerson.nullable(),
  /** It was made with the match as it stands now. False: somebody has changed the fields or the borders since. */
  isOfNow: z.boolean(),
  step: MapMatchStep.nullable(),
  /** `all`: every record was read. `new`: only what is new, at night. `nothing`: nothing was new. */
  kind: z.enum(['all', 'new', 'nothing']).nullable(),
  numbers: MapMatchNumbers.nullable(),
  /** Since the match before, for kept pairs: records that came or changed on each side (null: nobody can say), and pairs that do not hold any more. */
  news: z.strictObject({ from: Count.nullable(), to: Count.nullable(), gone: Count }).nullable(),
  /** Why it found nothing, or why it waits for another try. */
  why: MapMatchWhy.nullable(),
  at: Timestamp,
  endedAt: Timestamp.nullable(),
  nextAt: Timestamp.nullable(),
})
export type MapMatchRun = z.infer<typeof MapMatchRun>

export const MapMatchKept = z.strictObject({
  /** Who switched it on. Their rights read the lists at night. */
  person: StudioPerson,
  since: Timestamp,
  /** `no_right`: that person may not ask both sources any more. `entry`: the match does not count in the map any more. No pair is kept then. */
  paused: z.enum(['no_right', 'entry']).nullable(),
  /** When the kept pairs were found, or null: none is kept yet. */
  matchedAt: Timestamp.nullable(),
  nextAt: Timestamp.nullable(),
})
export type MapMatchKept = z.infer<typeof MapMatchKept>

export const MapMatch = z.strictObject({
  entryId: z.string(),
  /** From `sure` on two records are the same, from `look` on somebody should look. Null when the match does not fit the map (`why`). */
  borders: z.strictObject({ sure: Share, look: Share }).nullable(),
  /** An approved text of this match is in use. Without one, questions do not use it, and no pair can be kept. */
  counts: z.boolean(),
  /** What keeps it from being made, such as a field that is gone. Null: nothing. */
  why: MapMatchWhy.nullable(),
  /** The last ones, the newest first. */
  runs: z.array(MapMatchRun).max(L.runs),
  kept: MapMatchKept.nullable(),
  may: z.strictObject({ run: z.boolean(), keep: z.boolean() }),
})
export type MapMatch = z.infer<typeof MapMatch>

/** How each comparison of two records came out. It holds no value of a record. What each word means: `OUTCOMES` in packages/data-across/src/match/fields.ts. */
export const MapMatchOutcomes = z.strictObject({
  name: z.enum(['none', 'same', 'almost', 'within', 'shared', 'other']),
  kind: z.enum(['none', 'same', 'one_age', 'other_form', 'other_age']),
  address: z.enum(['none', 'same', 'almost', 'many', 'street', 'house', 'code', 'town', 'other']),
  phone: z.enum(['none', 'same', 'many', 'line', 'other']),
  mail: z.enum(['none', 'same', 'many', 'company', 'person', 'other']),
  born: z.enum(['none', 'same', 'almost', 'other']),
  number: z.enum(['none', 'same', 'other']),
})
export type MapMatchOutcomes = z.infer<typeof MapMatchOutcomes>

/** The keys of both records, as their sources write them: one value for each field of the key. */
const Key = z.array(z.string()).min(1)
export const MapMatchPair = z.strictObject({ from: Key, to: Key, result: z.enum(['same', 'look']), sure: Share, outcomes: MapMatchOutcomes })
export type MapMatchPair = z.infer<typeof MapMatchPair>
export const MapMatchPairs = z.strictObject({
  pairs: z.array(MapMatchPair).max(L.pairs),
  /** Where the next page begins, or null after the last one. */
  next: Count.nullable(),
  total: Count,
  /** When they were found. */
  at: Timestamp,
})
export type MapMatchPairs = z.infer<typeof MapMatchPairs>

const MATCH = '/api/v1/orgs/:orgId/company-map/matches/:entryId' as const
const ofMatch = z.strictObject({ orgId: Id, entryId: z.string().min(1).max(64) })
const people = { auth: 'session', scope: 'org', params: ofMatch } as const

export const MAP_MATCH_ROUTES = {
  'companyMap.match.get': defineRoute({ ...people, id: 'companyMap.match.get', method: 'GET', path: MATCH, response: MapMatch }),
  'companyMap.match.run': defineRoute({ ...people, id: 'companyMap.match.run', method: 'POST', path: `${MATCH}/runs`, body: z.strictObject({}), response: MapMatch }),
  'companyMap.match.stop': defineRoute({ ...people, id: 'companyMap.match.stop', method: 'POST', path: `${MATCH}/stop`, body: z.strictObject({ run: Id }), response: MapMatch }),
  'companyMap.match.keep': defineRoute({ ...people, id: 'companyMap.match.keep', method: 'PUT', path: `${MATCH}/kept`, body: z.strictObject({ keep: z.boolean() }), response: MapMatch }),
  'companyMap.match.pairs': defineRoute({
    ...people, id: 'companyMap.match.pairs', method: 'GET', path: `${MATCH}/pairs`,
    query: z.strictObject({ result: z.enum(['same', 'look']).default('look'), after: z.coerce.number().int().min(0).max(1_000_000).default(0) }), response: MapMatchPairs,
  }),
} as const
