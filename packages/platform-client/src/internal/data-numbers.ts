/**
 * #2470: numbers of the company map that measure the goal of a workstream, beside the questions of data-across.ts and under the same rules (docs/cloud/workstream-goals.md):
 *
 * POST /internal/v1/runner/data/map-numbers  runner.dataMapNumbers  the approved numbers that this person may ask for, by words of their names
 * POST /internal/v1/runner/data/number       runner.dataNumber      the value of one of them now, in the name of whoever set the goal
 *
 * The value comes as lines, as every answer that takes a while: `wait` every few seconds, and one last line.
 *
 * The goal itself is in the workspace. What the platform is told of it (`GoalOfNumbers`, with a measurement and with the event `workstream_goal.number`) is for the page of the number, and for
 * the list of everything that uses an entry of the map.
 *
 * Answers accept extra fields, as every runner answer does. Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'

/** The parts of the routes after `/internal/v1/runner/`. */
export const DATA_MAP_NUMBERS_ROUTE = 'data/map-numbers'
export const DATA_NUMBER_ROUTE = 'data/number'

export const RUNNER_NUMBER_LIMITS = {
  wordsChars: 200,
  /** That one answer names. Whoever does not find theirs types more of its name. */
  found: 50,
  /** Whole days before the day on which it is asked. */
  days: 366,
  /** Of one goal: itself, and what must not get worse. */
  ofGoal: 6,
} as const

const Id = z.string().min(1).max(200)

export const RunnerDataMapNumbersRequest = z.strictObject({ personId: z.uuid(), words: z.string().trim().max(RUNNER_NUMBER_LIMITS.wordsChars).default('') })
export type RunnerDataMapNumbersRequest = z.input<typeof RunnerDataMapNumbersRequest>
export const RunnerDataMapNumbers = z.object({
  numbers: z.array(z.object({
    id: Id, title: z.string().max(300), unit: z.string().max(200).nullable(),
    /** Why it cannot be asked for some days. Null: it can. */
    noDays: z.string().max(2_000).nullable(),
  })).max(RUNNER_NUMBER_LIMITS.found),
  isMore: z.boolean(),
})
export type RunnerDataMapNumbers = z.infer<typeof RunnerDataMapNumbers>

const Days = z.number().int().min(1).max(RUNNER_NUMBER_LIMITS.days).nullable()
/** How a goal stands that is not over. */
export const GoalOfNumbers = z.strictObject({
  workstream: z.string().min(1).max(500),
  /** Of its address. */
  slug: Id,
  way: z.enum(['under', 'over']),
  target: z.number().finite(),
  until: z.iso.date().nullable(),
  unit: z.string().max(100),
  isPaused: z.boolean(),
  numbers: z.array(z.strictObject({
    id: Id, days: Days,
    /** It is the goal itself, and not something that must not get worse. */
    isMain: z.boolean(),
    /** What it meant when its values began to count, as its first answer said. Not there while none did. */
    meaning: z.string().min(1).max(200).optional(),
  })).min(1).max(RUNNER_NUMBER_LIMITS.ofGoal),
})
export type GoalOfNumbers = z.infer<typeof GoalOfNumbers>
/** `now` null: the work on it is over, or no number of the map measures it any more. Of two, the one with the higher version is right. */
export const WorkstreamGoalNumberData = z.strictObject({ projectId: Id, goalId: Id, version: z.number().int().min(1), now: GoalOfNumbers.nullable() })
export type WorkstreamGoalNumberData = z.infer<typeof WorkstreamGoalNumberData>

export const RunnerDataNumber = z.strictObject({
  personId: z.uuid(),
  /** The workstream. */
  projectId: Id,
  number: Id,
  /** Over so many whole days before today, on the clock of `timeZone`. Null: over everything. */
  days: Days,
  timeZone: z.string().min(1).max(100),
  /** The goal that is measured. Null: somebody tries it, and nothing is kept. */
  goal: WorkstreamGoalNumberData.nullable(),
})
export type RunnerDataNumber = z.infer<typeof RunnerDataNumber>

export const RunnerDataNumberLine = z.discriminatedUnion('line', [
  z.object({ line: z.literal('wait') }),
  z.object({ line: z.literal('answer'), value: z.string().max(400), /** A digest of what it, and everything that it rests on, means now. */ meaning: z.string().min(1).max(200) }),
  /** There is no value, and why. `away`: a source does not answer now, and may soon. `closed`: whoever set the goal may not ask for it, or others would read it who may not. */
  z.object({ line: z.literal('no'), why: z.enum(['off', 'failed', 'away', 'closed', 'none']), message: z.string().max(2_000).nullish() }),
])
export type RunnerDataNumberLine = z.infer<typeof RunnerDataNumberLine>
