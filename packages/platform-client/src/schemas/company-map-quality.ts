/**
 * PRV-2 (#2477): how right the company map is (docs/cloud/company-map-quality.md). People write down questions whose answer they know. They are asked again for each new version of the map and
 * for each new model, and a version or a model that is worse does not count until somebody says that it may.
 *
 * GET    /api/v1/orgs/:orgId/company-map/quality                             companyMap.quality.get       company_map.read
 * GET    /api/v1/orgs/:orgId/company-map/quality/questions                   companyMap.quality.questions company_map.read
 * POST   /api/v1/orgs/:orgId/company-map/quality/questions                   companyMap.quality.add       company_map.write
 * PATCH  /api/v1/orgs/:orgId/company-map/quality/questions/:questionId       companyMap.quality.change    company_map.write
 * DELETE /api/v1/orgs/:orgId/company-map/quality/questions/:questionId       companyMap.quality.remove    company_map.write
 * POST   /api/v1/orgs/:orgId/company-map/quality/questions/:questionId/now   companyMap.quality.now       data.ask: counts again what came out last
 * POST   /api/v1/orgs/:orgId/company-map/quality/measures                    companyMap.quality.measure   company_map.write, and data.ask
 * POST   /api/v1/orgs/:orgId/company-map/quality/measures/:measureId/stop    companyMap.quality.stop      company_map.write
 * POST   /api/v1/orgs/:orgId/company-map/quality/let-count                   companyMap.quality.letCount  company_map.approve
 *
 * Everybody sees the questions whose sources they may ask, and the counts of those alone. A known answer is a value of a source that a person wrote down: it is for the same people, and in no
 * log and no audit row. What came out is never kept: `now` counts it again, with the rights of whoever looks.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, isOneLine, noBidiControls, Page, PageQuery, Timestamp } from './common.ts'
import { CompanyMapVersionMark } from './company-map.ts'
import { MapAnswer } from './company-map-ask.ts'
import { TimeZone } from './workspaces.ts'

export const MAP_QUALITY_LIMITS = {
  /** Of an organisation. */
  questions: 1_000,
  questionChars: 1_000,
  /** Numbers that are right too, when a question can be meant in several ways. */
  also: 3,
  rows: 100,
  labelChars: 200,
  /** That one question can need. */
  sources: 20,
  searchChars: 200,
  /** What a measurement found stays so long. The newest one of each question stays as long as the question. */
  keptDays: 400,
} as const
const L = MAP_QUALITY_LIMITS

/** As a database writes a number, with a point and without signs for thousands: `42483535.19`. */
export const KnownNumber = z.string().max(60).regex(/^-?(?:0|[1-9]\d{0,39})(?:\.\d{1,12})?$/, 'must be a number such as 1234.5')

/**
 * What somebody knows to be right. It is counted up to as many digits as it has: with 4.1 known, 4.0973 is right. `none`: the sources cannot say it, and a number would be wrong.
 */
export const MapKnownAnswer = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('number'), is: KnownNumber, also: z.array(KnownNumber).max(L.also).default([]) }),
  z.strictObject({
    kind: z.literal('rows'),
    rows: z.array(z.strictObject({ label: z.string().trim().max(L.labelChars).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }), is: KnownNumber })).min(1).max(L.rows),
    /** Their order belongs to the answer, as in "the five largest". */
    ranked: z.boolean().default(false),
  }),
  z.strictObject({ kind: z.literal('none') }),
])
export type MapKnownAnswer = z.output<typeof MapKnownAnswer>

/** What somebody writes down: one of these, or a kept answer that is counted again each time, for what is right today and another number tomorrow. */
export const MapKnownNew = z.union([MapKnownAnswer, z.strictObject({ kind: z.literal('page'), page: Id })])
export type MapKnownNew = z.input<typeof MapKnownNew>
/** `title` null: the kept answer is gone, and nobody knows the right number any more. */
export const MapKnown = z.union([MapKnownAnswer, z.strictObject({ kind: z.literal('page'), page: z.strictObject({ id: Id, title: z.string().max(400) }).nullable() })])
export type MapKnown = z.output<typeof MapKnown>

