/**
 * PAS-1: the work that is already done: the history of a project's code, read into phases and finished items
 * (docs/specs/work-items.md#the-work-that-is-already-done; service: `apps/platform-api/src/specs/past-work`). It is a proposal
 * with its sources: nothing of it is a work item before a person says so. Below
 * `/orgs/:orgId/spec-projects/:projectId/past-work`:
 *
 * GET    /                 specs.pastWork.get      specs.document.read: how far the reading is, the phases, what was not told and why
 * POST   /start            specs.pastWork.start    specs.document.edit: reads the history, goes on with it, or reads what is new since
 * POST   /stop             specs.pastWork.stop     specs.document.edit
 * GET    /items            specs.pastWork.items    specs.document.read: the finished items with their sources, a page at a time
 * GET    /items/:itemId    specs.pastWork.item     specs.document.read: one item with all its sources
 * GET    /left-out         specs.pastWork.leftOut  specs.document.read: the work that is counted and not told
 * DELETE /                 specs.pastWork.delete   specs.document.edit (204)
 *
 * What comes from a repository that the person may not open is left out everywhere, and `hiddenRepositories` says how many there
 * are. 409 `conflict` has `details.reason`: `no_repository`, `reading_state`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, NAME_CURSOR_CHARS, Timestamp } from './common.ts'

export const PAST_WORK_LIMITS = {
  repositories: 200,
  /** Pieces of merged work of one project; the oldest ones beyond are not read, and the answer says so. */
  works: 200_000,
  phases: 10,
  /** What the reading may cost, in US dollars. */
  budgetMinUsd: 0.1,
  budgetMaxUsd: 1_000,
  budgetUsd: 3,
  titleChars: 200,
  phaseNameChars: 80,
  /** Agent jobs that fail one after another before the reading pauses. */
  failuresInARow: 3,
  /** Items, or pieces of work that are not told, of one page. */
  page: 100,
  /** Sources that a list shows of one item. */
  sources: 5,
} as const
const L = PAST_WORK_LIMITS

/**
 * `collecting`: the repositories are read, which costs nothing; `reading`: agents say what the work was; `phases`: the last step.
 */
export const PAST_WORK_STATES = ['collecting', 'reading', 'phases', 'paused', 'stopped', 'done'] as const
export type PastWorkState = (typeof PAST_WORK_STATES)[number]
export const PAST_WORK_PAUSES = [
  'budget',
  /** The organisation's agent jobs reached the limit of the day: it goes on by itself. */
  'daily_limit',
  'failures',
  /** `error` says why: no AI connection, a switch that is off, or the person who started it may not any more. */
  'agent_unavailable',
] as const
export type PastWorkPause = (typeof PAST_WORK_PAUSES)[number]
/** Why a piece of work is counted and not told. */
export const PAST_WORK_LEFT_OUT = [
  /** A robot, or a release, raised a version. */
  'versions',
  'formatting',
  'typo',
  /** Work inside of the project that nobody outside of it notices: tests, build settings, renaming. */
  'upkeep',
  /** It only joined branches: the work in it is told by itself. */
  'joins',
  /** It was taken back later, and never made again. */
  'taken_back',
  /** "fix", "wip", with nothing next to it that it belongs to. */
  'says_nothing',
  /** It changed no file. */
  'empty',
  /** It changed only files that agents may not read. */
  'hidden',
] as const
export type PastWorkLeftOut = (typeof PAST_WORK_LEFT_OUT)[number]
export const PAST_WORK_REPOSITORY_STATES = ['waiting', 'reading', 'read', 'failed'] as const
export type PastWorkRepositoryState = (typeof PAST_WORK_REPOSITORY_STATES)[number]
/** What the best source of an item is. */
export const PAST_WORK_CERTAINTIES = ['pull_request', 'commits', 'ticket'] as const
export type PastWorkCertainty = (typeof PAST_WORK_CERTAINTIES)[number]
export const PAST_WORK_REFUSALS = ['no_repository', 'reading_state'] as const
export type PastWorkRefusal = (typeof PAST_WORK_REFUSALS)[number]
/** What the audit entry `specs.past_work.changed` says happened. */
export const PAST_WORK_CHANGES = ['started', 'continued', 'paused', 'stopped', 'done', 'deleted'] as const
export type PastWorkChange = (typeof PAST_WORK_CHANGES)[number]

