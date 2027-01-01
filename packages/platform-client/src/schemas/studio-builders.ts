/**
 * Who builds in Studio, for any days (SEE-4, docs/agents/who-builds.md): what each person changed, which agents, workflows, documents and entries of the
 * business map they made and changed, what was released, and how many tries it took.
 *
 * Under /api/v1/orgs/:orgId/studio/builders:
 *
 * GET    /         studio.builders.get         studio.project.view
 * GET    /file     studio.builders.file        the same, as a table for a spreadsheet or for a program
 * PUT    /people   studio.builders.setPeople   studio.runtime.manage
 *
 * It counts the projects that the reader may see. An Owner or an Admin has it by person, unless the organisation has switched that off; everybody else has their
 * own line there. No text of a project and no word of a try is in it.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { ForSpreadsheet, Id } from './common.ts'
import { StudioPerson } from './studio-projects.ts'
import { studioPeople, studioRead } from './studio-rights.ts'
import { STUDIO_USE_BESIDE, STUDIO_USE_TIMES } from './studio-use.ts'

export const STUDIO_BUILDERS_LIMITS = { lines: 1_000, inner: 5_000, fileLines: 100_000 } as const
const L = STUDIO_BUILDERS_LIMITS

export const STUDIO_BUILDERS_BY = ['person', 'project', 'unit', 'day', 'week', 'month'] as const
export type StudioBuildersBy = (typeof STUDIO_BUILDERS_BY)[number]
/** What people make, by where it stands in a package. */
export const STUDIO_BUILT_THINGS = ['agents', 'workflows', 'documents', 'map'] as const
export type StudioBuiltThing = (typeof STUDIO_BUILT_THINGS)[number]
export const STUDIO_BUILDERS_COLUMNS = ['people', 'projects', 'changes', 'agents', 'workflows', 'documents', 'map', 'releases', 'checked', 'tries', 'try_cost', 'tests', 'last'] as const
export type StudioBuildersColumn = (typeof STUDIO_BUILDERS_COLUMNS)[number]
export const STUDIO_USUAL_BUILDERS_COLUMNS: readonly StudioBuildersColumn[] = ['projects', 'changes', 'agents', 'workflows', 'documents', 'releases', 'tries', 'last']

const Count = z.number().int().min(0)
const Decimal = z.string().max(60).regex(/^\d+(?:\.\d+)?$/)
/** `made`: they were not there before. `changed`: they were, and none is in both. */
const Built = z.strictObject({ made: Count, changed: Count })

export const StudioBuildersSums = z.strictObject({
  /** Who changed, released, checked or tried something. */
  people: Count,
  projects: Count,
  /** How often somebody saved. */
  changes: Count,
  agents: Built,
  workflows: Built,
  documents: Built,
  /** Entries of the business map. */
  map: Built,
  /** Releases for real work that somebody asked for and that were published. */
  releases: Count,
  /** Releases that somebody agreed to or refused as the second person. */
  checked: Count,
  tries: Count,
  tryCostUsd: Decimal,
  /** How often somebody let the tests of a project run in a Runtime. */
  tests: Count,
  /** The last of these days on which any of it happened. Null: nothing did. */
  lastOn: z.iso.date().nullable(),
  /** The same line in the days beside it. Null: nothing stands there. */
  before: z.strictObject({ changes: Count, releases: Count, tries: Count }).nullable(),
})
export type StudioBuildersSums = z.infer<typeof StudioBuildersSums>

export const StudioBuildersKey = z.discriminatedUnion('by', [
  /** Null: nobody of the organisation, such as a commit in Git, or somebody whose account is deleted. */
  z.strictObject({ by: z.literal('person'), person: StudioPerson.nullable(), isYou: z.boolean() }),
  z.strictObject({ by: z.literal('project'), id: Id, title: z.string() }),
  /** Null: the project belongs to no unit, or to one that is shut to the reader. */
  z.strictObject({ by: z.literal('unit'), unit: z.strictObject({ id: Id, name: z.string() }).nullable() }),
  /** The day, the Monday of the week, or the month as `2026-12`. */
  z.strictObject({ by: z.enum(['day', 'week', 'month']), at: z.string() }),
])
export type StudioBuildersKey = z.infer<typeof StudioBuildersKey>
const Line = z.strictObject({ key: StudioBuildersKey, sums: StudioBuildersSums })
export type StudioBuildersLine = z.infer<typeof Line>
const Days = z.strictObject({ from: z.iso.date(), to: z.iso.date() })

export const StudioBuildersReport = z.strictObject({
  days: Days,
  beside: Days.nullable(),
  by: z.enum(STUDIO_BUILDERS_BY),
  then: z.enum(STUDIO_BUILDERS_BY).nullable(),
  total: StudioBuildersSums,
  /** Who changed the most first, and times in their order. */
  lines: z.array(z.strictObject({ ...Line.shape, lines: z.array(Line), moreLines: Count })).max(L.lines),
  moreLines: Count,
  /**
   * Whose lines the reader has by person. `all`: everybody's. `role`: their own, because they are no Owner and no Admin. `off`: their own, because the
   * organisation shows nobody what single people do.
   */
  people: z.enum(['all', 'role', 'off']),
  /** The first day of which a try is known: those of before were deleted uncounted. Null: there is none. */
  triesFrom: z.iso.date().nullable(),
})
export type StudioBuildersReport = z.infer<typeof StudioBuildersReport>

const ofOrg = z.strictObject({ orgId: Id })
export const StudioBuildersQuery = z.strictObject({
  /** A time with a name, or two days. Neither: the last 30 days. The names go by the time zone of the organisation. */
  time: z.enum(STUDIO_USE_TIMES).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  beside: z.enum(STUDIO_USE_BESIDE).default('before'),
  by: z.enum(STUDIO_BUILDERS_BY).default('person'),
  then: z.enum(STUDIO_BUILDERS_BY).optional(),
})
export type StudioBuildersQuery = z.infer<typeof StudioBuildersQuery>
export const StudioBuildersFileQuery = StudioBuildersQuery.extend({
  as: z.enum(['csv', 'xlsx']).default('csv'),
  /** Left out: for a program, with every number that there is, in names and units that do not change. */
  separator: ForSpreadsheet,
  /** For a person: the columns that they have chosen, with commas between them. */
  columns: z.string().max(400).optional(),
})
/** Whether Owners and Admins see what single people do in Studio. */
export const StudioShowsPeople = z.strictObject({ shown: z.boolean() })
export type StudioShowsPeople = z.infer<typeof StudioShowsPeople>
const PATH = '/api/v1/orgs/:orgId/studio/builders'

export const STUDIO_BUILDERS_ROUTES = {
  'studio.builders.get': defineRoute({ ...studioRead, id: 'studio.builders.get', method: 'GET', path: PATH, params: ofOrg, query: StudioBuildersQuery, response: StudioBuildersReport }),
  'studio.builders.file': defineRoute({ ...studioRead, id: 'studio.builders.file', method: 'GET', path: `${PATH}/file`, params: ofOrg, query: StudioBuildersFileQuery, response: { kind: 'stream', contentTypes: ['text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'] } }),
  'studio.builders.setPeople': defineRoute({ ...studioPeople('settings'), id: 'studio.builders.setPeople', method: 'PUT', repeatable: true, path: `${PATH}/people`, params: ofOrg, body: StudioShowsPeople, response: StudioShowsPeople }),
} as const
