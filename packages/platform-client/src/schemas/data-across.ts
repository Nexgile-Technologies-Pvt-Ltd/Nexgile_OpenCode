/**
 * One question over several sources (ACR-3 #2458, docs/cloud/questions-over-several-sources.md). It is written with the names of the company map. The platform makes the plan, asks each source
 * the way that every question to a database goes, and puts the rows together in a closed process. What stays is this record, and never a row.
 *
 * GET  /api/v1/orgs/:orgId/workspaces/:workspaceId/data-questions-across               data.across.ofWorkspace   data.ask, and read in the workspace
 * GET  /api/v1/orgs/:orgId/data-questions-across/:questionId                           data.across.get           data.ask
 * GET  /api/v1/orgs/:orgId/data-questions-across/:questionId/parts/:part/questions     data.across.sent          data.ask
 *
 * A person sees their own, and whoever looks after the connections (`data.manage`) sees all. Who is in the workspace of a chat sees what others asked there, as long as every source of it is
 * open for them. Of a source that is not open for a person any more there is no name, no number and no statement.
 * While `cloud.data_agent` or `cloud.company_map` is off every route answers 403 `feature_disabled`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Page, PageQuery, Timestamp } from './common.ts'
import { COMPANY_MAP_KINDS, CompanyMapVersionMark } from './company-map.ts'
import { DATA_LIMITS, DATA_QUESTION_STATES, DATA_REASONS, DataQuestion } from './data-connections.ts'

export const DATA_ACROSS_LIMITS = {
  /** Of a question in the names of the map. */
  questionChars: 6_000,
  /** Sources of one question: its tables are at most so many. */
  parts: 20,
  /** Of a question about numbers that are made of several sources: each of their sums goes through its own table. */
  partsOfNumbers: 60,
  /** With those that are asked only to see which rows have no partner (ACR-6). */
  partsWithExtra: 180,
  /** Questions to one source for one part: a source gives only so many rows at once, and takes only so many keys. */
  questionsOfPart: 60,
  /** Entries of the map that one question rests on. */
  uses: 200,
  /** In one list. */
  page: 50,
} as const

/**
 * Why there is no answer. It is all or nothing: a part without an answer is enough.
 *
 * `not_understood`: it names something that the map does not have, or cannot be read. `not_possible`: no plan, and why. `too_much`: it needs more rows, keys, time or memory than one question
 * may have. `part`: a source gave no answer, and the reason is its own (`DataReason`). `rights`: the person lost a right while it ran. `map_changed`: something that it rests on counts no more.
 * `no_partner`: so many rows of one source have no partner in another that the number would say too little (ACR-6). `no_room`: this machine has no room at the moment. `stopped`: somebody stopped it. `lost`: the program ended in the middle. `failed`: a mistake here.
 */
export const DATA_ACROSS_REASONS = ['not_understood', 'not_possible', 'too_much', 'part', 'rights', 'map_changed', 'no_partner', 'no_room', 'stopped', 'lost', 'failed'] as const
export type DataAcrossReason = (typeof DATA_ACROSS_REASONS)[number]
/** `waiting`: it has not been asked yet, because it waits for the keys of another one. */
export const DATA_PART_STATES = ['waiting', ...DATA_QUESTION_STATES] as const
export type DataPartState = (typeof DATA_PART_STATES)[number]

const Count = z.number().int().min(0)
export const DataAcrossPart = z.strictObject({
  /** `p0`, `p1`, … */
  id: z.string().regex(/^p\d{1,3}$/),
  /** Null: this source is not open for whoever looks at it. Then `title` is null too, and there are no numbers. */
  connection: z.strictObject({ id: Id.nullable(), name: z.string().max(DATA_LIMITS.nameChars) }).nullable(),
  /** What it is asked about, in the words of the map: `Order line and Order`. */
  title: z.string().max(500).nullable(),
  /** The part whose rows say what this one is asked for. */
  waitsFor: z.string().max(10).nullable(),
  /** By which field its rows belong to those of that part, as people call it: `Customer number`. */
  by: z.string().max(300).nullable(),
  /** Its source has added up already, or gives only the first lines. */
  isAddedUp: z.boolean(),
  isFirstLines: z.boolean(),
  /** It was only asked since when it has rows, because a number holds it against another source (ACR-7 #2462). */
  isFirstDay: z.literal(true).optional(),
  state: z.enum(DATA_PART_STATES),
  reason: z.enum(DATA_REASONS).nullable(),
  message: z.string().max(2_000).nullable(),
  /** That came from the source, and for how many keys of the part before. Null: for all. */
  rows: Count.nullable(),
  keys: Count.nullable(),
  /** How often its source was asked: each of them stands in the record of questions. */
  questions: Count,
  /** What it read, or what it was said to read. In steps for whoever gets only some of its rows. */
  bytes: Count.nullable(),
  usd: z.number().min(0).nullable(),
  calls: Count.nullable(),
  ms: Count.nullable(),
  /** ACR-9: what its person could read there in a day, when it was asked. Null: nobody knows it, or it is for that person alone. */
  dayBytes: Count.nullable(),
  /** So many questions of this answer the source got at the same time, and so many it takes of one person. Null: it was not asked, or nobody counts them. */
  places: z.strictObject({ taken: Count, of: Count }).nullable(),
  /** One of its questions waits for its turn at the source, and so many others come before it. Null: none waits. */
  before: Count.nullable(),
  /** When its last rows came. Not there for one of before, and for one that was not asked. */
  at: Timestamp.optional(),
  /** Its source is a copy, and so many seconds behind. `unknown`: a little. */
  behind: z.union([Count, z.literal('unknown')]).optional(),
  /** Asked for keys and counts alone, to see which rows of the others have no partner here (ACR-6 #2461). The answer does not hang on it. */
  isExtra: z.literal(true).optional(),
})
export type DataAcrossPart = z.infer<typeof DataAcrossPart>

