/**
 * One page over all connected Runtimes of an organisation (OBS-5, docs/agents/all-runtimes.md): what works where, what it costs, what waits, and
 * who answers for it. Everything comes from what the Runtimes told: counts, days and ids, never a text of a case.
 *
 * Under /api/v1/orgs/:orgId/studio/all-runtimes:
 *
 * GET    /                         studio.allRuntimes.get       studio.project.view
 * GET    /csv                      studio.allRuntimes.csv       studio.project.view   one row for each Runtime and area
 *
 * A person sees the Runtimes and the packages that they may see, and every sum is of those alone. A number that a Runtime does not tell has a
 * reason in its place (`why`), and is never 0.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, SpreadsheetQuery, Timestamp } from './common.ts'
import { STUDIO_PACKAGE_WORK, StudioPerson, StudioUnitOfThing } from './studio-projects.ts'
import { StudioOwner } from './studio-registry.ts'
import { studioRead } from './studio-rights.ts'
import { STUDIO_RUNTIME_LIMITS, STUDIO_RUNTIME_STATES } from './studio-runtimes.ts'
import { TimeZone } from './workspaces.ts'

export const STUDIO_ALL_RUNTIMES_LIMITS = {
  /** Lines of one answer: every area of every Runtime. */
  lines: 5_000,
  /** Agents that nobody answers for, and packages that are behind, that one answer names. */
  named: 100,
  /** Places that one of them names. */
  places: 20,
  /** People and roles that one line names. */
  owners: 3,
  /** From so many failed runs in a hundred on, and below this quality, a line is marked. */
  manyFailed: 5,
  lowQuality: 4,
} as const
const L = STUDIO_ALL_RUNTIMES_LIMITS
/** The ranges that the page offers. */
export const STUDIO_ALL_RUNTIMES_DAYS = [1, 7, 30, 90, 365] as const

const Count = z.number().int().min(0)
const UsDollars = z.string().max(30).regex(/^\d+(?:\.\d+)?$/)

/** Why a number is missing. `not_known`: the program of the Runtime is too old to tell it, or was not heard yet. `kept_back`: the administrator of the Runtime does not want it to be told. */
export const STUDIO_NUMBER_WHY = ['not_known', 'kept_back'] as const
export type StudioNumberWhy = (typeof STUDIO_NUMBER_WHY)[number]
/** Both null: there is nothing to say, as the quality of an area where no judge scored a run. */
const told = <T extends z.ZodType>(value: T) => z.strictObject({ value: value.nullable(), why: z.enum(STUDIO_NUMBER_WHY).nullable() })
export interface StudioTold<T> {
  value: T | null
  why: StudioNumberWhy | null
}

export const StudioAreaBudget = z.strictObject({ per: z.enum(['day', 'week', 'month']), from: z.iso.date(), to: z.iso.date(), usedUsd: UsDollars, mostUsd: UsDollars })
export type StudioAreaBudget = z.infer<typeof StudioAreaBudget>

/** An area of a Runtime. A Runtime that has told of no area has one line of its own, with `area` null. */
export const StudioAreaLine = z.strictObject({
  /** `console`: the address of its Console, where the runs behind the numbers are. Null: its settings do not let Studio know it. */
  runtime: z.strictObject({ id: Id, name: z.string(), state: z.enum(STUDIO_RUNTIME_STATES), console: z.string().nullable() }),
  /** When the Runtime was heard last. */
  heardAt: Timestamp.nullable(),
  /** The clock of its server is wrong, so it can tell nothing now. */
  isClockWrong: z.boolean(),
  unit: StudioUnitOfThing.nullable(),
  area: z.string().nullable(),
  /** The settings mark it as an area for tests. It is here because something in it cost money. */
  isTest: z.boolean(),
  /** It did something in these days, and the Runtime does not have it any more. */
  isGone: z.boolean(),
  agents: told(Count),
  /** How many of them Studio knows only since these days began. */
  newAgents: Count,
  runs: told(Count),
  failed: told(Count),
  costUsd: told(UsDollars),
  /** The mean of what judges said, from 1 to 5, with at most two digits after the point, and of how many runs. */
  quality: z.strictObject({ ...told(z.string()).shape, judged: Count }),
  /** Runs that wait for a person now, and since when the first of them does. */
  waiting: told(z.strictObject({ runs: Count, since: Timestamp.nullable() })),
  budget: told(StudioAreaBudget),
  owners: z.array(StudioOwner).max(L.owners),
  moreOwners: Count,
})
export type StudioAreaLine = z.infer<typeof StudioAreaLine>

