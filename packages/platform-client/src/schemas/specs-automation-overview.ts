/**
 * LRN-1: what a project's automations did this month, and the six lines "From idea to live code"
 * (docs/specs/automations.md).
 *
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/automations/overview     specs.automations.overview     automations.read
 * GET  /api/v1/orgs/:orgId/spec-projects/:projectId/automation-runs          specs.automations.projectRuns  automations.read
 * POST /api/v1/orgs/:orgId/spec-projects/:projectId/automation-lines/:lineId specs.automations.switchLine   automations.manage
 *
 * A month is a calendar month in UTC, `YYYY-MM`. A run belongs to the month in which it was made. A run that was skipped did
 * nothing, so no figure counts it. `projectRuns` lists the runs behind a figure (`of`), newest first, with how many there are and
 * what they cost together: the same numbers as the figure's. It takes this month and the twelve before it (400 for any other); runs
 * are kept for 90 days, so an older month is empty.
 *
 * `switchLine` switches one of the six lines on or off, and says what it changed. On: an automation of the project that does the
 * same (added from the Recommended automation, or made by hand) is switched on; only without one is it made. Off: every automation of
 * the line that is on; their runs stay. Asked for what is so already, it changes nothing. While something that the line needs is
 * missing, on answers 409 `conflict` with `details.reason` `needs_<what>` (`AUTOMATION_LINE_NEEDS`), and `org_paused` while the organisation
 * paused its automations; a line whose switch at the platform is off answers 403 `feature_disabled`, and **Build it** by an Editor 403
 * `forbidden` (`details.reason` `risky_setting`).
 */
import { z } from 'zod'
import { AUTOMATION_LIMITS, AUTOMATION_RUN_STATUSES, AUTOMATION_SKIP_REASONS } from '../automations.ts'
import { defineRoute } from '../define.ts'
import { Id, Page, PageQuery, Timestamp } from './common.ts'
import { AutomationMonthCost } from './specs-automation-offers.ts'
import { AutomationPerson, AutomationRun, RecommendedEntryId, RecommendedTrigger } from './specs-automations.ts'

/** The six lines, in the order of the work; the same list as `IDEA_TO_CODE_LINES` of `@nexgile/spec-model/automations/lines`. */
export const AUTOMATION_LINES = ['sort', 'decide', 'build', 'compare', 'design', 'weekly'] as const
export type AutomationLineId = (typeof AUTOMATION_LINES)[number]

/** What a line may need before it can be switched on; the same list as `LINE_NEEDS` there. */
export const AUTOMATION_LINE_NEEDS = ['repository', 'pushes', 'workspace', 'ai'] as const
export type AutomationLineNeed = (typeof AUTOMATION_LINE_NEEDS)[number]

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const LineParams = z.strictObject({ orgId: Id, projectId: Id, lineId: z.enum(AUTOMATION_LINES) })
const Count = z.number().int().min(0)
const Usd = z.number().min(0)

/** A calendar month in UTC, `YYYY-MM`. */
export const AutomationMonth = z.string().regex(/^20[2-9]\d-(0[1-9]|1[0-2])$/, 'is not a month (YYYY-MM)')

/** How many months back a list of runs can be asked for, this month included. */
export const AUTOMATION_MONTHS = 13

/** The days of the small bars, today included. */
export const AUTOMATION_BAR_DAYS = 14

/** Failures and refusals in a row from which an automation is shown as failing. */
export const AUTOMATION_FAILING_FROM = 3

/** A figure of this month and of the month before. */
export const AutomationFigure = z.strictObject({ now: Count, before: Count })

