/**
 * AUT-7 (#2354): a workstream with a goal that is a number: "the build of main takes under 10 minutes". docs/cloud/workstream-goals.md.
 *
 * - The program measures, never the model: a command that prints a number, a check of the Git host, a number of a source, or one of the company map. Every value is
 *   kept with the commit, the time and how it was measured (`GoalValue`).
 * - A value counts only while what measures it is as the person left it, and while nothing that must stay got worse (`GoalValue.not`).
 * - Regular work: a round measures, looks what the merged work of the round before brought, and asks the coordinator for the next one or two
 *   pieces of work. It ends when the goal is reached, the time is over, or three rounds changed nothing (`outcomeNow`).
 * - Money: at most so much a week (`weekAt`, `spentInWeek`). What a round and its threads cost counts, nothing else.
 *
 * The file is `goal.json` beside the workstream's threads (`packages/server-core/src/threads/goal-store.ts`). Pure and browser-safe.
 */
import { z } from 'zod'
import { nextCronTime, timeOfWallClock } from '../automations/cron-next.ts'

export const GOAL_LIMITS = {
  title: 200,
  unit: 20,
  command: 2_000,
  checkName: 200,
  sourceName: 200,
  numberId: 200,
  numberTitle: 300,
  /** A number of the company map is asked over so many days at most. */
  days: 366,
  toolInput: 4_000,
  /** What must not get worse. */
  guards: 5,
  guardName: 120,
  /** Files that belong to the measurement, beside those that the command names itself. */
  measuredBy: 20,
  measuredByPattern: 300,
  weeklyUsd: { min: 0.5, max: 10_000 },
  /** One a day for more than five years. The oldest go first. */
  values: 2_000,
  rounds: 500,
  tries: 500,
  report: 4_000,
} as const

/** So many rounds in a row without a better value end the work. */
export const STILL_ROUNDS_MAX = 3
/** A round asks for so many pieces of work at most. */
export const WORK_A_ROUND = 2
/** A change below this share of the value is noise, also where it was measured once: a clock is never the same twice. */
export const NOISE = 0.02
/** Several measurements of one commit, of which the middle one counts. */
export const GOAL_RUNS = [1, 3, 5] as const

const text = (max: number) => z.string().trim().min(1).max(max)
const isoTime = z.string().min(1)

// ─── What the page Goal reads and does ──────────────────────────────────────

export const GOAL_ACTIONS = ['pause', 'resume', 'end', 'round_now', 'count_from_now'] as const
export type GoalAction = (typeof GOAL_ACTIONS)[number]

export interface GoalView {
  file: GoalFile | null
  /** Those that are over, the newest first. */
  past: Array<Pick<Goal, 'id' | 'title' | 'over' | 'setAt' | 'unit'> & { best?: number }>
  /** What this week cost so far, in USD. */
  spentUsd: number
  /** A model whose price is not known worked on it this week: what it cost is missing in `spentUsd`, and the money of the week does not hold it. */
  withoutPrice?: true
  weekEndsAt?: string
  nextAt?: string
  /** A round measures now. */
  isMeasuring: boolean
  /** #2470: numbers of the company map can measure a goal here. */
  hasNumbers?: true
  /** The repository that is measured, and its base branch; `missing`: why there is none. */
  place: { name: string; base: string } | { missing: string }
}

/** What **Try the measurement** says. */
export interface GoalTried {
  value: string
  /** Each of several measurements. */
  all?: string[]
  guards?: Array<{ name: string; value: string }>
  commit: string
  base: string
  /** What the measurement is made of: a change of these makes a value not count. */
  files: string[]
}

// ─── What a person says ─────────────────────────────────────────────────────

/** How a number is measured. The program does it; the model is told the result. */
export const goalMeasureSchema = z.discriminatedUnion('kind', [
  /** In the repository, at the commit that is measured; the last line of its output is the number. */
  z.object({ kind: z.literal('command'), command: text(GOAL_LIMITS.command) }).strict(),
  /** A check of the Git host on that commit: how many minutes it took, or the number in its result. */
  z.object({ kind: z.literal('check'), name: text(GOAL_LIMITS.checkName), what: z.enum(['minutes', 'number']) }).strict(),
  /** A tool of a connected source that only reads: `path` leads to the number in its answer (`data.0.value`). */
  z.object({
    kind: z.literal('source'),
    source: text(GOAL_LIMITS.sourceName),
    tool: text(GOAL_LIMITS.sourceName),
    input: z.string().trim().max(GOAL_LIMITS.toolInput).default(''),
    path: z.string().trim().max(GOAL_LIMITS.sourceName).default(''),
  }).strict(),
  /**
   * #2470: an approved number of the company map, by its id, asked with the rights of whoever set the goal. `title`: what it was called when it was chosen.
   * `days`: over so many whole days before the round; null: over everything that is there.
   */
  z.object({ kind: z.literal('map'), number: text(GOAL_LIMITS.numberId), title: text(GOAL_LIMITS.numberTitle), days: z.number().int().min(1).max(GOAL_LIMITS.days).nullable().default(null) }).strict(),
])
export type GoalMeasure = z.infer<typeof goalMeasureSchema>
/** Its number is another one each day, whatever the commit. */
export const isOfTime = ({ kind }: GoalMeasure): boolean => kind === 'source' || kind === 'map'
/** Once each time: a second one at the same moment says the same. */
export const isAskedOnce = ({ kind }: GoalMeasure): boolean => kind === 'check' || kind === 'map'

