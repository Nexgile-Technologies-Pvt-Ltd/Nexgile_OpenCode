/** What would come of a schedule, for a form before somebody saves it and for the check when they do (FLW-1, #2062): its next times, with what each of them begins. */
import { evaluate, type ExprValues } from '@nexgile/agent-spec/expr'
import { type AgentPackage, checkData } from '@nexgile/agent-spec/schema'
import { type ConnectionChoices, problemsOfSaid } from '../connection-choices/index.ts'
import type { Json, JsonObject } from '../contracts/index.ts'
import { filePlaces } from '../files/index.ts'
import { CannotRun, nameOfCase } from '../interpreter/index.ts'
import { type AreaSchedule, type CallTrouble, inputOfCall, isOwnSchedule, placeOfSchedule, type ScheduleCall, troubleInWords } from '../schedules/index.ts'
import type { TriggerRow } from '../store/index.ts'
import { caseOfPlanned, checkedStart, type CheckedStart, inputOfPlanned, triggerOf } from './checked-start.ts'
import { whyNotBegins } from '../series/setting.ts'
import { packageSettings, scheduleOf, whyNotByClock } from './rows.ts'
import { type PlannedTime, plannedTimes } from './schedule.ts'

/** Times that a form shows. */
const NEXT = 5

/** `path`: the place in the setting, such as `['input', 'day']`. The words are for whoever fills in the form, and repeat no value. */
export interface ScheduleProblem {
  path: Array<string | number>
  message: string
  /** The workflow asks for it, and nobody gives it. */
  isMissing?: boolean
}
export interface ScheduleLook {
  problems: ScheduleProblem[]
  /** The next times that start, and between them those that are left out. */
  next: PlannedTime[]
  /** What the first of them begins with, and the key of its case. */
  first: { input: JsonObject; caseKey: string } | null
  /** The first two are the same case, so the second one starts nothing. */
  isSameCase: boolean
  /** What goes out when somebody calls at once. Null: it is none that calls a web address, or nothing would go out. */
  now: JsonObject | null
}

const WHY = {
  no_such_workflow: 'No active release of this area has this workflow.',
  only_by_events: 'This workflow begins only when another system tells something: nobody can write down what it brings along.',
  needs_person: 'This workflow does something in the name of a person or with the rights of a person, and nobody is there when the clock starts it.',
  needs_file: 'This workflow has to begin with a file, and the clock has none to give.',
} as const
const NO_DAY = 'No day has this time.'
const ALL_LEFT_OUT = 'Every day with this time is left out, so nothing would ever start.'
const none = (path: ScheduleProblem['path'], message: string): ScheduleLook => ({ problems: [{ path, message }], next: [], first: null, isSameCase: false, now: null })

/** `key`: of the setting. `value`: null for a schedule of the package as it is. `pkg`: null when no release of it is active. `choices`: what the area has several of under one name. */
export function lookAtSchedule(pkg: AgentPackage | null, key: string, value: AreaSchedule | null, now: Date, choices: ConnectionChoices = {}): ScheduleLook {
  const place = placeOfSchedule(key)
  const workflow = pkg && Object.hasOwn(pkg.workflows, place.workflow) ? pkg.workflows[place.workflow]! : null
  if (!pkg || !workflow) return none([], WHY.no_such_workflow)
  let settings: JsonObject = {}
  if (isOwnSchedule(key)) {
    const why = whyNotByClock(pkg, place.workflow)
    if (why) return none([], WHY[why])
  } else {
    const trigger = workflow.triggers.find(({ id }) => id === place.name)
    if (trigger?.kind !== 'schedule') return none([], 'No active release of this area has this schedule.')
    settings = packageSettings(trigger, workflow.time_zone, pkg)
  }
  const row = { id: place.id, kind: 'schedule' as const, settings, byArea: value as JsonObject | null }
  const next = plannedTimes(scheduleOf(row), now, NEXT)
  const starts = next.filter(({ leftOut }) => !leftOut)
  if (starts.length === 0) return { ...none(value?.at || next.length === 0 ? ['at'] : ['leaveOut'], next.length === 0 ? NO_DAY : ALL_LEFT_OUT), next }
  const unsafe = whyNotBegins(value?.tryAgain?.begins, workflow.safe_again)
  if (unsafe) return { ...none(['tryAgain', 'begins'], unsafe), next }
  const start = opened(pkg, place.workflow)
  if (!start) return none([], 'This version of the Runtime cannot read the workflow.')
  const wrong = problemsOfChoice(choices, pkg, place, value)
  if (wrong.length > 0) return { problems: wrong, next, first: null, isSameCase: false, now: null }
  const [first, second] = starts.slice(0, 2).map(({ at }, n) => beginning(start, row, at, n))
  if ('problems' in first!) return { problems: first.problems, next, first: null, isSameCase: false, now: null }
  const isSameCase = second !== undefined && !('problems' in second) && second.caseKey === first!.caseKey && starts[1]!.at.getTime() - starts[0]!.at.getTime() < start.keepMs
  return { problems: [], next, first: first!, isSameCase, now: null }
}