export const AutomationFigures = z.strictObject({
  /** Runs that were not skipped. */
  runs: AutomationFigure,
  /** Of them, those that ended `succeeded`. */
  endedWell: AutomationFigure,
  /** Of them, those with something that waited for a person's yes, decided since or not. `open`: how many wait now. */
  waited: AutomationFigure.extend({ open: Count }),
  /**
   * What they cost in US dollars, as far as it is known. `unknown`: runs that ended and did not say what they cost. `limitUsd`: the
   * limits of the month of the automations that are on, together; null when one of them has none, or none is on.
   */
  cost: z.strictObject({ now: Usd, before: Usd, unknown: Count, limitUsd: Usd.nullable() }),
  /**
   * The differences between code and documents (specs-differences.ts) that a check of a push or of a pull request found first in the
   * month, each counted once. Null until the project has any.
   */
  found: AutomationFigure.nullable(),
})
export type AutomationFigures = z.infer<typeof AutomationFigures>

/** What one automation did, for its row. */
export const AutomationFacts = z.strictObject({
  automationId: Id,
  /** Its runs of this month that were not skipped, how many of all its runs wait for a person now, and what the month cost. */
  runs: Count,
  waiting: Count,
  costUsd: Usd,
  /** The pull requests that those runs opened: only what builds in the cloud opens any (CWK-6). */
  pullRequests: Count,
  /** Its limit of the month (null: none). */
  limitUsd: Usd.nullable(),
  /** Its runs on each of the last `AUTOMATION_BAR_DAYS` days (UTC), oldest first. */
  days: z.array(Count).length(AUTOMATION_BAR_DAYS),
  /** It failed or was refused `times` times in a row (at least `AUTOMATION_FAILING_FROM`): why the last time. */
  failing: z.strictObject({ times: Count, runId: Id, errorCode: z.string().max(64).nullable(), skippedReason: z.enum(AUTOMATION_SKIP_REASONS).nullable() }).nullable(),
  /** A limit is used up: no run starts until then. */
  waitsUntil: z.strictObject({ at: Timestamp, limit: z.enum(['month', 'day']) }).nullable(),
  /** Who switched it on or off last, and when; null for one that nobody switched since this is kept. */
  switched: z.strictObject({ by: AutomationPerson.nullable(), at: Timestamp }).nullable(),
})
export type AutomationFacts = z.infer<typeof AutomationFacts>

/** One line of **From idea to live code**. */
export const AutomationLine = z.strictObject({
  id: z.enum(AUTOMATION_LINES),
  entryId: RecommendedEntryId,
  /** On: at least one automation of the line is on and not paused. */
  on: z.boolean(),
  /** The project's automations that do this, those that are on first (the newest facts of each are in `facts`). */
  automationIds: z.array(Id).max(100),
  /** What starts it, as the Recommended automation has it (the project's own may differ). */
  trigger: RecommendedTrigger,
  /** The first thing that is missing before it can be switched on (null: nothing). */
  missing: z.enum([...AUTOMATION_LINE_NEEDS, 'switched_off']).nullable(),
  /** Only Owners and Admins of the project may switch it on. */
  adminsOnly: z.boolean(),
  /** What switching it on starts with: the limits of a run, of a day and of a month (the one asked for, `monthUsd`). */
  plan: z.strictObject({
    maxCostUsdPerRun: z.number().gt(0),
    maxRunsPerDay: z.number().int().positive(),
    monthUsd: z.number().gt(0),
    /** The first check it starts at once: how many documents it reads and the estimate (null: none). */
    firstCheck: z.strictObject({ documents: z.number().int().positive(), estimatedCostUsd: Usd }).nullable(),
  }),
  /** `compare` only: the project's repositories whose pushes can start it, and how many of them it looks at. */
  repositories: z.strictObject({ all: Count, covered: Count }).nullable(),
  /**
   * SWI-1: what a month costs, for the lines that are offered at their moment, and what the line would have done since the first of the
   * month (`would`; null: it is on). Absent for the other lines, and while `specs.full_depth` is off.
   */
  month: z.strictObject({ cost: AutomationMonthCost, would: z.strictObject({ runs: Count, usd: Usd.nullable() }).nullable() }).optional(),
})
export type AutomationLine = z.infer<typeof AutomationLine>