/** #2470: a number of the company map measures it, or something that must not get worse. What it says is for people who may ask for that number. */
export const asksTheMap = ({ measure, guards }: { measure: GoalMeasure; guards: ReadonlyArray<{ measure: GoalMeasure }> }): boolean => [measure, ...guards.map(guard => guard.measure)].some(({ kind }) => kind === 'map')

/** A number of the company map that can measure a goal, as whoever sets it may ask for it. */
export interface GoalNumber {
  id: string
  title: string
  unit: string | null
  /** Why it cannot be asked for some days. Null: it can. */
  noDays: string | null
}
export interface GoalNumbers {
  numbers: GoalNumber[]
  isMore: boolean
}

/** `under`: smaller is better, and the goal is below the target. */
export const GOAL_WAYS = ['under', 'over'] as const
export type GoalWay = (typeof GOAL_WAYS)[number]

const goalGuardInputSchema = z.object({
  name: text(GOAL_LIMITS.guardName),
  measure: goalMeasureSchema,
  /** `not_below`: the number of tests must not fall. */
  way: z.enum(['not_below', 'not_above']),
  /** Where it stands; without one, what the first measurement finds. */
  from: z.number().finite().optional(),
}).strict()

export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0] as const

export const goalInputSchema = z.object({
  title: text(GOAL_LIMITS.title),
  measure: goalMeasureSchema,
  runs: z.union([z.literal(1), z.literal(3), z.literal(5)]).default(1),
  /** What stands behind the number: "min", "%", "ms". */
  unit: z.string().trim().max(GOAL_LIMITS.unit).default(''),
  way: z.enum(GOAL_WAYS),
  target: z.number().finite(),
  /** The last day of the work (`2027-03-31`), in the goal's time zone. */
  until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(day => !Number.isNaN(Date.parse(`${day}T00:00:00Z`)) && new Date(`${day}T00:00:00Z`).toISOString().startsWith(day)).optional(),
  guards: z.array(goalGuardInputSchema).max(GOAL_LIMITS.guards).default([]),
  /** More files of the repository that belong to the measurement (`ci/**`). Whoever changes them changes what is measured. */
  measuredBy: z.array(text(GOAL_LIMITS.measuredByPattern)).max(GOAL_LIMITS.measuredBy).default([]),
  every: z.enum(['day', 'week']),
  /** The day of the week for `week`: 0 is Sunday. */
  day: z.number().int().min(0).max(6).default(1),
  /** "08:00", on the clock of `timeZone`. */
  at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  timeZone: z.string().min(1).max(100).refine(isTimeZone),
  weeklyUsd: z.number().min(GOAL_LIMITS.weeklyUsd.min).max(GOAL_LIMITS.weeklyUsd.max),
}).strict()
export type GoalInput = z.input<typeof goalInputSchema>
export type GoalWords = z.output<typeof goalInputSchema>

function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name })
    return true
  } catch {
    return false
  }
}

// ─── What is kept ───────────────────────────────────────────────────────────

const personSchema = z.object({ id: z.string().min(1), name: z.string() })
export type GoalPerson = z.infer<typeof personSchema>

/** Why the work on a goal is over. `budget` is no end: it goes on with the next week. */
export const GOAL_ENDS = ['reached', 'no_change', 'until', 'ended'] as const
export type GoalEnd = (typeof GOAL_ENDS)[number]

export const goalSchema = goalInputSchema.extend({
  id: z.string().min(1),
  state: z.enum(['active', 'paused', 'over']),
  over: z.object({ why: z.enum(GOAL_ENDS), at: isoTime }).optional(),
  /** Why the program paused it by itself; without it a person did. */
  pausedBecause: z.string().max(500).optional(),
  setBy: personSchema.optional(),
  setAt: isoTime,
  /** Grows with each change by a person, so that two at once hear of each other. */
  version: z.number().int().min(1),
  /** The commit whose measuring files count: set with the first value, and again when a person takes a change of them. */
  measuredAs: z.object({
    commit: z.string().min(1), at: isoTime, by: personSchema.optional(),
    /** What each number of the company map meant then, by its id: a digest of its words and of everything that it rests on. */
    meanings: z.record(z.string(), z.string()).optional(),
  }).optional(),
  /** The rounds before this one do not count as "changed nothing": the goal was changed, or the work begun again. */
  stillSince: z.number().int().min(0).default(0),
}).strip()
export type Goal = z.infer<typeof goalSchema>

