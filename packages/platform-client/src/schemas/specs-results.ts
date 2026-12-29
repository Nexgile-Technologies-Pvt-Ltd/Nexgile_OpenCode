/**
 * SHL-5: what a project came to in a month, a quarter or a year, in six numbers for the people who pay for it, beside the period before
 * (docs/specs/measurements.md, "Results").
 *
 * - `agreed` and `merged` are middle values in days, `sentBack`, `tested` and `differences` shares from 0 to 1, `cost` US dollars.
 *   Each comes with how many things it was counted from, so that a page can say both.
 * - A number that rests on fewer than `RESULT_LIMITS.least` things is `few` and has no value: an empty quarter never reads as 0%.
 * - The rows behind a number (`specs.results.rows`) are read by the same rules as the number.
 * - People are not measured. No answer here has a field for a person.
 *
 * A period is a month, a quarter or a year of the calendar, in UTC, named by its first month (`from`: `2026-10`).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

export const RESULT_PERIODS = ['month', 'quarter', 'year'] as const
export type ResultPeriodKind = (typeof RESULT_PERIODS)[number]

/** In the order of the page. */
export const RESULT_NUMBERS = ['agreed', 'merged', 'sentBack', 'tested', 'differences', 'cost'] as const
export type ResultNumberName = (typeof RESULT_NUMBERS)[number]

export const RESULT_LIMITS = {
  /** Things that a number is counted from at least; `differences` is a count and says itself from one on. */
  least: 5,
  /** Points of the small line: periods of the same length, each a month after the one before it. */
  points: 12,
  /** How many years back a period may lie. */
  yearsBack: 10,
  /** Projects in one answer for an organisation; `moreProjects` says how many there are beyond them. */
  projects: 500,
  rows: 100,
  /** How often one person asks for numbers or for the rows behind one in a minute. */
  countsPerMinute: 120,
  /** Files that one person makes in a minute. */
  filesPerMinute: 20,
} as const

/** Why there is no value: too few things, no frozen release yet, no difference found, no agent worked, the cost is not known, or it could not be counted just now. */
export const RESULT_STATES = ['counted', 'few', 'no_release', 'none_found', 'no_agent', 'cost_unknown', 'failed'] as const
export type ResultState = (typeof RESULT_STATES)[number]

const Count = z.number().int().min(0)
/** Days, a share from 0 to 1, or US dollars. */
const Value = z.number().min(0)

const NumberNow = {
  state: z.enum(RESULT_STATES),
  /** Null unless `counted`. */
  value: Value.nullable(),
  /** The things it was counted from: requirements, finished items, items, criteria, differences, finished items. */
  from: Count,
  /** How many of them were sent back, had a passed test, or were found before a release had them; null for the other numbers. */
  part: Count.nullable(),
  /**
   * `merged`: finished items without agreed requirements or a merged pull request; `cost`: work of agents whose cost is not known; `differences`, for
   * one project only: what a comparison with old documents found and nobody has decided yet, today.
   */
  leftOut: Count,
  /** `cost`: all of it in US dollars. */
  totalUsd: Value.nullable(),
}

export const ResultCell = z.strictObject(NumberNow)
export type ResultCell = z.infer<typeof ResultCell>

export const ResultNumber = z.strictObject({
  ...NumberNow,
  /** The period before; null when there were too few things. */
  before: z.strictObject({ value: Value, from: Count, part: Count.nullable() }).nullable(),
  /** `RESULT_LIMITS.points` values, the period itself last; null where there were too few things. */
  trend: z.array(Value.nullable()).length(RESULT_LIMITS.points),
})
export type ResultNumber = z.infer<typeof ResultNumber>

const perNumber = <T extends z.ZodType>(of: T) => z.strictObject({ agreed: of, merged: of, sentBack: of, tested: of, differences: of, cost: of })

export const ResultPeriodOf = z.strictObject({
  kind: z.enum(RESULT_PERIODS),
  /** Its first and last day, and those of the period that it is compared with. */
  from: z.iso.date(),
  to: z.iso.date(),
  beforeFrom: z.iso.date(),
  beforeTo: z.iso.date(),
  /** It is not over yet. */
  running: z.boolean(),
})
export type ResultPeriodOf = z.infer<typeof ResultPeriodOf>

const Results = {
  period: ResultPeriodOf,
  madeAt: Timestamp,
  /** The day the project was made, or the first of the projects: there is nothing before it. */
  since: z.iso.date().nullable(),
  numbers: perNumber(ResultNumber),
}

export const ProjectResults = z.strictObject(Results)
export type ProjectResults = z.infer<typeof ProjectResults>

export const OrgResultsProject = z.strictObject({
  id: Id,
  key: z.string().max(20),
  name: z.string().max(200),
  numbers: perNumber(ResultCell),
})
export type OrgResultsProject = z.infer<typeof OrgResultsProject>

