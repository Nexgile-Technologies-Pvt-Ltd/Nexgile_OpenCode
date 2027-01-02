/**
 * What an area says about its schedules (FLW-1, #2062), as settings `schedules.<name>`. A schedule of a package keeps its workflow, its rights and its limits:
 * the area says when it starts, on which days it does not, and with what. An area can also make schedules of its own, for a workflow that a package has.
 */
import { isHolidayPlace } from '@nexgile/agent-spec/holidays'
import { cronProblem, FieldNameSchema, IdSchema, JsonSchema, TimeZoneSchema } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import type { Json, JsonObject } from '../contracts/json.ts'
import { tryAgainSchema } from '../series/setting.ts'
import { CALL_PACKAGE, CALL_WORKFLOW, callSchema, isCallKey } from './call.ts'
import { TIME_VALUES, type TimeValue, valuesOfTime } from './time-values.ts'

/** Lines of times: 24 different ones a day need as many. */
const MOST_LINES = 24
/** Days that somebody has named: a school year has fewer. */
const MOST_DAYS = 400
export const MOST_CAUGHT_UP = 100
/** In one area. The page finds one of them by its words. */
export const MOST_SCHEDULES = 2_000

/** What is wrong with a line, or null. As in a package, and `L` is the last day of the month. */
export function timesProblem(line: string): string | null {
  const fields = line.trim().split(/ +/)
  if (fields.length === 5) fields[2] = fields[2]!.split(',').map((part) => (part === 'L' ? '31' : part)).join(',')
  return cronProblem(fields.join(' '))
}

const Times = z.string().max(200).superRefine((value, ctx) => {
  const problem = timesProblem(value)
  if (problem) ctx.addIssue({ code: 'custom', message: problem })
})

/** Not a union: that would name the mistake of one of the two at both. */
const Given = z
  .strictObject({ value: JsonSchema.optional(), time: z.enum(TIME_VALUES).optional() })
  .refine(({ value, time }) => (value === undefined) !== (time === undefined), 'has to be a fixed value, {"value": "all"}, or one of the time, {"time": "day_before"}') as unknown as z.ZodType<{ value: Json } | { time: TimeValue }>

export const scheduleSchema = z.strictObject({
  title: z.string().trim().min(1).max(200).describe('What people call it. A schedule of a package has the title of the package without this.').optional(),
  at: z.array(Times).min(1).max(MOST_LINES).describe('When it starts, in lines of five fields: minute, hour, day of the month, month, day of the week. "0 7 * * 1-5" is every working day at 07:00, and "L" as the day of the month is the last one.').optional(),
  timeZone: TimeZoneSchema.describe('The zone of these times: Europe/Berlin.').optional(),
  leaveOut: z
    .strictObject({
      holidays: z.string().refine(isHolidayPlace, 'is no place whose public holidays are known here. "de-be" is Berlin in Germany').describe('The public holidays of a country, or of one of its regions: de-be, at, fr-met.').optional(),
      days: z.array(z.iso.date()).max(MOST_DAYS).refine((days) => new Set(days).size === days.length, 'names a day twice').describe('Days of its own: 2026-12-31.').optional(),
    })
    .refine(({ holidays, days = [] }) => holidays !== undefined || days.length > 0, 'says no day')
    .describe('Days on which it does not start.')
    .optional(),
  catchUp: z
    .union([z.enum(['none', 'last']), z.strictObject({ all: z.int().min(1).max(MOST_CAUGHT_UP) })], { error: `has to be "none", "last" or {"all": 10}, with a number up to ${MOST_CAUGHT_UP}` })
    .describe('What becomes of starts that were missed because the program was off or a stop held them: none, the last one, or all of them up to a number.')
    .optional(),
  whileRunning: z.enum(['start', 'wait', 'leave_out']).describe('When the last run of the schedule still works: start all the same, wait until it is over, or leave this start out.').optional(),
  input: z.record(FieldNameSchema, Given).describe('Fields of the input: fixed values, and values of the time. The others stay as the package says.').optional(),
  connections: z.record(IdSchema, IdSchema).describe('Which of several connections of the area its runs work with, by what the package calls it: {"supplier": "south"}. Without it, the usual one.').optional(),
  tryAgain: tryAgainSchema.describe('When a run of it failed, it is tried again as a whole: how often, after which pause, and until when. Without it, as the package says.').optional(),
  case: z.enum(['workflow', 'each_time']).describe('For a schedule of the area: which starts belong to one case. As the workflow says, or each start is a case of its own.').optional(),
  call: callSchema.describe('A web address that it calls, in place of a workflow. Only for a schedule with a name such as "call__k3f9a2xy".').optional(),
}).superRefine((all, ctx) => {
  if (typeof all.catchUp === 'object' && all.whileRunning === 'leave_out') ctx.addIssue({ code: 'custom', path: ['whileRunning'], message: 'cannot be "leave_out" when all missed starts are made up for: each of them would find the one before still at work. Take "wait"' })
})
export type AreaSchedule = z.output<typeof scheduleSchema>
export type AreaSchedules = Readonly<Record<string, AreaSchedule>>