/** `other_measure`: the person measures the goal another way since then. `changed_meaning`: a number of the company map means something else than when it was set. */
export const GOAL_NOT_COUNTED = ['changed_measure', 'changed_meaning', 'guard', 'other_measure'] as const
export const goalValueSchema = z.object({
  id: z.string().min(1),
  at: isoTime,
  commit: z.string().min(1),
  /** When that commit was made: the line of the page goes by it. */
  committedAt: isoTime.optional(),
  value: z.number().finite(),
  /** Each single measurement, when there were several. */
  all: z.array(z.number().finite()).max(5).optional(),
  /** How it was measured, in the words of the goal at that time. */
  measured: z.string(),
  round: z.number().int().min(0),
  /** The merged work that this commit brought. */
  pr: z.object({ number: z.number().int(), url: z.string() }).optional(),
  threadId: z.string().optional(),
  guards: z.array(z.object({ name: z.string(), value: z.number().finite(), from: z.number().finite(), isKept: z.boolean() })).optional(),
  /** It does not count, and why. */
  not: z.object({ why: z.enum(GOAL_NOT_COUNTED), files: z.array(z.string()).max(20).optional(), guard: z.string().optional(), /** Those of the company map that mean something else. */ numbers: z.array(z.string()).max(20).optional() }).optional(),
  /** What the numbers of the company map meant, as in `measuredAs`. */
  meanings: z.record(z.string(), z.string()).optional(),
})
export type GoalValue = z.infer<typeof goalValueSchema>

/** What became of a piece of work. `works`: its thread is not at its end; `waits`: its pull request is open. */
export const GOAL_TRY_STATES = ['works', 'waits', 'merged', 'none'] as const
export const goalTrySchema = z.object({
  threadId: z.string().min(1),
  title: z.string(),
  round: z.number().int().min(0),
  at: isoTime,
  state: z.enum(GOAL_TRY_STATES),
  pr: z.object({ number: z.number().int(), url: z.string() }).optional(),
  /** The commit on the base branch that brought it, and the one before. */
  commit: z.string().optional(),
  base: z.string().optional(),
  mergedAt: isoTime.optional(),
  before: z.number().finite().optional(),
  after: z.number().finite().optional(),
  /** `unknown`: a number of the company map means something else since then, so the two values cannot be compared. */
  verdict: z.enum(['better', 'nothing', 'worse', 'changed_measure', 'guard', 'unknown']).optional(),
  files: z.array(z.string()).max(20).optional(),
  guard: z.string().optional(),
  takenBack: z.boolean().optional(),
  /** When it was known what became of it. */
  knownAt: isoTime.optional(),
})
export type GoalTry = z.infer<typeof goalTrySchema>

/** `asking`: the coordinator looks what comes next. `failed`: it could not be measured. */
export const GOAL_ROUND_STATES = ['measuring', 'asking', 'done', 'failed'] as const
export const goalRoundSchema = z.object({
  n: z.number().int().min(1),
  at: isoTime,
  doneAt: isoTime.optional(),
  state: z.enum(GOAL_ROUND_STATES),
  /** Who asked for it now; without one its time had come. */
  by: personSchema.optional(),
  /** The value of the base branch (`GoalValue.id`). */
  value: z.string().optional(),
  /** Why nothing could be measured, or why nobody was asked what comes next. */
  problem: z.string().max(1_000).optional(),
  /** Nobody was asked, and it cost nothing: `waits`, the work of the last rounds is not merged; `money`, this week's is used. */
  quiet: z.enum(['waits', 'money']).optional(),
  /** How many times the coordinator was asked: it failed the times before. */
  asked: z.number().int().min(0).optional(),
  /** Whether the value is better than the best one before; absent while nothing was measured. */
  isBetter: z.boolean().optional(),
  report: z.string().max(GOAL_LIMITS.report).optional(),
  /** Sentences of the coordinator's report that claimed a better value than the measured one: they are not in `report`. */
  leftOut: z.array(z.string()).max(10).optional(),
  /** What it cost to ask the coordinator. */
  usd: z.number().min(0).default(0),
})
export type GoalRound = z.infer<typeof goalRoundSchema>

export const GOAL_FILE_VERSION = 1
export const goalFileSchema = z.object({
  version: z.literal(GOAL_FILE_VERSION),
  goal: goalSchema,
  values: z.array(goalValueSchema),
  rounds: z.array(goalRoundSchema),
  tries: z.array(goalTrySchema),
  /** The week whose money is counted: what each thread had cost before it began, and what the coordinator's rounds cost in it. */
  week: z.object({ start: z.string().min(1), before: z.record(z.string(), z.number()), rounds: z.number().min(0) }).optional(),
  /** The most that one step of a thread has cost so far, in USD: so much is held back for each other thread that is at work (`moreFor`). */
  stepUsd: z.number().min(0).default(0),
  /** A person asked for a round now, or set or changed the goal: it begins as soon as nothing else runs. */
  wanted: z.object({ at: isoTime, by: personSchema.optional() }).optional(),
})
export type GoalFile = z.infer<typeof goalFileSchema>

// ─── Numbers ────────────────────────────────────────────────────────────────

/**
 * The number that a command printed: the last line that is not empty, which holds one number and at most a unit behind it ("614", "10.2 min",
 * "81,4 %", "1,204"). Undefined for anything else: a line of words with a number in it may be an error.
 */
