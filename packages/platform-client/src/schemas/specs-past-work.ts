/**
 * PAS-1, PAS-2: the work that is already done: the history of a project's code, read into phases and finished items
 * (docs/specs/work-items.md#the-work-that-is-already-done; service: `apps/platform-api/src/specs/past-work`). It is a proposal
 * with its sources: people correct it, and nothing of it is a work item before one of them takes it over. Below
 * `/orgs/:orgId/spec-projects/:projectId/past-work`:
 *
 * GET    /                 specs.pastWork.get      specs.document.read: how far the reading is, the phases, what was not told and why
 * POST   /start            specs.pastWork.start    specs.document.edit: reads the history, goes on with it, or reads what is new since
 * POST   /stop             specs.pastWork.stop     specs.document.edit
 * GET    /items            specs.pastWork.items    specs.document.read: the finished items with their sources, a page at a time
 * GET    /items/:itemId    specs.pastWork.item     specs.document.read: one item with all its sources
 * GET    /left-out         specs.pastWork.leftOut  specs.document.read: the work that is counted and not told
 * GET    /years            specs.pastWork.years    specs.document.read: how many features each year brought, by the history of the code (PAS-3)
 * DELETE /                 specs.pastWork.delete   specs.document.edit (204)
 * POST   /corrections      specs.pastWork.correct  specs.workItem.write: another name, phase or feature, two items as one, one as two, not at all
 * POST   /take-over        specs.pastWork.takeOver specs.workItem.write: all that is not one yet becomes phases and work items with the state Done
 * POST   /take-back        specs.pastWork.takeBack specs.workItem.write: takes the phases and work items away again that were made so
 * GET    /left-to-build    specs.pastWork.leftToBuild  specs.document.read: the requirements with criteria that have no code behind them
 * POST   /left-to-build    specs.pastWork.makeItems    specs.workItem.write: new work items for them
 *
 * What comes from a repository that the person may not open is left out everywhere, and `hiddenRepositories` says how many there
 * are. 409 `conflict` has `details.reason`: `no_repository`, `reading_state`, `changed` (somebody else changed one of them since it was read:
 * `details.names`), `taken_over` (it is a work item: that is where it is changed), `one_left` (dividing leaves
 * nothing), `name_taken` (a phase has this name).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, NAME_CURSOR_CHARS, noBidiControls, Timestamp } from './common.ts'
import { TimeZone } from './workspaces.ts'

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
  /** Phases that people may make of it. */
  phasesMost: 40,
  /** Items that one correction changes. */
  itemsAtOnce: 200,
  featureChars: 200,
  /** Requirements that one answer names, and that work items are made for at once. */
  leftToBuild: 100,
  /** People that a page names who may take it over. */
  approvers: 5,
  /** The newest years that the features are counted by: a commit can have any date. */
  years: 60,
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
export const PAST_WORK_REFUSALS = ['no_repository', 'reading_state', 'changed', 'taken_over', 'one_left', 'name_taken'] as const
export type PastWorkRefusal = (typeof PAST_WORK_REFUSALS)[number]
/** What the audit entry `specs.past_work.changed` says happened. */
export const PAST_WORK_CHANGES = ['started', 'continued', 'paused', 'stopped', 'done', 'deleted', 'corrected', 'taken_over', 'taken_back'] as const
export type PastWorkChange = (typeof PAST_WORK_CHANGES)[number]