/** What a number of the map said when it was asked (ACR-7 #2462). */
export const DataAcrossNumber = z.strictObject({
  /** As people wrote them: `sum(net_amount)`, and `state != "cancelled"`. */
  formula: z.string().max(10_000),
  where: z.string().max(10_000).nullable(),
  /** What lies in different sources, as people call it: `Customer` and `Order`. None: all of it lies in one. */
  apart: z.array(z.string().max(300)).max(20),
  /** Its sums go through tables of several sources. Each of them was worked out by itself, and `apart` names these tables. */
  isSeveral: z.boolean(),
})
export type DataAcrossNumber = z.infer<typeof DataAcrossNumber>
/** An entry of the company map that the question rests on, as it was called then. */
export const DataAcrossUse = z.strictObject({
  kind: z.enum(COMPANY_MAP_KINDS), id: z.string().max(64), title: z.string().max(300),
  /** When the words that counted were approved. Not there for a question of before (USE-1). */
  approvedAt: Timestamp.optional(),
  /** In how many of the sources that whoever looks may ask it lies. */
  sources: Count,
  /** A table of a thing that is in this list. */
  isPart: z.literal(true).optional(),
  /** Of a number: what it said then. Not there for a question of before. */
  number: DataAcrossNumber.optional(),
})
export type DataAcrossUse = z.infer<typeof DataAcrossUse>

export const DataAcross = z.strictObject({
  id: Id,
  /** What it asks, in a few words. */
  title: z.string().max(DATA_LIMITS.titleChars),
  /** As it was written, with the names of the map. */
  question: z.string().max(DATA_ACROSS_LIMITS.questionChars),
  state: z.enum(DATA_QUESTION_STATES),
  reason: z.enum(DATA_ACROSS_REASONS).nullable(),
  message: z.string().max(2_000).nullable(),
  person: z.strictObject({ id: Id.nullable(), name: z.string().max(200).nullable() }),
  workspace: z.strictObject({ id: Id, name: z.string().max(200) }).nullable(),
  sessionId: z.string().max(200).nullable(),
  /** With which version of the map it was worked out, and what of it. */
  map: z.strictObject({ version: CompanyMapVersionMark.nullable(), uses: z.array(DataAcrossUse).max(DATA_ACROSS_LIMITS.uses) }),
  parts: z.array(DataAcrossPart).max(DATA_ACROSS_LIMITS.partsWithExtra),
  /** The closed process. Null: one source answered alone, or nothing was put together. `bytes` went through it, `memoryBytes` is the most that it had at one moment. */
  together: z.strictObject({ ms: Count, bytes: Count, memoryBytes: Count }).nullable(),
  /** Lines of the answer. */
  rows: Count.nullable(),
  /** All of it, and how much of that the sources took. */
  ms: Count.nullable(),
  at: Timestamp,
})
export type DataAcross = z.infer<typeof DataAcross>

// ── routes ──────────────────────────────────────────────────────────────────

const Org = z.strictObject({ orgId: Id })
const OfQuestion = Org.extend({ questionId: Id })
const at = '/api/v1/orgs/:orgId/data-questions-across/:questionId' as const
const reads = { auth: 'session_or_token', scopes: ['data:read'], scope: 'org' } as const

export const DATA_ACROSS_ROUTES = {
  /** For the panel beside a chat, the newest first. `sessionId`: of this chat and of those that worked for it. */
  'data.across.ofWorkspace': defineRoute({
    id: 'data.across.ofWorkspace', method: 'GET', path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/data-questions-across', params: Org.extend({ workspaceId: Id }),
    query: PageQuery.extend({ sessionId: z.string().min(1).max(200).optional() }), response: Page(DataAcross), auth: 'session', scope: 'org',
  }),
  'data.across.get': defineRoute({ id: 'data.across.get', method: 'GET', path: at, params: OfQuestion, response: z.strictObject({ question: DataAcross }), ...reads }),
  /** What was sent to the source of a part, in the order of its questions. Where a statement held keys of the part before, their number stands in their place. */
  'data.across.sent': defineRoute({
    id: 'data.across.sent', method: 'GET', path: `${at}/parts/:part/questions`, params: OfQuestion.extend({ part: z.string().regex(/^p\d{1,3}$/) }), response: z.strictObject({ items: z.array(DataQuestion).max(DATA_ACROSS_LIMITS.questionsOfPart) }), ...reads,
  }),
} as const
export type DataAcrossRouteId = keyof typeof DATA_ACROSS_ROUTES
