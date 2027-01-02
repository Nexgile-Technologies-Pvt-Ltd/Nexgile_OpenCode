/** The form of a workstream's goal (AUT-7): what is typed, what it means, and what is said of it. No React, no window. */
import { dayIn, GOAL_LIMITS, goalInputSchema, isAskedOnce, type Goal, type GoalInput, type GoalMeasure, type GoalNumber } from '@nexgile/shared/threads/goals'
import { parseTypedDollars } from '@nexgile/shared/projects/usage'
import { asTyped, readTypedNumber } from '@nexgile/ui/typed-number'

export interface MeasureDraft {
  kind: GoalMeasure['kind']
  command: string
  check: string
  what: 'minutes' | 'number'
  source: string
  tool: string
  input: string
  path: string
  /** #2470: the id of a number of the company map, and what it is called. */
  number: string
  numberTitle: string
  /** Over so many whole days before the round; null: over everything that there is. */
  days: number | null
}

export interface GuardDraft extends MeasureDraft {
  /** Tells the rows of the form apart. */
  key: number
  name: string
  way: 'not_below' | 'not_above'
  /** Where it stands; empty: what the first measurement finds. */
  from: string
}

/** Everything as it is typed. */
export interface GoalDraft extends MeasureDraft {
  title: string
  runs: 1 | 3 | 5
  way: Goal['way']
  target: string
  unit: string
  until: string
  guards: GuardDraft[]
  /** One file, folder or pattern on each line. */
  measuredBy: string
  every: Goal['every']
  day: number
  at: string
  timeZone: string
  weeklyUsd: string
}

const NO_MEASURE: MeasureDraft = { kind: 'command', command: '', check: '', what: 'minutes', source: '', tool: '', input: '', path: '', number: '', numberTitle: '', days: 7 }

export const newGoalDraft = (timeZone: string): GoalDraft => ({
  ...NO_MEASURE, title: '', runs: 3, way: 'under', target: '', unit: '', until: '', guards: [], measuredBy: '', every: 'week', day: 1, at: '08:00', timeZone, weeklyUsd: '20',
})

export const newGuardDraft = (guards: readonly GuardDraft[]): GuardDraft => ({ ...NO_MEASURE, key: Math.max(0, ...guards.map(({ key }) => key)) + 1, name: '', way: 'not_below', from: '' })

const measureDraft = (measure: GoalMeasure): MeasureDraft => ({
  ...NO_MEASURE,
  kind: measure.kind,
  ...(measure.kind === 'command' ? { command: measure.command } : {}),
  ...(measure.kind === 'check' ? { check: measure.name, what: measure.what } : {}),
  ...(measure.kind === 'map' ? { number: measure.number, numberTitle: measure.title, days: measure.days } : {}),
  ...(measure.kind === 'source' ? { source: measure.source, tool: measure.tool, input: measure.input, path: measure.path } : {}),
})

/** Over how many days a number of the company map can be asked, as its watches have it. */
export const NUMBER_DAYS = [1, 7, 30, 90, 365] as const
/** What the form has once this number is chosen. Its unit is taken too, while nobody typed another one than that of the number `before` it. */
export const chosenNumber = (draft: MeasureDraft & { unit?: string }, { id, title, unit, noDays }: GoalNumber, before: GoalNumber | null = null): Partial<MeasureDraft & { unit: string }> => ({
  number: id, numberTitle: title, ...(noDays !== null ? { days: null } : draft.number === '' && draft.days === null ? { days: NO_MEASURE.days } : {}),
  ...(draft.unit !== undefined && ['', before?.unit].includes(draft.unit.trim()) && (unit ?? '').length <= GOAL_LIMITS.unit ? { unit: unit ?? '' } : {}),
})

/** The form with a goal in it. */
export const draftOf = (goal: Goal): GoalDraft => ({
  ...measureDraft(goal.measure),
  title: goal.title, runs: goal.runs, way: goal.way, target: asTyped(goal.target), unit: goal.unit, until: goal.until ?? '',
  guards: goal.guards.map((guard, index) => ({ ...measureDraft(guard.measure), key: index + 1, name: guard.name, way: guard.way, from: guard.from === undefined ? '' : asTyped(guard.from) })),
  measuredBy: goal.measuredBy.join('\n'), every: goal.every, day: goal.day, at: goal.at, timeZone: goal.timeZone, weeklyUsd: String(goal.weeklyUsd),
})

/** The form for the next goal, after one that is over: what was its last day is no day for the next. */
export const nextGoalDraft = (goal: Goal, now: number): GoalDraft => ({ ...draftOf(goal), until: goal.until && goal.until > dayIn(goal.timeZone, now) ? goal.until : '' })