const Count = z.number().int().min(0)
const Usd = z.number().min(0)
const Day = z.iso.date()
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
  version: z.number().int().min(1),
  /** The project's phase that was made of it; null while it is only a proposal. */
  phaseId: Id.nullable(),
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
  /** Before the first reading: those that it would read, each `waiting`. Without one there is nothing to start. */
  repositories: z.array(PastWorkRepository).max(L.repositories),
  /** Repositories of the project that this person may not open: nothing of them is counted here. */
  hiddenRepositories: Count,
  /**
   * Pieces of merged work and finished tickets: all, those that are in an item, those that are not told, those that nobody read yet, and
   * those in an item that somebody took out.
   */
  works: z.strictObject({ all: Count, told: Count, leftOut: Count, waiting: Count, takenOut: Count }),
  leftOut: z.array(z.strictObject({ reason: z.enum(PAST_WORK_LEFT_OUT), works: Count })).max(PAST_WORK_LEFT_OUT.length),
  /** `takenOver`: those that are work items now; `takenOut`: those that somebody wants nowhere, which no other number counts. */
  items: z.strictObject({ all: Count, pull_request: Count, commits: Count, ticket: Count, withoutFeature: Count, withoutPhase: Count, takenOver: Count, takenOut: Count }),
  phases: z.array(PastWorkPhase).max(L.phasesMost),
  /** Work items that were taken over, and that somebody changed or wrote on since: taking back asks about them. */
  changedSince: Count,
  /** Who may take it over, for one who may not: some of them, by name. */
  approvers: z.array(z.string().max(200)).max(L.approvers),
  enabled: z.boolean(),
  allowed: z.array(z.enum(['start', 'stop', 'delete', 'correct', 'takeOver', 'takeBack', 'takeBackChanged'])),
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
  /** Of one that was taken over: the title of its work item. */
  title: z.string().max(1_200),
  /** The feature that it made or changed: one of the project, or only a name where the project has none for it. */
  feature: z.strictObject({ id: Id.nullable(), name: z.string().max(400), slug: z.string().max(64).nullable(), retired: z.literal(true).optional() }).nullable(),
  /** The requirement of that feature that has the same code behind it, and for how many of its criteria code is named. */
  requirement: z.strictObject({ id: z.string().max(80), text: z.string().max(400), criteria: Count, withCode: Count }).nullable(),
  /** The days of its first and its last source. */
  from: Timestamp,
  to: Timestamp,
  certainty: z.enum(PAST_WORK_CERTAINTIES),
  /** The best ones first: pull requests, then commits, then tickets. */
  sources: z.array(PastWorkSource).max(200),
  sourcesTotal: Count,
  version: z.number().int().min(1),
  /** The work item that was made of it. */
  workItem: z.strictObject({ id: Id, key: z.string().max(40) }).nullable(),
  /** Somebody took it out, or deleted the work item that was made of it. */
  takenOut: z.boolean(),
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
export const PAST_WORK_ITEM_STATES = ['proposed', 'taken_over', 'taken_out'] as const
export const ListPastWorkItemsQuery = z.strictObject({
  /** A phase's id, or `none`: items without one. */
  phase: z.union([Id, z.literal('none')]).optional(),
  /** A feature's id, or `none`: items without one. */
  feature: z.union([Id, z.literal('none')]).optional(),
  certainty: z.enum(PAST_WORK_CERTAINTIES).optional(),
  /** Left out: all but those that somebody took out. */
  state: z.enum(PAST_WORK_ITEM_STATES).optional(),
  cursor: z.string().min(1).max(NAME_CURSOR_CHARS).optional(),
})
export type ListPastWorkItemsQuery = z.input<typeof ListPastWorkItemsQuery>
export const ListPastWorkLeftOutQuery = z.strictObject({ reason: z.enum(PAST_WORK_LEFT_OUT).optional(), cursor: z.string().min(1).max(NAME_CURSOR_CHARS).optional() })
export type ListPastWorkLeftOutQuery = z.input<typeof ListPastWorkLeftOutQuery>

// ---- corrections (PAS-2) ----

const Line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\p{Cc}\u2028\u2029]*$/u, { message: 'must be one line' })
    .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
/** What the person saw: one that somebody else changed since is not changed again (409 `changed`). */
const Seen = z.strictObject({ id: Id, version: z.number().int().min(1) })
const Several = z
  .array(Seen)
  .min(1)
  .max(L.itemsAtOnce)
  .refine((of) => new Set(of.map((s) => s.id)).size === of.length, { message: 'must not name one twice' })
const Title = Line(L.titleChars)
const PhaseName = Line(L.phaseNameChars)

export const CorrectPastWorkBody = z.discriminatedUnion('change', [
  z.strictObject({ change: z.literal('rename'), item: Seen, title: Title }),
  /** Several items become one: the first one named, with the sources of all. */
  z.strictObject({ change: z.literal('join'), items: Several.refine((of) => of.length > 1, { message: 'must name two or more' }), title: Title.optional() }),
  /** These sources of an item become an item of their own, beside it. */
  z.strictObject({ change: z.literal('divide'), item: Seen, sources: z.array(Id).min(1).max(200), title: Title }),
  /** To another phase, or a feature: one of the project, only a name, or none (null). */
  z.strictObject({ change: z.literal('move'), items: Several, phase: Id }),
  z.strictObject({ change: z.literal('feature'), items: Several, feature: z.union([z.strictObject({ id: Id }), z.strictObject({ name: Line(L.featureChars) })]).nullable() }),
  z.strictObject({ change: z.literal('take_out'), items: Several }),
  z.strictObject({ change: z.literal('put_back'), items: Several }),
  z.strictObject({ change: z.literal('rename_phase'), phase: Seen, name: PhaseName }),
  /** The second phase named becomes a part of the first. */
  z.strictObject({ change: z.literal('join_phases'), phase: Seen, with: Seen }),
  /** A new phase of these items. */
  z.strictObject({ change: z.literal('new_phase'), items: Several, name: PhaseName }),
])
export type CorrectPastWorkBody = z.infer<typeof CorrectPastWorkBody>
export type PastWorkCorrection = CorrectPastWorkBody['change']

