/**
 * Reports of the use of agents for any days, over all connected Runtimes of an organisation (SEE-4, docs/agents/all-runtimes.md): as those of one area in its
 * Runtime, from what the areas let Studio know.
 *
 * Under /api/v1/orgs/:orgId/studio/all-runtimes/use:
 *
 * GET    /         studio.allRuntimes.use       studio.project.view; by person: studio.runtime.manage
 * GET    /file     studio.allRuntimes.useFile   the same, as a table for a spreadsheet or for a program
 *
 * A person sees the Runtimes and the packages that they may see, and every sum is of those alone. A number that no area tells is null, and never 0.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { ForSpreadsheet, Id, Timestamp } from './common.ts'
import { studioRead } from './studio-rights.ts'
import { STUDIO_RUNTIME_LIMITS } from './studio-runtimes.ts'

export const STUDIO_USE_LIMITS = {
  /** Lines of one answer, and of all lines within them. A file has all of them. */
  lines: 1_000,
  inner: 5_000,
  /** Lines of a file. */
  fileLines: 100_000,
  /** Areas and Runtimes that one answer names for what they do not tell. */
  places: 200,
  days: STUDIO_RUNTIME_LIMITS.numberDays,
} as const
const L = STUDIO_USE_LIMITS

/** The times with a name: `USE_TIMES` of `@nexgile/agent-spec/use-times`, and what stands beside one: `USE_BESIDE`. */
export const STUDIO_USE_TIMES = ['today', 'yesterday', 'this_week', 'last_week', '7_days', '30_days', '90_days', 'this_month', 'last_month', 'this_quarter', 'last_quarter', '6_months', '12_months'] as const
export type StudioUseTime = (typeof STUDIO_USE_TIMES)[number]
export const STUDIO_USE_BESIDE = ['before', 'year_ago', 'nothing'] as const
export type StudioUseBeside = (typeof STUDIO_USE_BESIDE)[number]

export const STUDIO_USE_BY = ['runtime', 'area', 'unit', 'package', 'agent', 'workflow', 'release', 'model', 'person', 'cost_centre', 'day', 'week', 'month'] as const
export type StudioUseBy = (typeof STUDIO_USE_BY)[number]
/** A run with two agents stands in the lines of both, so a report can be by one of these and not by two. */
export const STUDIO_USE_APART: readonly StudioUseBy[] = ['agent', 'workflow', 'release', 'model']

export const STUDIO_USE_COLUMNS = [
  'runs', 'all_runs', 'talks', 'people', 'tokens', 'tokens_in', 'tokens_cached', 'tokens_out', 'tokens_thinking', 'cost', 'cost_per_run', 'cost_share', 'middle_time', 'average_time', 'p95_time', 'first_word', 'failed', 'waited', 'score', 'time_saved',
] as const
export type StudioUseColumn = (typeof STUDIO_USE_COLUMNS)[number]
/** What somebody sees who has chosen nothing. */
export const STUDIO_USUAL_USE_COLUMNS: readonly StudioUseColumn[] = ['runs', 'talks', 'people', 'tokens', 'cost', 'middle_time', 'failed', 'waited', 'time_saved']

const Count = z.number().int().min(0)
const Decimal = z.string().max(60).regex(/^\d+(?:\.\d+)?$/)
/** Times in milliseconds, at most a hundredth more than they were. */
const Times = z.strictObject({ runs: Count, middle: Count, mean: Count, p95: Count })

export const StudioUseSums = z.strictObject({
  /** Runs that asked a model, and all that began. */
  runs: Count.nullable(),
  allRuns: Count.nullable(),
  talks: Count.nullable(),
  people: Count.nullable(),
  failed: Count.nullable(),
  waited: Count.nullable(),
  worked: Times.nullable(),
  firstWord: Times.nullable(),
  savedMinutes: Decimal.nullable(),
  costUsd: Decimal.nullable(),
  calls: Count.nullable(),
  callsWithoutPrice: Count.nullable(),
  tokensIn: Count.nullable(),
  tokensCached: Count.nullable(),
  tokensOut: Count.nullable(),
  tokensThinking: Count.nullable(),
  score: z.strictObject({ judged: Count, mean: z.number() }).nullable(),
  /** The same line in the days beside it. Null: nothing stands there. */
  before: z.strictObject({ runs: Count.nullable(), costUsd: Decimal.nullable() }).nullable(),
})
export type StudioUseSums = z.infer<typeof StudioUseSums>

