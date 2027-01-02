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
 * ONE-4 (#2444): a person looks at the doubtful ones, and the program learns from what they say. Whoever approves in the map does it:
 *
 * POST /:entryId/look                    companyMap.match.look     company_map.approve, data.ask  the next pairs, with the fields of both records read now with the rights of this person
 * POST /:entryId/answers                 companyMap.match.answer   company_map.approve, data.ask  these two are one thing, or two, or: later
 * GET  /:entryId/answers                 companyMap.match.answers  company_map.read, data.ask     what people said, without the records
 * POST /:entryId/answers/:answerId/back  companyMap.match.back     company_map.approve, data.ask  takes an answer back
 *
 * The keys stand in the body and never in an address, which ends up in logs.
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
  /** Pairs with their records in one answer: what somebody looks at in a minute. */
  looks: 10,
  /** Pairs that a page has already and does not want again. */
  has: 60,
  /** What came out is kept so long. Of the pairs only those of the last match are kept, and no longer than the match is. */
  keptDays: 90,
} as const
const L = MAP_MATCH_LIMITS

/** What two records are compared by. */
export const MAP_MATCH_FIELDS = ['name', 'street', 'postalCode', 'town', 'country', 'phone', 'mail', 'born', 'number'] as const
export type MapMatchField = (typeof MAP_MATCH_FIELDS)[number]

const Count = z.number().int().min(0)
const Share = z.number().min(0).max(1)
const Result = z.enum(['same', 'look'])

/** ONE-4: what people said about pairs of these two lists, and what it taught. */
export const MapMatchTaught = z.strictObject({
  said: Count,
  /** After so many more answers it is worked out again from where on a pair is sure. */
  until: Count,
  /** When that was done last, or null: not yet. */
  taughtAt: Timestamp.nullable(),
  /** Of the answered pairs, those that the program would take by itself now, and how many of them are one thing. */
  sure: Count,
  sureRight: Count,
})
export type MapMatchTaught = z.infer<typeof MapMatchTaught>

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
  'not_complete', 'no_object', 'no_field', 'closed_field', 'no_source', 'some_rows', 'no_table', 'no_column', 'hidden_column', 'no_key', 'too_many', 'too_many_anew', 'no_room', 'portions', 'day', 'moves', 'not_asked', 'away', 'too_long', 'broken',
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
  /** The numbers of the last match with what people said since. Null: no pair is kept yet. */
  numbers: MapMatchNumbers.nullable(),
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
  /** What people said. Null: nobody has said anything, or this person may not ask both sources. */
  answers: MapMatchTaught.nullable(),
  /** `decide`: pairs are kept, and this person says which are the same. */
  may: z.strictObject({ run: z.boolean(), keep: z.boolean(), decide: z.boolean() }),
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
/** `isSaid`: a person said that the two are the same. */
export const MapMatchPair = z.strictObject({ from: Key, to: Key, result: Result, sure: Share, outcomes: MapMatchOutcomes, isSaid: z.boolean() })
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

export const MAP_MATCH_SAID = ['same', 'other'] as const
/** One answer, without the records. */
export const MapMatchAnswer = z.strictObject({
  id: Id,
  from: Key,
  to: Key,
  said: z.enum(MAP_MATCH_SAID),
  /** Null for a person whose account was deleted. */
  person: StudioPerson.nullable(),
  at: Timestamp,
  /** The two records say something else now, and somebody should look once more. Until then the answer holds. */
  asksAgain: z.boolean(),
})
export type MapMatchAnswer = z.infer<typeof MapMatchAnswer>
export const MapMatchAnswers = z.strictObject({ answers: z.array(MapMatchAnswer).max(L.pairs), next: Count.nullable(), total: Count })
export type MapMatchAnswers = z.infer<typeof MapMatchAnswers>