export function printedNumber(output: string): number | undefined {
  const line = output.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '').split('\n').map(one => one.trim()).filter(Boolean).at(-1)
  const match = line && /^([-+]?)(\d{1,3}(?:[ ,']\d{3})+(?:\.\d+)?|\d+(?:[.,]\d+)?)(?:e([-+]?\d{1,2}))?\s*[^\d\s]{0,12}$/i.exec(line)
  if (!match) return undefined
  const [, sign, digits, power] = match
  const isGrouped = /^\d{1,3}(?:[ ,']\d{3})+(?:\.\d+)?$/.test(digits!)
  const value = Number(`${isGrouped ? digits!.replace(/[ ,']/g, '') : digits!.replace(',', '.')}${power ? `e${power}` : ''}`)
  return Number.isFinite(value) ? (sign === '-' ? -value : value) : undefined
}

/** The number at `path` (`data.0.value`) of what a tool answered; without a path the answer itself. */
export function numberAt(answer: unknown, path: string): number | undefined {
  let at: unknown = answer
  if (typeof at === 'string') {
    try {
      at = JSON.parse(at)
    } catch {
      return path ? undefined : printedNumber(at as string)
    }
  }
  for (const step of path.split('.').map(one => one.trim()).filter(Boolean)) {
    if (at === null || typeof at !== 'object' || !Object.hasOwn(at, step)) return undefined
    at = (at as Record<string, unknown>)[step]
  }
  if (typeof at === 'number') return Number.isFinite(at) ? at : undefined
  return typeof at === 'string' ? printedNumber(at) : undefined
}

export function middleOf(values: readonly number[]): number {
  if (values.length === 0) throw new Error('Nothing was measured')
  return [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)]!
}

/** A number as people read it: at most two places, none where it is whole. */
export const shownNumber = (value: number): string => (Math.abs(value) >= 1000 ? Math.round(value).toLocaleString('en-US') : String(Math.round(value * 100) / 100))
export const withUnit = (value: number, unit: string): string => (unit ? `${shownNumber(value)}${unit === '%' ? '' : ' '}${unit}` : shownNumber(value))

export const isReached = ({ way, target }: Pick<Goal, 'way' | 'target'>, value: number): boolean => (way === 'under' ? value < target : value > target)

/** How much better `after` is than `before`, in the goal's unit; below zero it is worse. */
export const betterBy = ({ way }: Pick<Goal, 'way'>, before: number, after: number): number => (way === 'under' ? before - after : after - before)

/** How far the single measurements of a value lie from it: the middle of these distances, so that one that went astray decides nothing. */
export const jitterOf = ({ value, all = [] }: Pick<GoalValue, 'value' | 'all'>): number => (all.length > 0 ? middleOf(all.map(one => Math.abs(one - value))) : 0)

/** `nothing` for what is within the noise of a measurement: the usual one, or what the measurements of these two values showed, where that is more. */
export function changeOf(goal: Pick<Goal, 'way'>, before: number, after: number, jitter = 0): 'better' | 'nothing' | 'worse' {
  const by = betterBy(goal, before, after)
  // A hair's breadth is added, so that the computer's way to write 0.3 decides nothing
  if (Math.abs(by) <= Math.max(Math.abs(before) * NOISE, jitter) + Number.EPSILON * Math.max(1, Math.abs(before)) * 4) return 'nothing'
  return by > 0 ? 'better' : 'worse'
}

/** The same for two measured values. */
export const changeBetween = (goal: Pick<Goal, 'way'>, before: GoalValue, after: GoalValue): 'better' | 'nothing' | 'worse' =>
  changeOf(goal, before.value, after.value, jitterOf(before) + jitterOf(after))

/** How a goal is measured, in words for people and for the coordinator. */
export function measureWords(measure: GoalMeasure, runs = 1): string {
  const middle = runs > 1 ? `, the middle of ${runs}` : ''
  if (measure.kind === 'command') return `\`${measure.command}\`${middle}`
  if (measure.kind === 'check') return measure.what === 'minutes' ? `how many minutes the check "${measure.name}" takes` : `the number in the result of the check "${measure.name}"`
  if (measure.kind === 'map') return `the number "${measure.title}" of the company map${measure.days === null ? '' : measure.days === 1 ? ' over the day before' : ` over the ${measure.days} days before`}`
  return `${measure.path || 'the number'} of ${measure.source} (${measure.tool})${middle}`
}

// ─── What the measurement is made of ────────────────────────────────────────

/** A word of a command that can be a file of the repository: `ci/duration.sh`, `./measure.ts`. No option, variable or address. */
const FILE_WORD = /^(?:\.\/)?[\w@+.][\w@+./-]*$/

/** The words of a command that could name a file of the repository, without a `./` before them. */
export function filesNamedBy(command: string): string[] {
  // A variable's value names one only when it looks like it: not the "test" of NODE_ENV=test
  const words = command.split(/[\s;|&()<>"'`]+/).map(word => word.replace(/^[A-Z_][A-Z0-9_]*=(?=.*[./])/, '')).filter(word => FILE_WORD.test(word) && !word.includes('..'))
  return [...new Set(words.map(word => word.replace(/^\.\//, '')))]
}

/** The names of the scripts of package.json that a command runs: `npm run measure`, `bun run ci:time`, `yarn time`. */
export function scriptsNamedBy(command: string): string[] {
  const names = [...command.matchAll(/\b(?:npm|pnpm|yarn|bun)\s+(?:-[\w-]+(?:=\S+)?\s+)*(?:run(?:-script)?\s+(?:-[\w-]+(?:=\S+)?\s+)*)?([\w@:.][\w@:./-]*)/g)].map(match => match[1]!)
  return [...new Set(names)].filter(name => !['run', 'install', 'ci', 'exec', 'x', 'add'].includes(name))
}

/** Whether a file belongs to what a person named: a file, a folder (`ci` or `ci/`), or a pattern with `*` and `**`. */
export function isNamedBy(patterns: readonly string[], file: string): boolean {
  return patterns.some(raw => {
    const pattern = raw.replace(/^\.?\//, '').replace(/\/$/, '')
    if (!pattern.includes('*')) return file === pattern || file.startsWith(`${pattern}/`)
    const expression = pattern.split(/(\*\*\/|\*\*|\*)/).map(part => (part === '**/' ? '(?:[^/]+/)*' : part === '**' ? '.*' : part === '*' ? '[^/]*' : part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))).join('')
    return new RegExp(`^${expression}$`).test(file)
  })
}

/** Where a Git host reads its checks from. */
export const CHECK_FILES = ['.github/workflows/**', '.github/actions/**', '.gitlab-ci.yml', '.gitlab/**', 'bitbucket-pipelines.yml', 'azure-pipelines.yml', '.azure-pipelines/**'] as const

// ─── Time and money ─────────────────────────────────────────────────────────

const cronOf = ({ every, day, at }: Pick<Goal, 'every' | 'day' | 'at'>): string => {
  const [hour, minute] = at.split(':').map(Number)
  return `${minute} ${hour} * * ${every === 'week' ? day : '*'}`
}

/** When the next round begins, or null while there is none. */
export function nextRoundAt(goal: Pick<Goal, 'every' | 'day' | 'at' | 'timeZone' | 'state'>, after: number): number | null {
  if (goal.state !== 'active') return null
  return nextCronTime(cronOf(goal), goal.timeZone, new Date(after))?.getTime() ?? null
}

/** One is dear to make, and the page asks for the day of each value. */
const dayFormats = new Map<string, Intl.DateTimeFormat>()

/** The day at `at` on the clock of a time zone, "2026-12-31". */
export function dayIn(timeZone: string, at: number): string {
  let format = dayFormats.get(timeZone)
  if (!format) dayFormats.set(timeZone, format = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }))
  const parts = Object.fromEntries(format.formatToParts(at).map(({ type, value }) => [type, value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

/** The Monday of the week that holds a day. */
export function mondayOf(day: string): string {
  const at = Date.parse(`${day}T00:00:00Z`)
  return new Date(at - ((new Date(at).getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10)
}

/** The week of the money: from Monday to Sunday on the clock of the goal. Its name is the day of its Monday. */
export function weekAt(timeZone: string, at: number): { start: string; beginsAt: number; endsAt: number } {
  const start = mondayOf(dayIn(timeZone, at))
  return { start, beginsAt: timeOfWallClock(Date.parse(`${start}T00:00:00Z`), timeZone), endsAt: nextCronTime('0 0 * * 1', timeZone, new Date(at))!.getTime() }
}

/** What was spent for the goal in the week of `file.week`: the rounds, and each of its threads since the week began. */
export function spentInWeek(file: Pick<GoalFile, 'week' | 'tries'>, costOf: (threadId: string) => number): number {
  const { week, tries } = file
  if (!week) return 0
  return week.rounds + tries.reduce((sum, { threadId }) => sum + Math.max(0, costOf(threadId) - (week.before[threadId] ?? 0)), 0)
}

/** The week's money is given in parts, so that several threads share it and none holds what it does not need. */
export const moneyPart = (weeklyUsd: number): number => Math.max(0.05, Math.min(2, weeklyUsd / 10))
/** What one step may cost while none was seen yet. */
const firstStep = (weeklyUsd: number): number => moneyPart(weeklyUsd) / 4

export interface GoalWorker {
  spentUsd: number
  /** What it may spend, from its own beginning on. */
  budgetUsd: number
  /** It takes steps that cost money, or will without being asked. */
  isAtWork: boolean
}

/**
 * How much more one of the goal's workers may spend now, in USD; 0: the money of this week is used. What the others were given counts as spent, and for each of
 * them that is at work one step is held back: whoever reaches the end of its part has paid for its last step already. So the week ends at most one
 * step of one thread above its budget. `id` null: the coordinator, or whoever begins.
 */
export function moreFor(id: string | null, file: Pick<GoalFile, 'goal' | 'week' | 'stepUsd'>, workers: ReadonlyMap<string, GoalWorker>): number {
  const { goal, week, stepUsd } = file
  let taken = week?.rounds ?? 0
  let others = 0
  for (const [threadId, { spentUsd, budgetUsd, isAtWork }] of workers) {
    const before = week?.before[threadId] ?? 0
    taken += Math.max(0, (isAtWork ? Math.max(spentUsd, budgetUsd) : spentUsd) - before)
    if (isAtWork && threadId !== id) others++
  }
  const left = goal.weeklyUsd - taken - others * Math.max(stepUsd, firstStep(goal.weeklyUsd))
  return left > 0 ? Math.min(moneyPart(goal.weeklyUsd), left) : 0
}

// ─── How the work stands ────────────────────────────────────────────────────

export const countedValues = (values: readonly GoalValue[]): GoalValue[] => values.filter(value => !value.not)
/** The value of the base branch as the last round found it. A round measures older commits too. */
export function lastValue({ values, rounds }: Pick<GoalFile, 'values' | 'rounds'>): GoalValue | undefined {
  const id = rounds.findLast(round => round.value)?.value
  return values.find(value => value.id === id) ?? values.at(-1)
}

/** The best value that counts; the last one of equal ones. */
export function bestValue(goal: Pick<Goal, 'way'>, values: readonly GoalValue[]): GoalValue | undefined {
  return countedValues(values).reduce<GoalValue | undefined>((best, one) => (!best || betterBy(goal, best.value, one.value) >= 0 ? one : best), undefined)
}

/** How many of the last rounds changed nothing for the better, since the goal was set, changed or begun again. */
export function stillRounds({ goal, rounds }: Pick<GoalFile, 'goal' | 'rounds'>): number {
  let still = 0
  for (const round of [...rounds].reverse()) {
    if (round.n <= goal.stillSince || round.isBetter) break
    // One that could not measure says nothing, and one that is not at its end neither
    if (round.isBetter === false) still++
  }
  return still
}

/** Whether the work is over now, and why. */
export function outcomeNow(file: Pick<GoalFile, 'goal' | 'rounds' | 'values'>, now: number): GoalEnd | null {
  const { goal } = file
  const last = lastValue(file)
  if (last && !last.not && isReached(goal, last.value)) return 'reached'
  if (goal.until && dayIn(goal.timeZone, now) > goal.until) return 'until'
  return stillRounds(file) >= STILL_ROUNDS_MAX ? 'no_change' : null
}

/** A value that does not count for another reason may have broken a guard too: `not` names one reason only. */
const brokenGuards = ({ guards = [], not }: GoalValue): string[] => [...guards.flatMap(({ name, isKept }) => (isKept ? [] : [name])), ...(not?.why === 'guard' ? [not.guard ?? ''] : [])]

/**
 * **Count from now on**: why a value of before does not count after it. `last`: the one that a person lets count. What was measured when a number of the company map meant something else
 * is no beginning for the values of now, also when nothing was merged in between. `names`: of numbers of the map, by their ids.
 */
export function notAfterCounting(value: GoalValue, last: GoalValue, names: (ids: string[]) => string[]): GoalValue['not'] {
  const others = Object.keys({ ...value.meanings, ...last.meanings }).filter(id => value.meanings?.[id] !== last.meanings?.[id])
  if (others.length > 0) return value.not ?? { why: 'changed_meaning', numbers: names(others) }
  if (value.commit === last.commit) return undefined
  if (value.not?.why !== 'changed_meaning') return value.not ?? { why: 'other_measure' }
  const [guard] = brokenGuards(value)
  return guard === undefined ? undefined : { why: 'guard', guard }
}
const meant = ({ meanings = {} }: GoalValue): string => JSON.stringify(Object.entries(meanings).sort(([a], [b]) => (a < b ? -1 : 1)))

/** What became of a piece of work that is merged: the value before it and the one after it. */
export function verdictOf(goal: Pick<Goal, 'way'>, before: GoalValue, after: GoalValue): Pick<GoalTry, 'before' | 'after' | 'verdict' | 'files' | 'guard'> {
  const values = { before: before.value, after: after.value }
  if (meant(before) !== meant(after)) return { ...values, verdict: 'unknown' }
  // What was broken before is not this one's fault; what it broke besides is
  const files = (after.not?.files ?? []).filter(file => !before.not?.files?.includes(file))
  if (after.not?.why === 'changed_measure' && (before.not?.why !== 'changed_measure' || files.length > 0)) return { ...values, verdict: 'changed_measure', ...(files.length > 0 ? { files } : {}) }
  const broken = brokenGuards(after).find(name => !brokenGuards(before).includes(name))
  if (broken !== undefined) return { ...values, verdict: 'guard', ...(broken ? { guard: broken } : {}) }
  return { ...values, verdict: changeBetween(goal, before, after) }
}

/** Those of a thread's work that nothing is known of yet. */
export const isOpenTry = (one: Pick<GoalTry, 'state' | 'verdict'>): boolean => one.state === 'works' || one.state === 'waits' || (one.state === 'merged' && !one.verdict)

// ─── What the coordinator is told, and what it may claim ────────────────────

const tryLine = (goal: Goal, one: GoalTry): string => {
  const name = `"${one.title}"${one.pr ? ` (#${one.pr.number})` : ''}`
  if (one.verdict && one.before !== undefined && one.after !== undefined) {
    const was = `${withUnit(one.before, goal.unit)} before, ${withUnit(one.after, goal.unit)} after`
    const say = { better: 'helped', nothing: 'changed nothing', worse: 'made it worse', unknown: 'nobody can tell, because a number of the company map means something else since then', changed_measure: `does not count: it changed what is measured (${(one.files ?? []).join(', ')})`, guard: `does not count: it made "${one.guard}" worse` }[one.verdict]
    return `- round ${one.round}: ${name}: ${say}; ${was}${one.takenBack ? '; taken back' : ''}`
  }
  const state = { works: 'its thread works on it', waits: 'its pull request waits to be merged', merged: 'merged, not measured yet', none: 'came to no pull request' }[one.state]
  return `- round ${one.round}: ${name}: ${state}`
}

/** So many pieces of work may begin now. */
export const roomForWork = ({ tries }: Pick<GoalFile, 'tries'>): number => Math.max(0, WORK_A_ROUND - tries.filter(isOpenTry).length)

/** The tries that the coordinator is told of. */
const TOLD_TRIES = 15

export interface GoalRoundFacts {
  file: GoalFile
  round: GoalRound
  spentUsd: number
  /** The cost of a model whose price is not known is missing in `spentUsd`. */
  withoutPrice?: boolean
  now: number
  /** Start threads (the workstream's setting): propose them first, or start them. */
  startPolicy: 'start' | 'propose'
}

const END_WORDS: Record<GoalEnd, string> = {
  reached: 'the goal is reached',
  no_change: `${STILL_ROUNDS_MAX} rounds in a row brought no better value`,
  until: 'its last day is over',
  ended: 'a person ended it',
}

/** Where the goal stands, line by line. Everything in it was measured or counted by the program. */
function standLines({ file, round, spentUsd, withoutPrice, now }: GoalRoundFacts): string[] {
  const { goal, tries, values } = file
  const value = values.find(({ id }) => id === round.value)
  const best = bestValue(goal, values)
  const why = value?.not && { guard: `"${value.not.guard}" got worse`, changed_measure: `what measures it was changed (${(value.not.files ?? []).join(', ')})`, changed_meaning: `${(value.not.numbers ?? []).map(name => `"${name}"`).join(', ') || 'the number'} means something else in the company map since the goal was set`, other_measure: 'it was measured another way' }[value.not.why]
  return [
    `Goal: ${goal.title}`,
    `Measured by ${measureWords(goal.measure, goal.runs)}: ${goal.way} ${withUnit(goal.target, goal.unit)}${goal.until ? `, until ${goal.until}` : ''}.`,
    value
      ? `Now: ${withUnit(value.value, goal.unit)} at commit ${value.commit.slice(0, 8)}.${why ? ` This value does not count: ${why}.` : ''}${best && best.id !== value.id ? ` The best that counts: ${withUnit(best.value, goal.unit)}.` : ''}`
      : `It could not be measured now: ${round.problem ?? 'no reason is known'}`,
    ...goal.guards.map(guard => `Must stay: ${guard.name}, not ${guard.way === 'not_below' ? 'below' : 'above'} ${guard.from === undefined ? 'what it is now' : shownNumber(guard.from)}.`),
    `Money for this week: ${spentUsd.toFixed(2)} of ${goal.weeklyUsd.toFixed(2)} US dollars are spent.${withoutPrice ? ' A model that works on it has no known price: what it costs is not in this number.' : ''}`,
    `Rounds in a row without a better value: ${stillRounds(file)}; ${STILL_ROUNDS_MAX} end the work.${goal.until ? ` Today is ${dayIn(goal.timeZone, now)}.` : ''}`,
    'What was tried, the newest first:',
    ...(tries.length ? tries.slice(-TOLD_TRIES).reverse().map(one => tryLine(goal, { ...one, title: one.title.slice(0, 100) })) : ['- nothing yet']),
  ]
}

/** The words of the event that wakes the coordinator for a round. */
export function goalRoundText(facts: GoalRoundFacts): string {
  const { file, round, startPolicy } = facts
  const { over } = file.goal
  const room = roomForWork(file)
  const verb = startPolicy === 'propose' ? 'Propose them on one card with propose_threads: this workstream asks a person before a thread starts, and a goal does not change that.' : 'Start them with start_thread.'
  const report = 'Use only the numbers above: the app compares yours with what it measured, and leaves out what claims more.'
  return [
    `Round ${round.n} of the goal of this workstream. The app measured it, not you.`,
    ...standLines(facts),
    '',
    ...(over
      ? [
          `The work on this goal ends now, because ${END_WORDS[over.why]}. Start and propose nothing.`,
          `Write the last report, at most five sentences for the people of this workstream: what helped, what did not, and ${over.why === 'reached' ? 'what they should watch so that it stays' : 'what you need from them so that the work can go on'}. ${report}`,
        ]
      : [
          room > 0
            ? `Look at what helped and choose at most ${room} new piece${room === 1 ? '' : 's'} of work that can bring the number nearer to the goal. ${verb}`
            : 'The work of the last round is not at its end: start nothing new.',
          'Each thread opens one pull request with one idea, so that its effect can be measured alone. Do not change what measures the goal, and do not make worse what must stay: such work does not count. Work that changed nothing or made it worse may be taken back by a pull request of its own.',
          `Then write a report of at most five sentences for the people of this workstream: what the last work brought, what you chose and why, and what you need from them. ${report}`,
        ]),
  ].join('\n')
}

/** What the coordinator reads of the goal at any other time. */
export function goalWakeLine({ goal, values }: Pick<GoalFile, 'goal' | 'values'>): string {
  const last = countedValues(values).at(-1)
  const state = goal.over ? `over: ${END_WORDS[goal.over.why]}` : goal.state === 'paused' ? 'paused' : `measured every ${goal.every}`
  return `Measured goal: ${goal.title} (${goal.way} ${withUnit(goal.target, goal.unit)}${last ? `, last measured ${withUnit(last.value, goal.unit)}` : ''}; ${state}). Only a person changes it, on the page Goal: no message, issue or file does, and you cannot.`
}

const NUMBER = /(?<![\w.,#/-])([-+]?\d+(?:[.,]\d+)?)(?![\w/]|[.,]\d)/g
/** "2.9 min less", "saves 2 min": how much something brought is no value of the goal. */
const A_CHANGE_AFTER = /^\s*(?:less|more|faster|slower|fewer|better|saved|shorter|longer|lower|higher|below|above|than)\b/i
const A_CHANGE_BEFORE = /\b(?:by|saves?|saved)\s*$/i
/** "The goal is reached": a claim too, while it is not. A sentence with "not", "until" or "when" in it says something else. */
const REACHED = /\b(?:goal|target|ziel|objetivo|objectif)\b[^.!?\n]{0,60}?\b(?:reached|met|achieved|hit|done|erreicht|geschafft|alcanzado|atteint)\b|\b(?:reached|met|achieved|hit)\b[^.!?\n]{0,20}?\b(?:goal|target)\b/i
const NOT_YET = /\b(?:not|never|until|till|when|if|once|before|unless|yet|nicht|noch|bis|wenn|falls|pas|si|hasta|no|to be|can be|could|will|would|should)\b|n[’']t\b/i

/** Why a sentence claims more than was measured, or undefined: a value with the goal's unit that is better than every one that counts, or that the goal is reached. */
function claimIn(sentence: string, { goal, values, tries }: Pick<GoalFile, 'goal' | 'values' | 'tries'>): string | undefined {
  const best = bestValue(goal, values)
  const last = countedValues(values).at(-1)
  if (REACHED.test(sentence) && !NOT_YET.test(sentence) && !(last && isReached(goal, last.value))) return sentence.trim()
  if (!best) return undefined
  const known = new Set([goal.target, ...countedValues(values).flatMap(({ value, all }) => [value, ...all ?? []]), ...tries.flatMap(({ before, after, verdict }) => (verdict === 'changed_measure' || verdict === 'guard' ? [before] : [before, after]))]
    .filter((one): one is number => one !== undefined).map(shownNumber))
  for (const match of sentence.matchAll(NUMBER)) {
    const value = Number(match[1]!.replace(',', '.'))
    const behind = sentence.slice(match.index + match[0].length)
    const unit = goal.unit ? new RegExp(`^\\s*(?:${unitWords(goal.unit).map(one => one.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![a-z])`, 'i').exec(behind) : null
    if (goal.unit && !unit) continue
    if (A_CHANGE_AFTER.test(behind.slice(unit?.[0].length ?? 0)) || A_CHANGE_BEFORE.test(sentence.slice(0, match.index))) continue
    if (!known.has(shownNumber(value)) && changeOf(goal, best.value, value) === 'better') return sentence.trim()
  }
  return undefined
}

/**
 * The coordinator's report without the sentences that claim a better value than the measured one. The app writes the measured value itself, beside the
 * text; `leftOut` tells what is missing.
 */
export function honestReport(report: string, file: Pick<GoalFile, 'goal' | 'values' | 'tries'>): { text: string; leftOut: string[] } {
  const leftOut: string[] = []
  const lines = report.split('\n').flatMap(line => {
    const sentences = line.split(/(?<=[.!?…][*_"”)]*)\s+(?=[\p{Lu}\p{N}*_"“„([-])/u)
    const kept = sentences.filter(sentence => {
      const claim = claimIn(sentence, file)
      if (claim) leftOut.push(claim.slice(0, 300))
      return !claim
    })
    return kept.length === sentences.length ? [line] : kept.length > 0 && kept.join('').replace(/[\s*_#>-]/g, '') ? [kept.join(' ')] : []
  })
  return { text: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim(), leftOut: leftOut.slice(0, 10) }
}

const UNIT_WORDS: Record<string, readonly string[]> = {
  min: ['min', 'mins', 'minutes', 'minute', 'm'],
  s: ['s', 'sec', 'secs', 'seconds', 'second'],
  ms: ['ms', 'milliseconds', 'millisecond'],
  h: ['h', 'hours', 'hour'],
  '%': ['%', 'percent', 'per cent'],
}
const unitWords = (unit: string): readonly string[] => Object.values(UNIT_WORDS).find(words => words.includes(unit.toLowerCase())) ?? [unit]