const OfPackage = { package: z.string() }
/** What a line is about. A name that is null: the areas behind it do not tell it. */
export const StudioUseKey = z.discriminatedUnion('by', [
  z.strictObject({ by: z.literal('runtime'), id: Id, name: z.string() }),
  z.strictObject({ by: z.literal('area'), runtime: z.strictObject({ id: Id, name: z.string() }), area: z.string() }),
  /** Null: the Runtime belongs to no unit, or to one that is shut to the reader. */
  z.strictObject({ by: z.literal('unit'), unit: z.strictObject({ id: Id, name: z.string() }).nullable() }),
  z.strictObject({ by: z.literal('package'), ...OfPackage }),
  /** Empty: a step without an agent. */
  z.strictObject({ by: z.literal('agent'), ...OfPackage, agent: z.string().nullable() }),
  z.strictObject({ by: z.literal('workflow'), ...OfPackage, workflow: z.string().nullable() }),
  z.strictObject({ by: z.literal('release'), ...OfPackage, version: z.string().nullable() }),
  /** Empty: no model was asked. */
  z.strictObject({ by: z.literal('model'), model: z.string().nullable() }),
  /** `not_told`: the area names no people. */
  z.strictObject({ by: z.literal('person'), kind: z.enum(['person', 'key', 'gone', 'people', 'nobody', 'not_told']), name: z.string().nullable(), email: z.string().nullable() }),
  /** Empty: none. */
  z.strictObject({ by: z.literal('cost_centre'), costCentre: z.string().nullable() }),
  /** The day, the Monday of the week, or the month as `2026-12`. */
  z.strictObject({ by: z.enum(['day', 'week', 'month']), at: z.string() }),
])
export type StudioUseKey = z.infer<typeof StudioUseKey>
const Line = z.strictObject({ key: StudioUseKey, sums: StudioUseSums })
export type StudioUseLine = z.infer<typeof Line>

const Days = z.strictObject({ from: z.iso.date(), to: z.iso.date() })
const InRuntime = { runtime: z.strictObject({ id: Id, name: z.string() }) }

export const StudioUseReport = z.strictObject({
  days: Days,
  beside: Days.nullable(),
  by: z.enum(STUDIO_USE_BY),
  then: z.enum(STUDIO_USE_BY).nullable(),
  total: StudioUseSums,
  /** The dearest first, and times in their order. */
  lines: z.array(z.strictObject({ ...Line.shape, lines: z.array(Line), moreLines: Count })).max(L.lines),
  moreLines: Count,
  /** A Runtime is or was connected. */
  hasRuntimes: z.boolean(),
  /** The Runtimes that were not heard for a part of these days: what they did from `from` on is not in the report. `isTakenBack`: and will not come. */
  holes: z.array(z.strictObject({ ...InRuntime, heardAt: Timestamp, isTakenBack: z.boolean(), from: z.iso.date() })).max(L.places),
  /** Areas for real work that let Studio know less than all of it. `tells`: `old`: their program is older than this. */
  tellsLess: z.array(z.strictObject({ ...InRuntime, area: z.string(), tells: z.enum(['old', 'no', 'numbers', 'people']), keepsBack: z.array(z.enum(['runs', 'failed', 'cost', 'waiting', 'quality', 'agents'])) })).max(L.places),
  moreTellsLess: Count,
  /** The reader may have the report by person. */
  seesPeople: z.boolean(),
})
export type StudioUseReport = z.infer<typeof StudioUseReport>

const ofOrg = z.strictObject({ orgId: Id })
export const StudioUseQuery = z.strictObject({
  /** A time with a name, or two days. Neither: the last 30 days. The names go by the time zone of the organisation. */
  time: z.enum(STUDIO_USE_TIMES).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  beside: z.enum(STUDIO_USE_BESIDE).default('before'),
  by: z.enum(STUDIO_USE_BY).default('runtime'),
  then: z.enum(STUDIO_USE_BY).optional(),
})
export type StudioUseQuery = z.infer<typeof StudioUseQuery>
export const StudioUseFileQuery = StudioUseQuery.extend({
  as: z.enum(['csv', 'xlsx']).default('csv'),
  /** Left out: for a program, with every number that there is, in names and units that do not change. */
  separator: ForSpreadsheet,
  /** For a person: the columns that they have chosen, with commas between them. */
  columns: z.string().max(400).optional(),
})
const PATH = '/api/v1/orgs/:orgId/studio/all-runtimes/use'

export const STUDIO_USE_ROUTES = {
  'studio.allRuntimes.use': defineRoute({ ...studioRead, id: 'studio.allRuntimes.use', method: 'GET', path: PATH, params: ofOrg, query: StudioUseQuery, response: StudioUseReport }),
  'studio.allRuntimes.useFile': defineRoute({ ...studioRead, id: 'studio.allRuntimes.useFile', method: 'GET', path: `${PATH}/file`, params: ofOrg, query: StudioUseFileQuery, response: { kind: 'stream', contentTypes: ['text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'] } }),
} as const