/** `projectGoal.form.problem.<name>` */
export type GoalProblem = 'missing' | 'long' | 'number' | 'twoWays' | 'dollars' | 'least' | 'most' | 'past' | 'date' | 'time' | 'zone' | 'json' | 'many'
/** By the name of the field: `title`, `command`, `guards.2.name`. */
export type GoalProblems = Record<string, { why: GoalProblem; max?: number }>

/** "10", "10.5" and "10,5"; "1,000" is a thousand, as in the other fields of a project. NaN for what is no number, and for "1.000", which is a thousand for some people and one for others. */
export function typedNumber(text: string): number {
  const read = readTypedNumber(text)
  return read.is === 'number' ? read.value : read.is === 'two_ways' && text.includes(',') ? typedNumber(text.replace(',', '')) : NaN
}
const whyNone = (text: string, other: GoalProblem = 'number'): GoalProblem => (readTypedNumber(text).is === 'two_ways' ? 'twoWays' : other)

export const linesOf = (text: string): string[] => [...new Set(text.split('\n').map(line => line.trim()).filter(Boolean))]

const L = GOAL_LIMITS

function readMeasure(draft: MeasureDraft, at: string, problems: GoalProblems): GoalMeasure {
  const text = (name: 'command' | 'check' | 'source' | 'tool' | 'input' | 'path', max: number, isNeeded = true): string => {
    const typed = draft[name].trim()
    if (isNeeded && !typed) problems[`${at}${name}`] = { why: 'missing' }
    else if (typed.length > max) problems[`${at}${name}`] = { why: 'long', max }
    return typed
  }
  if (draft.kind === 'command') return { kind: 'command', command: text('command', L.command) }
  if (draft.kind === 'check') return { kind: 'check', name: text('check', L.checkName), what: draft.what }
  if (draft.kind === 'map') {
    if (!draft.number) problems[`${at}number`] = { why: 'missing' }
    return { kind: 'map', number: draft.number, title: draft.numberTitle.slice(0, L.numberTitle), days: draft.days }
  }
  const input = text('input', L.toolInput, false)
  if (input && !isObject(input)) problems[`${at}input`] ??= { why: 'json' }
  return { kind: 'source', source: text('source', L.sourceName), tool: text('tool', L.sourceName), input, path: text('path', L.sourceName, false) }
}

function isObject(text: string): boolean {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null && !Array.isArray(value)
  } catch {
    return false
  }
}

/** The goal that is typed, or what is wrong with it. `now`: a last day that is over is no last day. */
export function readGoalDraft(draft: GoalDraft, now: number): { goal: GoalInput; problems: null } | { goal: null; problems: GoalProblems } {
  const problems: GoalProblems = {}
  const title = draft.title.trim()
  if (!title) problems.title = { why: 'missing' }
  else if (title.length > L.title) problems.title = { why: 'long', max: L.title }
  const measure = readMeasure(draft, '', problems)
  const target = typedNumber(draft.target)
  if (!draft.target.trim()) problems.target = { why: 'missing' }
  else if (!Number.isFinite(target)) problems.target = { why: whyNone(draft.target) }
  if (draft.unit.trim().length > L.unit) problems.unit = { why: 'long', max: L.unit }
  if (draft.until && !/^\d{4}-\d{2}-\d{2}$/.test(draft.until)) problems.until = { why: 'date' }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(draft.at)) problems.at = { why: 'time' }
  const weeklyUsd = parseTypedDollars(draft.weeklyUsd)
  if (!draft.weeklyUsd.trim()) problems.weeklyUsd = { why: 'missing' }
  else if (!Number.isFinite(weeklyUsd)) problems.weeklyUsd = { why: whyNone(draft.weeklyUsd, 'dollars') }
  else if (weeklyUsd < L.weeklyUsd.min) problems.weeklyUsd = { why: 'least', max: L.weeklyUsd.min }
  else if (weeklyUsd > L.weeklyUsd.max) problems.weeklyUsd = { why: 'most', max: L.weeklyUsd.max }
  const measuredBy = linesOf(draft.measuredBy)
  if (measuredBy.length > L.measuredBy) problems.measuredBy = { why: 'many', max: L.measuredBy }
  else if (measuredBy.some(line => line.length > L.measuredByPattern)) problems.measuredBy = { why: 'long', max: L.measuredByPattern }
  const guards = draft.guards.map((guard, index) => {
    const at = `guards.${index}.`
    const name = guard.name.trim()
    if (!name) problems[`${at}name`] = { why: 'missing' }
    else if (name.length > L.guardName) problems[`${at}name`] = { why: 'long', max: L.guardName }
    const from = typedNumber(guard.from)
    if (guard.from.trim() && !Number.isFinite(from)) problems[`${at}from`] = { why: whyNone(guard.from) }
    return { name, measure: readMeasure(guard, at, problems), way: guard.way, ...(guard.from.trim() ? { from } : {}) }
  })
  const input: GoalInput = {
    title, measure, runs: isAskedOnce(measure) ? 1 : draft.runs, unit: draft.unit.trim(), way: draft.way, target,
    ...(draft.until ? { until: draft.until } : {}),
    guards, measuredBy, every: draft.every, day: draft.day, at: draft.at, timeZone: draft.timeZone, weeklyUsd: Math.round(weeklyUsd * 100) / 100,
  }
  if (Object.keys(problems).length > 0) return { goal: null, problems }
  // The same words that the workspace reads it with: nothing goes out that would come back
  const read = goalInputSchema.safeParse(input)
  if (!read.success) return { goal: null, problems: { [String(read.error.issues[0]?.path[0] ?? 'title')]: { why: PROBLEM_OF[String(read.error.issues[0]?.path[0])] ?? 'missing' } } }
  if (input.until && input.until < dayIn(input.timeZone, now)) return { goal: null, problems: { until: { why: 'past' } } }
  return { goal: input, problems: null }
}

