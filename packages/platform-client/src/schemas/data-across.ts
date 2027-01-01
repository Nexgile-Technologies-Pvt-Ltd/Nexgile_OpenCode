/**
 * One question over several sources (ACR-3 #2458, docs/cloud/questions-over-several-sources.md). It is written with the names of the company map. The platform makes the plan, asks each source
 * the way that every question to a database goes, and puts the rows together in a closed process. What stays is this record, and never a row.
 *
 * GET  /api/v1/orgs/:orgId/workspaces/:workspaceId/data-questions-across               data.across.ofWorkspace   data.ask, and read in the workspace
 * GET  /api/v1/orgs/:orgId/data-questions-across/:questionId                           data.across.get           data.ask
 * GET  /api/v1/orgs/:orgId/data-questions-across/:questionId/parts/:part/questions     data.across.sent          data.ask
 *
 * A person sees their own, and whoever looks after the connections (`data.manage`) sees all. Of a source that is not open for a person any more there is no name, no number and no statement.
 * While `cloud.data_agent` or `cloud.company_map` is off every route answers 403 `feature_disabled`.
 */
import { z } from 'zod'
import { Id, Timestamp } from './common.ts'
import { COMPANY_MAP_KINDS, CompanyMapVersionMark } from './company-map.ts'
import { DATA_LIMITS, DATA_QUESTION_STATES, DATA_REASONS } from './data-connections.ts'

export const DATA_ACROSS_LIMITS = {
  /** Of a question in the names of the map. */
  questionChars: 6_000,
  /** Sources of one question: its tables are at most so many. */
  parts: 20,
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
 * `no_room`: this machine has no room at the moment. `stopped`: somebody stopped it. `lost`: the program ended in the middle. `failed`: a mistake here.
 */
export const DATA_ACROSS_REASONS = ['not_understood', 'not_possible', 'too_much', 'part', 'rights', 'map_changed', 'no_room', 'stopped', 'lost', 'failed'] as const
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
  /** Its source has added up already, or gives only the first lines. */
  isAddedUp: z.boolean(),
  isFirstLines: z.boolean(),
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
})
export type DataAcrossPart = z.infer<typeof DataAcrossPart>

/** An entry of the company map that the question rests on, as it was called then. */
export const DataAcrossUse = z.strictObject({ kind: z.enum(COMPANY_MAP_KINDS), id: z.string().max(64), title: z.string().max(300) })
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
  parts: z.array(DataAcrossPart).max(DATA_ACROSS_LIMITS.parts),
  /** The closed process. Null: one source answered alone, or nothing was put together. `bytes` went through it, `memoryBytes` is the most that it had at one moment. */
  together: z.strictObject({ ms: Count, bytes: Count, memoryBytes: Count }).nullable(),
  /** Lines of the answer. */
  rows: Count.nullable(),
  /** All of it, and how much of that the sources took. */
  ms: Count.nullable(),
  at: Timestamp,
})
export type DataAcross = z.infer<typeof DataAcross>