const Count = z.number().int().min(0)
const Usd = z.number().min(0)
const Day = z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/)
const Person = z.strictObject({ id: Id, name: z.string().max(200).nullable() })
const Url = z.string().max(8_000).nullable()

export const PastWorkRepository = z.strictObject({
  /** The project's connection. */
  id: Id,
  fullName: z.string().max(400),
  state: z.enum(PAST_WORK_REPOSITORY_STATES),
  /** With `failed`: why its history cannot be read, a code. */
  error: z.string().max(80).nullable(),
  /** Pieces of merged work that were found, and the days of the first and the last one. */
  works: Count,
  from: Timestamp.nullable(),
  to: Timestamp.nullable(),
  /** The last commit that was read: the next reading begins behind it. */
  commitSha: z.string().max(64).nullable(),
  /** Its pull requests could not be read: the items lead to its commits. */
  withoutRequests: z.boolean(),
  readAt: Timestamp.nullable(),
})
export type PastWorkRepository = z.infer<typeof PastWorkRepository>

export const PastWorkPhase = z.strictObject({
  id: Id,
  name: z.string().max(L.phaseNameChars),
  from: Timestamp,
  to: Timestamp,
  items: Count,
})
export type PastWorkPhase = z.infer<typeof PastWorkPhase>

export const PastWork = z.strictObject({
  /** Null: the history was never read. */
  reading: z
    .strictObject({
      state: z.enum(PAST_WORK_STATES),
      pause: z.enum(PAST_WORK_PAUSES).nullable(),
      error: z.string().max(80).nullable(),
      /** How far back somebody wanted it; null: to the beginning. */
      since: Day.nullable(),
      budgetUsd: Usd,
      spentUsd: Usd,
      /** What is left to read will cost; null when nothing is left, or nothing is known of it yet. */
      estimate: z.strictObject({ lowUsd: Usd, highUsd: Usd }).nullable(),
      startedAt: Timestamp,
      startedBy: Person.nullable(),
      endedAt: Timestamp.nullable(),
      /** The oldest work was not read: there is more than one project takes. */
      truncated: z.boolean(),
    })
    .nullable(),
  repositories: z.array(PastWorkRepository).max(L.repositories),
  /** Repositories of the project that this person may not open: nothing of them is counted here. */
  hiddenRepositories: Count,
  /** Pieces of merged work and finished tickets: all, those that are in an item, those that are not told, and those that nobody read yet. */
  works: z.strictObject({ all: Count, told: Count, leftOut: Count, waiting: Count }),
  leftOut: z.array(z.strictObject({ reason: z.enum(PAST_WORK_LEFT_OUT), works: Count })).max(PAST_WORK_LEFT_OUT.length),
  items: z.strictObject({ all: Count, pull_request: Count, commits: Count, ticket: Count, withoutFeature: Count }),
  phases: z.array(PastWorkPhase).max(L.phases),
  enabled: z.boolean(),
  allowed: z.array(z.enum(['start', 'stop', 'delete'])),
})
export type PastWork = z.infer<typeof PastWork>

export const PastWorkSource = z.strictObject({
  id: Id,
  kind: z.enum(['pull_request', 'commit', 'ticket']),
  /** `#118`, `!12`, `a1f09c2`, `SHP-77`. */
  name: z.string().max(260),
  title: z.string().max(L.titleChars),
  at: Timestamp,
  url: Url,
  repositoryId: Id.nullable(),
  repository: z.string().max(400).nullable(),
})
export type PastWorkSource = z.infer<typeof PastWorkSource>