/** `right`: the known answer, or none where nobody can know it. `wrong`: another number. `open`: no number, though there is one. `failed`: a model, a source or a limit stood in the way, so nobody can say. */
export const MAP_VERDICTS = ['right', 'wrong', 'open', 'failed'] as const
export type MapVerdict = (typeof MAP_VERDICTS)[number]
/**
 * Why, beside a question that is not right. `which`: it asked back. The reasons of a question that Ask cannot answer: `meaning` to `unsure`. `stopped`: what it rests on gives no answer now (CMP-8). What stood in the way: `no_right` (whoever measured may not ask
 * any more), `known` (the kept answer could not be counted), `away` (the model or the source did not answer), `limit` (a limit of money, time or questions).
 */
export const MAP_VERDICT_WHYS = ['which', 'meaning', 'missing', 'future', 'hidden', 'list', 'reason', 'change', 'other', 'unsure', 'stopped', 'no_right', 'known', 'away', 'limit'] as const
export type MapVerdictWhy = (typeof MAP_VERDICT_WHYS)[number]

const Count = z.number().int().min(0)
const Person = z.strictObject({ id: Id, name: z.string().nullable() })
const SourceKey = z.string().min(1).max(64)
const QuestionText = z.string().trim().min(1).max(L.questionChars).refine(isOneLine, 'must be one line').refine(noBidiControls, 'must not turn the direction of the text')

export const MapQuestionResult = z.strictObject({
  verdict: z.enum(MAP_VERDICTS),
  /** A wrong number that said itself that something is not sure. */
  isWarned: z.boolean(),
  why: z.enum(MAP_VERDICT_WHYS).nullable(),
  at: Timestamp,
  /** The question or its known answer was changed after it. */
  isOld: z.boolean(),
  /** It had a number or rows, and `now` can count them again. */
  hasAnswer: z.boolean(),
  /** It was right with what counted before, and asking it again changed nothing. */
  isWorse: z.boolean(),
})
export const MapQuestion = z.strictObject({
  id: Id,
  question: z.string(),
  known: MapKnown,
  /** The sources that an answer needs. Whoever may not ask one of them does not see the question. */
  sources: z.array(z.strictObject({ key: z.string(), name: z.string().nullable() })),
  revision: z.number().int().min(1),
  addedBy: Person.nullable(),
  changedAt: Timestamp,
  /** What came out last. Null: it was not measured yet. */
  last: MapQuestionResult.nullable(),
})
export type MapQuestion = z.output<typeof MapQuestion>

/** `person`: somebody pressed Measure now. `version`, `model`: by itself, because one came that is not measured yet. */
export const MAP_MEASURE_WHYS = ['person', 'version', 'model'] as const
export const MAP_MEASURE_STATES = ['waiting', 'done', 'failed', 'stopped'] as const
/** Why it ended early. What was found until then stays. `right`: whoever started it may not ask any more. */
export const MAP_MEASURE_ENDS = ['person', 'right', 'model', 'limit', 'broken'] as const
export const MapMeasure = z.strictObject({
  id: Id,
  why: z.enum(MAP_MEASURE_WHYS),
  state: z.enum(MAP_MEASURE_STATES),
  ended: z.enum(MAP_MEASURE_ENDS).nullable(),
  /** Of the map that was asked. Null: nothing counted in it yet. */
  version: CompanyMapVersionMark.nullable(),
  /** Null: there was none. Then only the programs are measured: what was counted before is counted again in the same way. */
  model: z.string().nullable(),
  person: Person.nullable(),
  at: Timestamp,
  endedAt: Timestamp.nullable(),
  /** The model or a source did not answer: it goes on at this time. */
  triesAgainAt: Timestamp.nullable(),
  /** Of the questions that you see. */
  questions: Count,
  done: Count,
  /** So many were right before and are asked once more. */
  again: Count,
  /** What the model cost. Null: nobody knows its price, or somebody else's questions are in it. */
  usd: z.number().min(0).nullable(),
  /** One that decides whether something new counts can be stopped only by somebody who may approve. */
  mayStop: z.boolean(),
})
export type MapMeasure = z.output<typeof MapMeasure>