/** The same for a schedule that calls a web address: `first` is what goes out, and nothing of it has a secret. `trouble`: why its connection cannot be used now. */
export function lookAtCall(key: string, value: AreaSchedule & { call: ScheduleCall }, trouble: CallTrouble | null, now: Date): ScheduleLook {
  const row = { id: placeOfSchedule(key).id, kind: 'schedule' as const, settings: {}, byArea: value as unknown as JsonObject }
  const schedule = scheduleOf(row)
  const next = plannedTimes(schedule, now, NEXT)
  const [first] = next.filter(({ leftOut }) => !leftOut)
  if (trouble) return { ...none(['call', 'connection'], `${troubleInWords(value.call.connection, trouble).replace(' any more', '')}`), next }
  // whoever calls at once does not wait for its times
  const atOnce = inputOfCall(value.call, now, schedule.timeZone)
  if (!first) return { ...none(next.length === 0 ? ['at'] : ['leaveOut'], next.length === 0 ? NO_DAY : ALL_LEFT_OUT), next, now: atOnce }
  const unsafe = whyNotBegins(value.tryAgain?.begins, undefined)
  if (unsafe) return { ...none(['tryAgain', 'begins'], unsafe), next, now: atOnce }
  return { problems: [], next, first: { input: inputOfCall(value.call, first.at, schedule.timeZone), caseKey: caseOfPlanned(row, first.at)! }, isSameCase: false, now: atOnce }
}

const problemsOfChoice = (choices: ConnectionChoices, pkg: AgentPackage, { id, workflow }: { id: string; workflow: string }, value: Pick<AreaSchedule, 'connections'> | null): ScheduleProblem[] =>
  problemsOfSaid(choices, pkg, { part: 'workflows', id: workflow }, Object.fromEntries(Object.entries(value?.connections ?? {}).map(([name, key]) => [name, [{ path: [], key }]])), id)

/** The first thing that keeps a start from beginning a run: a value that the workflow asks for and that nobody gives, one that does not fit, or a connection that has to be chosen. */
export interface StartWrong {
  what: 'missing' | 'other' | 'choice'
  /** The value of the run, such as `customer.id`, or the connection. Null: it is about no single one. */
  field: string | null
}

/** Why this schedule would begin nothing at that time, for example because a new release asks for a value that nobody gives. Null: nothing is wrong, or it cannot be said. */
export function wrongAt(pkg: AgentPackage, row: Pick<TriggerRow, 'id' | 'kind' | 'settings' | 'byArea' | 'workflow'>, at: Date, choices: ConnectionChoices = {}): StartWrong | null {
  const [chosen] = Object.hasOwn(pkg.workflows, row.workflow) ? problemsOfChoice(choices, pkg, row, row.byArea as AreaSchedule | null) : []
  if (chosen) return { what: 'choice', field: String(chosen.path[1]) }
  const start = Object.hasOwn(pkg.workflows, row.workflow) ? opened(pkg, row.workflow) : null
  const made = start && triggerOf(start, row) ? beginning(start, row, at, 0) : null
  if (!made || !('problems' in made)) return null
  const { path: [, ...field], isMissing = false } = made.problems[0]!
  return { what: isMissing ? 'missing' : 'other', field: field.join('.') || null }
}

/** `n`: which of the starts it is. Each run has an id of its own, and a case that is named after it is a new one each time. */
function beginning(start: CheckedStart, row: Pick<TriggerRow, 'id' | 'kind' | 'settings' | 'byArea'>, at: Date, n: number): { input: JsonObject; caseKey: string } | { problems: ScheduleProblem[] } {
  const trigger = triggerOf(start, row)
  if (!trigger) return { problems: [{ path: [], message: 'No active release of this area has this schedule.' }] }
  const run: NonNullable<ExprValues['run']> = { id: `00000000-0000-7000-8000-00000000000${n}`, caseId: null, startedAt: at.toISOString(), timeZone: start.workflow.time_zone }
  const made = inputOfPlanned(trigger, row, run, at)
  if (!made.ok) return { problems: [{ path: ['input'], message: `The input cannot be made: ${made.problem.message}` }] }
  const problems = checkData(start.workflow.input, made.value)
  if (problems.length > 0) return { problems: problems.map(({ path, code, message }) => ({ path: ['input', ...path], message, isMissing: code === 'missing' })) }
  const input = made.value as JsonObject
  const files = filePlaces(start.workflow.input, input as Json)
  if (files.length > 0) return { problems: files.map(({ path }) => ({ path: ['input', ...path], message: 'is a file, and the clock has none to give' })) }
  const own = caseOfPlanned(row, at)
  if (own !== null) return { input, caseKey: own }
  const key = evaluate(trigger.key, { input, run })
  const caseKey = key.ok ? nameOfCase(key.value) : ''
  return caseKey === '' ? { problems: [{ path: isOwnSchedule(row.id.replaceAll('.', '_')) ? ['case'] : ['input'], message: 'The key of the case is empty. Give the fields that it is made of a value, or make each start a case of its own.' }] } : { input, caseKey }
}

function opened(pkg: AgentPackage, workflow: string): CheckedStart | null {
  try {
    return checkedStart(pkg, workflow)
  } catch (error) {
    if (error instanceof CannotRun) return null
    throw error
  }
}