/** A value in pieces: those that the other record has not are marked. Of a phone and a mail address only a part is here. */
const Parts = z.array(z.strictObject({ text: z.string(), differs: z.boolean() })).nullable()
export const MapMatchField = z.strictObject({ as: z.enum(MAP_MATCH_FIELDS), is: z.enum(['same', 'other', 'missing']), from: Parts, to: Parts })
export type MapMatchFieldBeside = z.infer<typeof MapMatchField>
/** Two records beside each other. Nobody keeps this: it is read from both sources for this answer. */
export const MapMatchLooked = z.strictObject({
  from: Key,
  to: Key,
  /** `same`: the program is sure of this one. Some of those are asked too, because nobody would find its mistakes otherwise. */
  result: Result,
  sure: Share,
  /** Others of the list `to` fit nearly as well. */
  isOneOfSeveral: z.boolean(),
  outcomes: MapMatchOutcomes,
  /** Somebody put it off. */
  later: z.boolean(),
  /** What somebody said of it, when the records speak against it now. */
  before: MapMatchAnswer.nullable(),
  /** A record that is not there any more. Then there is nothing to decide. */
  gone: z.enum(['from', 'to', 'both']).nullable(),
  fields: z.array(MapMatchField),
})
export type MapMatchLooked = z.infer<typeof MapMatchLooked>
export const MapMatchLook = z.strictObject({
  pairs: z.array(MapMatchLooked).max(L.looks),
  /** So many are to be looked at, with these, and without those that somebody put off. */
  left: Count,
  /** So many somebody has put off. */
  later: Count,
  /** Why there is nothing to see now, such as a source that is away. */
  why: MapMatchWhy.nullable(),
})
export type MapMatchLook = z.infer<typeof MapMatchLook>
/** What became of an answer, and the numbers with it. */
export const MapMatchAnswered = z.strictObject({
  /** To take it back. Null: it was put off, or taken back. */
  id: Id.nullable(),
  /** With this answer it was worked out again from where on a pair is sure. */
  taught: z.boolean(),
  same: Count, look: Count, none: Count,
  answers: MapMatchTaught,
})
export type MapMatchAnswered = z.infer<typeof MapMatchAnswered>

/** What stands in a question to the source: a longer one is no key. */
const KeyIn = z.array(z.string().max(1_000)).min(1).max(10)
/** Pairs that a page has. */
const PairsIn = z.array(z.strictObject({ from: KeyIn, to: KeyIn })).max(L.has).default([])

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
  'companyMap.match.look': defineRoute({
    ...people, id: 'companyMap.match.look', method: 'POST', path: `${MATCH}/look`,
    /** `has`: pairs that the page has already. `later`: also those that somebody put off, and these first. */
    body: z.strictObject({ has: PairsIn, later: z.boolean().default(false) }), response: MapMatchLook,
  }),
  'companyMap.match.answer': defineRoute({
    ...people, id: 'companyMap.match.answer', method: 'POST', path: `${MATCH}/answers`,
    /**
     * `instead`: the answer that this person has seen beside the pair and replaces. Without it nobody overwrites what somebody else said. `waits`: pairs that this person has before them, or
     * has decided and not sent yet. They can still be decided when the program learns from this answer and would take them for two things.
     */
    body: z.strictObject({ from: KeyIn, to: KeyIn, answer: z.enum(['same', 'other', 'later']), instead: Id.nullable().default(null), waits: PairsIn }), response: MapMatchAnswered,
  }),
  'companyMap.match.answers': defineRoute({
    ...people, id: 'companyMap.match.answers', method: 'GET', path: `${MATCH}/answers`,
    query: z.strictObject({ after: z.coerce.number().int().min(0).max(1_000_000).default(0) }), response: MapMatchAnswers,
  }),
  'companyMap.match.back': defineRoute({
    auth: 'session', scope: 'org', params: ofMatch.extend({ answerId: Id }), id: 'companyMap.match.back', method: 'POST', path: `${MATCH}/answers/:answerId/back`, body: z.strictObject({}), response: MapMatchAnswered,
  }),
} as const