/** A sum, and how many lines do not say what they would add to it. Null: none of them says it. */
const sumOf = <T extends z.ZodType>(value: T) => z.strictObject({ value: value.nullable(), without: Count })
const Compared = z.strictObject({ from: z.iso.date(), to: z.iso.date(), runs: Count, failed: Count, costUsd: UsDollars })

export const StudioAllRuntimesSums = z.strictObject({
  runtimes: Count,
  /** Connected once, and not heard now. */
  notReached: Count,
  /** Made in Studio, and no program is connected, or its key was taken back. */
  notConnected: Count,
  agents: sumOf(Count),
  newAgents: Count,
  runs: sumOf(Count),
  failed: sumOf(Count),
  costUsd: sumOf(UsDollars),
  /** The budgets of the areas together, by the time for which they are. */
  budgets: z.array(z.strictObject({ per: z.enum(['day', 'week', 'month']), areas: Count, usedUsd: UsDollars, mostUsd: UsDollars })).max(3),
  /**
   * As many whole days as were asked for, up to yesterday, and as many before them. The day that is not over yet would make every comparison
   * look like less work. `before` null: nothing is known from before.
   */
  compared: z.strictObject({ now: Compared, before: Compared.nullable() }),
})
export type StudioAllRuntimesSums = z.infer<typeof StudioAllRuntimesSums>

const Place = z.strictObject({ runtime: z.strictObject({ id: Id, name: z.string() }), area: z.string() })
export const StudioAgentOfNobody = z.strictObject({
  /** Null: its package was not released in Studio, so only the Runtime tells of it, and nobody can be named for it here. */
  project: z.strictObject({ id: Id, title: z.string() }).nullable(),
  package: z.string(),
  id: z.string(),
  title: z.string().nullable(),
  places: z.array(Place).max(L.places),
  morePlaces: Count,
  /** Who signed the last release of its project. `by` null: this account is not there any more. `hasLeft`: they are in the organisation no more. */
  lastRelease: z.strictObject({ version: z.string(), at: Timestamp, by: StudioPerson.nullable(), hasLeft: z.boolean() }).nullable(),
})
export type StudioAgentOfNobody = z.infer<typeof StudioAgentOfNobody>

export const StudioPackageBehind = z.strictObject({
  project: z.strictObject({ id: Id, title: z.string() }),
  package: z.string(),
  newest: z.string(),
  newestAt: Timestamp,
  places: z.array(z.strictObject({ ...Place.shape, version: z.string() })).max(L.places),
  morePlaces: Count,
})
export type StudioPackageBehind = z.infer<typeof StudioPackageBehind>

export const StudioRulesBehind = z.strictObject({
  newest: z.number().int().min(1),
  /** `number` null: it has none at all. */
  runtimes: z.array(z.strictObject({ id: Id, name: z.string(), number: z.number().int().min(1).nullable() })).max(L.places),
  more: Count,
})
export type StudioRulesBehind = z.infer<typeof StudioRulesBehind>

export const StudioAllRuntimes = z.strictObject({
  /** In the time zone of each area. `to`: today, or the day after where it has begun already. */
  from: z.iso.date(),
  to: z.iso.date(),
  sums: StudioAllRuntimesSums,
  lines: z.array(StudioAreaLine).max(L.lines),
  moreLines: Count,
  nobody: z.array(StudioAgentOfNobody).max(L.named),
  moreNobody: Count,
  behind: z.array(StudioPackageBehind).max(L.named),
  moreBehind: Count,
  /** Null: every Runtime that can has the newest content rules, or there are none. */
  rulesBehind: StudioRulesBehind.nullable(),
  /** Files of agents that were not read yet. They are there with the next answer. */
  reading: Count,
})
export type StudioAllRuntimes = z.infer<typeof StudioAllRuntimes>

const ofOrg = z.strictObject({ orgId: Id })
export const StudioAllRuntimesQuery = z.strictObject({ days: z.coerce.number().int().min(1).max(STUDIO_RUNTIME_LIMITS.numberDays).default(7) })
const PATH = '/api/v1/orgs/:orgId/studio/all-runtimes'

export const STUDIO_ALL_RUNTIMES_ROUTES = {
  'studio.allRuntimes.get': defineRoute({ ...studioRead, id: 'studio.allRuntimes.get', ...STUDIO_PACKAGE_WORK, method: 'GET', path: PATH, params: ofOrg, query: StudioAllRuntimesQuery, response: StudioAllRuntimes }),
  'studio.allRuntimes.csv': defineRoute({ ...studioRead, id: 'studio.allRuntimes.csv', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${PATH}/csv`, params: ofOrg, query: StudioAllRuntimesQuery.extend({ ...SpreadsheetQuery.shape, timeZone: TimeZone.optional() }), response: { kind: 'stream', contentTypes: ['text/csv'] } }),
} as const