/** `refunds_refund_nightly`: the package, the workflow, and the start of its file. One of the area has a name that no file can have: `refunds_refund__k3f9a2xy`. `call__k3f9a2xy` calls a web address. */
export const SCHEDULE_KEY = /^(?:[a-z0-9-]{1,100}_[a-z0-9-]{1,100}_(?:[a-z0-9-]{1,100}|_[a-z0-9]{8})|call__[a-z0-9]{8})$/
const OWN = /_(_[a-z0-9]{8})$/

/** One that the area has made. */
export const isOwnSchedule = (key: string): boolean => OWN.test(key)
/** The start `refunds.refund.nightly` of a setting `refunds_refund_nightly`. No id of a package holds a dot or a "_". */
export function placeOfSchedule(key: string): { id: string; package: string; workflow: string; name: string } {
  const own = OWN.exec(key)?.[1]
  if (own && isCallKey(key)) return { id: CALL_PACKAGE + own.slice(1), package: CALL_PACKAGE, workflow: CALL_WORKFLOW, name: own }
  const [name, workflow] = (own ? key.slice(0, -own.length - 1) : key).split('_') as [string, string, string?]
  const last = own ?? key.split('_')[2]!
  return { id: `${name}.${workflow}.${last}`, package: name, workflow, name: last }
}
export const keyOfSchedule = (id: string): string => id.replaceAll('.', '_')

/** What one that the area has made cannot leave out, and what one of a package cannot say. */
export function problemsOfKey(key: string, schedule: AreaSchedule): Array<{ path: string[]; message: string }> {
  if (!isOwnSchedule(key)) {
    if (schedule.call) return [{ path: ['call'], message: 'cannot stand beside the workflow of a package. A schedule that calls a web address has a name such as "call__k3f9a2xy"' }]
    if (schedule.case) return [{ path: ['case'], message: 'belongs to a schedule that the area has made. One of a package has the case that the package names' }]
    return Object.keys(schedule).length === 0 ? [{ path: [], message: 'says nothing. Without a value, the schedule is as its package says' }] : []
  }
  const isCall = isCallKey(key)
  const missing = (['title', 'at', 'timeZone', ...(isCall ? (['call'] as const) : [])] as const).filter((name) => schedule[name] === undefined)
  return [
    ...missing.map((name) => ({ path: [name], message: name === 'call' ? 'is missing: this name belongs to a schedule that calls a web address' : 'is missing: a schedule that the area makes needs a title, its times and their zone' })),
    ...(isCall ? (['input', 'connections', 'case'] as const).filter((name) => schedule[name] !== undefined).map((name) => ({ path: [name], message: 'belongs to a workflow, and this schedule calls a web address' })) : []),
    ...(!isCall && schedule.call ? [{ path: ['call'], message: 'cannot stand beside a workflow. A schedule that calls a web address has a name such as "call__k3f9a2xy"' }] : []),
  ]
}

/** The input of one start: what the package makes of it, and the fields of the area on top. */
export function inputOfSchedule(made: Json, own: AreaSchedule['input'], at: Date, timeZone: string): Json {
  if (!own) return made
  const values = valuesOfTime(at, timeZone)
  const fields = Object.entries(own).map(([name, given]): [string, Json] => [name, 'time' in given ? values[given.time] : (given.value as Json)])
  return { ...(made as JsonObject | null), ...Object.fromEntries(fields) }
}