// ---- the features by year (PAS-3) ----

export const PastWorkYearsQuery = z.strictObject({
  /** Whose years; UTC without it. */
  tz: TimeZone.optional(),
})
export type PastWorkYearsQuery = z.input<typeof PastWorkYearsQuery>
/** A feature belongs to the year of the first item that made it, and is counted once. A year that brought none is left out. */
export const PastWorkYears = z.strictObject({
  years: z.array(z.strictObject({ year: z.number().int().min(1).max(9_999), features: z.number().int().min(1) })).max(L.years),
})
export type PastWorkYears = z.infer<typeof PastWorkYears>

// ---- taking over ----

export const TakeOverPastWorkBody = z.strictObject({
  /** Whose days the items get; UTC without it. */
  tz: TimeZone.optional(),
})
export type TakeOverPastWorkBody = z.input<typeof TakeOverPastWorkBody>
export const TakeBackPastWorkBody = z.strictObject({
  /** Also those that somebody changed or wrote on since. */
  changedToo: z.boolean().optional(),
})
export type TakeBackPastWorkBody = z.input<typeof TakeBackPastWorkBody>
export const PastWorkTaken = z.strictObject({
  /** Work items and phases that were made, or taken away. */
  items: Count,
  phases: Count,
  /** Taking back: those that stay, because somebody changed them or wrote on them since. */
  kept: Count,
  pastWork: PastWork,
})
export type PastWorkTaken = z.infer<typeof PastWorkTaken>

// ---- what is left to build ----

export const PastWorkLeft = z.strictObject({
  /** Criteria that no code is named for, in features that have code: all of them, and the requirements they are in. */
  criteria: Count,
  requirements: Count,
  items: z
    .array(
      z.strictObject({
        /** The rule of the feature. */
        id: Id,
        name: z.string().max(80).nullable(),
        text: z.string().max(400),
        feature: z.strictObject({ id: Id, name: z.string().max(400) }),
        criteria: Count,
        without: Count,
      }),
    )
    .max(L.leftToBuild),
})
export type PastWorkLeft = z.infer<typeof PastWorkLeft>
export const MakePastWorkItemsBody = z.strictObject({ requirements: z.array(Id).min(1).max(L.leftToBuild) })
export type MakePastWorkItemsBody = z.input<typeof MakePastWorkItemsBody>
export const PastWorkItemsMade = z.strictObject({ items: z.array(z.strictObject({ id: Id, key: z.string().max(40), title: z.string().max(1_200) })).max(L.leftToBuild) })
export type PastWorkItemsMade = z.infer<typeof PastWorkItemsMade>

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
  'specs.pastWork.years': defineRoute({ id: 'specs.pastWork.years', method: 'GET', path: `${PAST}/years`, params: ProjectParams, query: PastWorkYearsQuery, response: PastWorkYears, ...session }),
  'specs.pastWork.correct': defineRoute({ id: 'specs.pastWork.correct', method: 'POST', path: `${PAST}/corrections`, params: ProjectParams, body: CorrectPastWorkBody, response: PastWork, ...session }),
  'specs.pastWork.takeOver': defineRoute({ id: 'specs.pastWork.takeOver', method: 'POST', path: `${PAST}/take-over`, params: ProjectParams, body: TakeOverPastWorkBody, response: PastWorkTaken, ...session }),
  'specs.pastWork.takeBack': defineRoute({ id: 'specs.pastWork.takeBack', method: 'POST', path: `${PAST}/take-back`, params: ProjectParams, body: TakeBackPastWorkBody, response: PastWorkTaken, ...session }),
  'specs.pastWork.leftToBuild': defineRoute({ id: 'specs.pastWork.leftToBuild', method: 'GET', path: `${PAST}/left-to-build`, params: ProjectParams, response: PastWorkLeft, ...session }),
  'specs.pastWork.makeItems': defineRoute({ id: 'specs.pastWork.makeItems', method: 'POST', path: `${PAST}/left-to-build`, params: ProjectParams, body: MakePastWorkItemsBody, response: PastWorkItemsMade, ...session }),
  'specs.pastWork.delete': defineRoute({ id: 'specs.pastWork.delete', method: 'DELETE', path: PAST, params: ProjectParams, response: z.undefined(), status: 204, ...session }),
} as const