/** Of all projects that the person sees as a whole, together and one by one. */
export const OrgResults = z.strictObject({ ...Results, projects: z.array(OrgResultsProject).max(RESULT_LIMITS.projects), moreProjects: Count })
export type OrgResults = z.infer<typeof OrgResults>

/** A thing that a number was counted from. */
export const ResultRow = z.discriminatedUnion('kind', [
  /** `agreed`: from the first text to the first time it was agreed. */
  z.strictObject({ kind: z.literal('requirements'), specId: Id, slug: z.string().max(200), title: z.string().max(300), at: Timestamp, days: Value }),
  /** `merged`, `sentBack` and `cost`: `days` from agreed to merged, `times` it came back. */
  z.strictObject({ kind: z.literal('item'), itemId: Id, number: Count, title: z.string().max(300), at: Timestamp, days: Value.nullable(), times: Count.nullable() }),
  /** `tested`: a criterion of the last release of the period. */
  z.strictObject({ kind: z.literal('criterion'), specId: Id, slug: z.string().max(200), spec: z.string().max(300), criterion: z.string().max(200), text: z.string().max(500), passed: z.boolean() }),
  /** `differences`: `cameThrough` when a release had it before anybody found it. */
  z.strictObject({ kind: z.literal('difference'), differenceId: Id, number: Count, question: z.string().max(300), at: Timestamp, cameThrough: z.boolean() }),
])
export type ResultRow = z.infer<typeof ResultRow>

/** What the agents did, for the cost: chats, documents they wrote or checked, work on items, and tests they ran. */
export const RESULT_WORK = ['chats', 'documents', 'items', 'tests'] as const
export type ResultWork = (typeof RESULT_WORK)[number]

export const ResultRows = z.strictObject({
  /** All rows of the period, and those that `part` counts. */
  total: Count,
  part: Count.nullable(),
  items: z.array(ResultRow).max(RESULT_LIMITS.rows),
  nextCursor: z.string().nullable(),
  /** `tested`: the last release that was frozen in the period. */
  release: z.strictObject({ id: Id, name: z.string().max(200), frozenAt: Timestamp }).nullable(),
  /** `cost`: what the work came to; `unknown` pieces did not say what they cost. */
  work: z.array(z.strictObject({ work: z.enum(RESULT_WORK), times: Count, usd: Value, unknown: Count })).max(RESULT_WORK.length),
})
export type ResultRows = z.infer<typeof ResultRows>

export const RESULT_FILE_TYPE = 'application/pdf'
export const RESULT_PAPERS = ['a4', 'letter'] as const

const PeriodQuery = {
  period: z.enum(RESULT_PERIODS).default('quarter'),
  /** The first month of the period; the period of today when it is missing. */
  from: z
    .string()
    .regex(/^20\d{2}-(0[1-9]|1[0-2])$/, 'is not a month such as 2026-10')
    .optional(),
}
export const ResultsQuery = z.strictObject(PeriodQuery)
export type ResultsQuery = z.infer<typeof ResultsQuery>
const FileQuery = z.strictObject({ ...PeriodQuery, paper: z.enum(RESULT_PAPERS).default('a4') })
const RowsQuery = z.strictObject({ ...PeriodQuery, limit: z.coerce.number().int().min(1).max(RESULT_LIMITS.rows).default(50), cursor: z.string().max(400).optional() })

const OrgParams = z.strictObject({ orgId: Id })
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })

export const SPECS_RESULT_ROUTES = {
  /** The six numbers of a project. */
  'specs.results.get': defineRoute({
    id: 'specs.results.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/results',
    params: ProjectParams,
    query: ResultsQuery,
    response: ProjectResults,
    auth: 'session',
    scope: 'org',
  }),
  /** What one of them was counted from, the newest first. */
  'specs.results.rows': defineRoute({
    id: 'specs.results.rows',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/results/:number',
    params: z.strictObject({ orgId: Id, projectId: Id, number: z.enum(RESULT_NUMBERS) }),
    query: RowsQuery,
    response: ResultRows,
    auth: 'session',
    scope: 'org',
  }),
  /** The same on one page, for somebody who does not open the application. */
  'specs.results.file': defineRoute({
    id: 'specs.results.file',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/results-file',
    params: ProjectParams,
    query: FileQuery,
    response: { kind: 'stream', contentTypes: [RESULT_FILE_TYPE] },
    // files are made one after the other
    answerSeconds: 90,
    auth: 'session',
    scope: 'org',
  }),
  /** The six numbers over all projects that the person sees as a whole, and of each. */
  'specs.results.org': defineRoute({
    id: 'specs.results.org',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-results',
    params: OrgParams,
    query: ResultsQuery,
    response: OrgResults,
    auth: 'session',
    scope: 'org',
  }),
  'specs.results.orgFile': defineRoute({
    id: 'specs.results.orgFile',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-results/file',
    params: OrgParams,
    query: FileQuery,
    response: { kind: 'stream', contentTypes: [RESULT_FILE_TYPE] },
    answerSeconds: 90,
    auth: 'session',
    scope: 'org',
  }),
} as const