const Share = z.strictObject({ right: Count, of: Count })
/** What the newest result of each question says, over the questions that you see. */
export const MapQualityCounts = z.strictObject({
  /** Questions that have an answer and were measured. */
  answers: Share,
  /** Questions that nobody can answer, and that were measured. */
  refusals: Share,
  /** Wrong numbers that look right, and those that say that something is not sure. */
  wrong: Count,
  warned: Count,
  open: Count,
  failed: Count,
  notMeasured: Count,
})
export type MapQualityCounts = z.output<typeof MapQualityCounts>

/** Why nobody can measure now. `right`: you may not. `off`: databases are switched off. `question`: there is none yet. `model`: there is none, and nothing was counted before that could be counted again. */
export const MAP_QUALITY_WAITS = ['right', 'off', 'question', 'model'] as const
/** Why what is new counts without having been measured: `right`: whoever approved it may not ask the sources, `question`: they see none; `person`: somebody who may approve did not want to wait. The others as above. */
export const MAP_NOT_MEASURED = ['person', 'right', 'question', 'off', 'model', 'limit', 'broken'] as const
/** Something new that does not count yet: a version of the map, or a model of the organisation. `waits`: it is measured soon, or now. `worse`: a question that was right came out wrong, and somebody has to say yes. */
export const MapGate = z.strictObject({
  state: z.enum(['waits', 'worse']),
  /** What waits. Null: only the other one is new. */
  version: CompanyMapVersionMark.nullable(),
  model: z.string().nullable(),
  /** What answers come out of until then. `version` null: nothing counted before. */
  counts: z.strictObject({ version: CompanyMapVersionMark.nullable(), model: z.string().nullable() }),
  since: Timestamp,
  /** Questions that came out worse, of those that you see, and whether there are others. */
  worse: Count,
  hidesWorse: z.boolean(),
  mayLetCount: z.boolean(),
})
export type MapGate = z.output<typeof MapGate>

export const MapQuality = z.strictObject({
  may: z.strictObject({ write: z.boolean(), measure: z.boolean() }),
  waits: z.enum(MAP_QUALITY_WAITS).nullable(),
  /** The model that questions are asked with now. */
  model: z.string().nullable(),
  questions: Count,
  counts: MapQualityCounts,
  /** Entries that a program or an agent had drafted and that somebody has decided on: so many were approved as they were. Of those that you see. */
  proposals: Share,
  /** The newest one that ended, and the one that goes on. */
  last: MapMeasure.nullable(),
  running: MapMeasure.nullable(),
  /** Something new waits. Null: everything that there is counts. */
  gate: MapGate.nullable(),
  /** The last thing that came counts without having been measured. */
  notMeasured: z.strictObject({ why: z.enum(MAP_NOT_MEASURED), at: Timestamp }).nullable(),
})
export type MapQuality = z.output<typeof MapQuality>

/** PRV-4: how questions over several sources went in the last days, for whoever looks after the sources. Out of their record, and without the name of a person, a source or a question. */
export const MapUnderLoad = z.strictObject({
  days: Count,
  /** The ten minutes in which the most people asked at once, and how long 95 of 100 answers took then at the most. */
  most: z.strictObject({ people: Count, answers: Count, at: Timestamp, ms: Count }).nullable(),
  /** A source did not answer, so there was no answer: how long 95 of 100 of them took at the most to say so. */
  away: z.strictObject({ questions: Count, ms: Count }).nullable(),
  /** The program was stopped while it worked. Nobody got a part of an answer. */
  stopped: Count,
  /** The one of which the most went through the closed process, which puts the rows together. */
  largest: z.strictObject({ rows: Count, ms: Count, memoryBytes: Count }).nullable(),
})
export type MapUnderLoad = z.output<typeof MapUnderLoad>