export const AutomationOverview = z.strictObject({
  month: AutomationMonth,
  before: AutomationMonth,
  /** When the next month begins, and with it every limit of a month. */
  nextMonthAt: Timestamp,
  /** The first of the days of `facts[].days`, as `YYYY-MM-DD` (UTC). */
  firstDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  figures: AutomationFigures,
  lines: z.array(AutomationLine).length(AUTOMATION_LINES.length),
  facts: z.array(AutomationFacts).max(1000),
  /** Whether the caller may switch, and whether they may switch what only Owners and Admins may. */
  canManage: z.boolean(),
  canSetRisky: z.boolean(),
  /** For a caller who may not: some of the people who may (three at most). */
  ask: z.strictObject({ manage: z.array(z.string().max(200)).max(3), admins: z.array(z.string().max(200)).max(3) }),
})
export type AutomationOverview = z.infer<typeof AutomationOverview>

/** Which runs a list shows: those behind each figure. */
export const AUTOMATION_RUNS_OF = ['runs', 'ended_well', 'waited', 'cost'] as const
export type AutomationRunsOf = (typeof AUTOMATION_RUNS_OF)[number]

export const ProjectAutomationRunsQuery = PageQuery.extend({
  /** This month when left out. */
  month: AutomationMonth.optional(),
  of: z.enum(AUTOMATION_RUNS_OF).default('runs'),
  /** The runs of one automation of the project alone. */
  automationId: Id.optional(),
})

export const ProjectAutomationRuns = Page(
  z.strictObject({
    run: AutomationRun,
    /** It waits for a person now: its status is `waiting`, or it runs in the cloud and the coding agent there asked something. */
    waits: z.boolean(),
    automation: z.strictObject({ id: Id, name: z.string() }),
  }),
).extend({
  month: AutomationMonth,
  /** All runs of the list, not only of this page, and what they cost together. */
  total: Count,
  costUsd: Usd,
  /** How many of them ended without saying what they cost. Absent from an older server. */
  costUnknown: Count.optional(),
})
export type ProjectAutomationRuns = z.infer<typeof ProjectAutomationRuns>

export const SwitchLineBody = z.strictObject({
  on: z.boolean(),
  /** On only: the limit of the month, for what is made or switched on by this. Left out: the line's own for a new one, else as it is. */
  maxCostUsdPerMonth: z.number().gt(0).max(AUTOMATION_LIMITS.maxCostUsdPerMonth).optional(),
})
export type SwitchLineBody = z.input<typeof SwitchLineBody>

export const SwitchLineAnswer = z.strictObject({
  on: z.boolean(),
  /** What this changed; empty when it was so already. */
  changed: z.array(z.strictObject({ automationId: Id, name: z.string(), change: z.enum(['made', 'switched_on', 'switched_off']) })).max(1000),
  /** The first checks it started. */
  firstRuns: z.array(z.strictObject({ runId: Id, status: z.enum(AUTOMATION_RUN_STATUSES), skippedReason: z.enum(AUTOMATION_SKIP_REASONS).nullable() })).max(100),
})
export type SwitchLineAnswer = z.infer<typeof SwitchLineAnswer>

export const SPECS_AUTOMATION_OVERVIEW_ROUTES = {
  'specs.automations.overview': defineRoute({
    id: 'specs.automations.overview',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/automations/overview',
    params: ProjectParams,
    response: AutomationOverview,
    auth: 'session',
    scope: 'org',
  }),
  'specs.automations.projectRuns': defineRoute({
    id: 'specs.automations.projectRuns',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/automation-runs',
    params: ProjectParams,
    query: ProjectAutomationRunsQuery,
    response: ProjectAutomationRuns,
    auth: 'session',
    scope: 'org',
  }),
  'specs.automations.switchLine': defineRoute({
    id: 'specs.automations.switchLine',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/automation-lines/:lineId',
    params: LineParams,
    body: SwitchLineBody,
    response: SwitchLineAnswer,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
}