export const PastWorkItem = z.strictObject({
  id: Id,
  phaseId: Id.nullable(),
  title: z.string().max(L.titleChars),
  /** The feature that it made or changed: one of the project, or only a name where the project has none for it. */
  feature: z.strictObject({ id: Id.nullable(), name: z.string().max(400) }).nullable(),
  /** The days of its first and its last source. */
  from: Timestamp,
  to: Timestamp,
  certainty: z.enum(PAST_WORK_CERTAINTIES),
  /** The best ones first: pull requests, then commits, then tickets. */
  sources: z.array(PastWorkSource).max(200),
  sourcesTotal: Count,
})
export type PastWorkItem = z.infer<typeof PastWorkItem>
export const PastWorkItems = z.strictObject({ items: z.array(PastWorkItem).max(L.page), nextCursor: z.string().max(NAME_CURSOR_CHARS).nullable() })
export type PastWorkItems = z.infer<typeof PastWorkItems>

export const PastWorkLeftOutPage = z.strictObject({
  works: z.array(PastWorkSource.extend({ reason: z.enum(PAST_WORK_LEFT_OUT) })).max(L.page),
  nextCursor: z.string().max(NAME_CURSOR_CHARS).nullable(),
})
export type PastWorkLeftOutPage = z.infer<typeof PastWorkLeftOutPage>

export const StartPastWorkBody = z.strictObject({
  /** Nothing from before this day; null: the whole history. Left out: as it was, or the whole history. */
  since: Day.nullable().optional(),
  /** What the agents may cost in all, with what they cost before. */
  budgetUsd: z.number().min(L.budgetMinUsd).max(L.budgetMaxUsd).optional(),
})
export type StartPastWorkBody = z.input<typeof StartPastWorkBody>
export const ListPastWorkItemsQuery = z.strictObject({
  phase: Id.optional(),
  /** A feature's id, or `none`: items without one. */
  feature: z.union([Id, z.literal('none')]).optional(),
  certainty: z.enum(PAST_WORK_CERTAINTIES).optional(),
  cursor: z.string().min(1).max(NAME_CURSOR_CHARS).optional(),
})
export type ListPastWorkItemsQuery = z.input<typeof ListPastWorkItemsQuery>
export const ListPastWorkLeftOutQuery = z.strictObject({ reason: z.enum(PAST_WORK_LEFT_OUT).optional(), cursor: z.string().min(1).max(NAME_CURSOR_CHARS).optional() })
export type ListPastWorkLeftOutQuery = z.input<typeof ListPastWorkLeftOutQuery>

const PAST = '/api/v1/orgs/:orgId/spec-projects/:projectId/past-work'
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_PAST_WORK_ROUTES = {
  'specs.pastWork.get': defineRoute({ id: 'specs.pastWork.get', method: 'GET', path: PAST, params: ProjectParams, response: PastWork, ...session }),
  'specs.pastWork.start': defineRoute({ id: 'specs.pastWork.start', method: 'POST', path: `${PAST}/start`, params: ProjectParams, body: StartPastWorkBody, response: PastWork, ...session }),
  'specs.pastWork.stop': defineRoute({ id: 'specs.pastWork.stop', method: 'POST', path: `${PAST}/stop`, params: ProjectParams, response: PastWork, ...session }),
  'specs.pastWork.items': defineRoute({ id: 'specs.pastWork.items', method: 'GET', path: `${PAST}/items`, params: ProjectParams, query: ListPastWorkItemsQuery, response: PastWorkItems, ...session }),
  'specs.pastWork.item': defineRoute({ id: 'specs.pastWork.item', method: 'GET', path: `${PAST}/items/:itemId`, params: z.strictObject({ orgId: Id, projectId: Id, itemId: Id }), response: PastWorkItem, ...session }),
  'specs.pastWork.leftOut': defineRoute({ id: 'specs.pastWork.leftOut', method: 'GET', path: `${PAST}/left-out`, params: ProjectParams, query: ListPastWorkLeftOutQuery, response: PastWorkLeftOutPage, ...session }),
  'specs.pastWork.delete': defineRoute({ id: 'specs.pastWork.delete', method: 'DELETE', path: PAST, params: ProjectParams, response: z.undefined(), status: 204, ...session }),
} as const