const Content = z.strictObject({ question: QuestionText, known: MapKnownNew, sources: z.array(SourceKey).max(L.sources).transform((keys) => [...new Set(keys)].sort()) })
/** `id`: made by whoever writes, so that the same one sent twice is there once. */
export const MapQuestionAdd = Content.extend({ id: Id })
export type MapQuestionAdd = z.input<typeof MapQuestionAdd>
/** `seen`: the revision that was on the screen. */
export const MapQuestionChange = Content.extend({ seen: z.number().int().min(1) })
export type MapQuestionChange = z.input<typeof MapQuestionChange>

const QUALITY = '/api/v1/orgs/:orgId/company-map/quality' as const
const Org = z.strictObject({ orgId: Id })
const ofQuestion = Org.extend({ questionId: Id })
const people = { auth: 'session', scope: 'org' } as const

export const MAP_QUALITY_ROUTES = {
  'companyMap.quality.get': defineRoute({ ...people, id: 'companyMap.quality.get', method: 'GET', path: QUALITY, params: Org, response: MapQuality }),
  'companyMap.quality.load': defineRoute({ ...people, id: 'companyMap.quality.load', method: 'GET', path: `${QUALITY}/load`, params: Org, response: MapUnderLoad }),
  'companyMap.quality.questions': defineRoute({
    ...people, id: 'companyMap.quality.questions', method: 'GET', path: `${QUALITY}/questions`, params: Org,
    query: PageQuery.extend({ query: z.string().trim().min(1).max(L.searchChars).optional(), only: z.enum([...MAP_VERDICTS, 'not_measured', 'worse']).optional() }), response: Page(MapQuestion),
  }),
  'companyMap.quality.add': defineRoute({ ...people, id: 'companyMap.quality.add', method: 'POST', path: `${QUALITY}/questions`, params: Org, body: MapQuestionAdd, response: MapQuestion }),
  'companyMap.quality.change': defineRoute({ ...people, id: 'companyMap.quality.change', method: 'PATCH', path: `${QUALITY}/questions/:questionId`, params: ofQuestion, body: MapQuestionChange, response: MapQuestion }),
  'companyMap.quality.remove': defineRoute({ ...people, id: 'companyMap.quality.remove', method: 'DELETE', path: `${QUALITY}/questions/:questionId`, params: ofQuestion, response: z.strictObject({ removed: z.literal(true) }) }),
  'companyMap.quality.now': defineRoute({
    ...people, id: 'companyMap.quality.now', method: 'POST', path: `${QUALITY}/questions/:questionId/now`, params: ofQuestion, body: z.strictObject({}),
    response: MapAnswer.pick({ result: true, card: true, connection: true, no: true }), idempotency: { refuse: 'the answer holds numbers of a customer, and counting again changes nothing' },
  }),
  'companyMap.quality.measure': defineRoute({ ...people, id: 'companyMap.quality.measure', method: 'POST', path: `${QUALITY}/measures`, params: Org, body: z.strictObject({ id: Id, timeZone: TimeZone.optional() }), response: MapMeasure }),
  'companyMap.quality.stop': defineRoute({ ...people, id: 'companyMap.quality.stop', method: 'POST', path: `${QUALITY}/measures/:measureId/stop`, params: Org.extend({ measureId: Id }), body: z.strictObject({}), response: MapMeasure }),
  /** `version`, `model`: what was on the screen as waiting. */
  'companyMap.quality.letCount': defineRoute({ ...people, id: 'companyMap.quality.letCount', method: 'POST', path: `${QUALITY}/let-count`, params: Org, body: z.strictObject({ version: Timestamp.nullable(), model: z.string().max(300).nullable() }), response: MapQuality }),
} as const