const PROBLEM_OF: Record<string, GoalProblem> = { until: 'date', timeZone: 'zone', at: 'time' }

/** The fields that stand under "More": the form opens it when one of them needs a word. */
export const isUnderMore = (field: string): boolean => field === 'measuredBy' || field === 'timeZone'

// ─── What was typed waits in this tab ───────────────────────────────────────

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const storeKey = (workspaceId: string, projectId: string): string => `nexgile:goal-typed:${workspaceId}:${projectId}`

const isText = (value: unknown): value is string => typeof value === 'string'
const isMeasureDraft = (value: Record<string, unknown>): boolean =>
  ['command', 'check', 'source', 'map'].includes(value.kind as string) && ['minutes', 'number'].includes(value.what as string)
  && [value.command, value.check, value.source, value.tool, value.input, value.path, value.number, value.numberTitle].every(isText) && (value.days === null || typeof value.days === 'number')

function isGoalDraft(value: unknown): value is GoalDraft {
  if (typeof value !== 'object' || value === null) return false
  const draft = value as Record<string, unknown>
  return isMeasureDraft(draft) && [1, 3, 5].includes(draft.runs as number) && ['under', 'over'].includes(draft.way as string) && ['day', 'week'].includes(draft.every as string)
    && typeof draft.day === 'number' && [draft.title, draft.target, draft.unit, draft.until, draft.measuredBy, draft.at, draft.timeZone, draft.weeklyUsd].every(isText)
    && Array.isArray(draft.guards) && draft.guards.every((guard: unknown) => {
      if (typeof guard !== 'object' || guard === null) return false
      const one = guard as Record<string, unknown>
      return isMeasureDraft(one) && typeof one.key === 'number' && isText(one.name) && isText(one.from) && ['not_below', 'not_above'].includes(one.way as string)
    })
}

/** What an earlier version of the app kept had no numbers of the company map. */
function withNumbers(kept: unknown): unknown {
  if (typeof kept !== 'object' || kept === null) return kept
  const { number, numberTitle, days } = NO_MEASURE
  const { guards } = kept as { guards?: unknown }
  return { number, numberTitle, days, ...kept, ...(Array.isArray(guards) ? { guards: guards.map((guard: unknown) => (typeof guard === 'object' && guard !== null ? { number, numberTitle, days, ...guard } : guard)) } : {}) }
}

/** What was typed before and not saved, so that it is there again after a new sign-in, a reload or a look elsewhere. `version`: of the goal that it was typed over; null for a new one. */
export interface KeptGoalDraft {
  draft: GoalDraft
  version: number | null
}

export function keptGoalDraft(workspaceId: string, projectId: string, storage: () => Store = () => window.sessionStorage): KeptGoalDraft | null {
  try {
    const kept = JSON.parse(storage().getItem(storeKey(workspaceId, projectId)) ?? 'null') as { draft?: unknown; version?: unknown } | null
    const draft = withNumbers(kept?.draft)
    return kept && isGoalDraft(draft) ? { draft, version: typeof kept.version === 'number' ? kept.version : null } : null
  } catch {
    return null
  }
}

export function keepGoalDraft(workspaceId: string, projectId: string, kept: KeptGoalDraft | null, storage: () => Store = () => window.sessionStorage): void {
  try {
    if (kept) storage().setItem(storeKey(workspaceId, projectId), JSON.stringify(kept))
    else storage().removeItem(storeKey(workspaceId, projectId))
  } catch { /* A browser that keeps nothing */ }
}
