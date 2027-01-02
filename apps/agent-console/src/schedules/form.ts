/** What a person writes for a schedule, and the setting `schedules.<name>` that becomes of it (docs/agents/schedules.md). */
import type { ObjectData } from '@nexgile/agent-spec/schema'
import type { Answer } from '../api/client.ts'
import type { Chosen, FormChoices } from '../choices/chosen.ts'
import { fieldOfChoice, problemsOfChosen } from '../choices/later.ts'
import type { TextKey } from '../i18n/index.ts'
import { type Draft, inputOf, missingIn, needs, takesFiles } from '../starts/input.ts'
import { wholeNumberOf } from '../ui/whole-number.ts'
import { type AroundCall, type CallDraft, callDraftOf, type CallValue, callValueOf, emptyCall, placeOfCall, readCall, wholeCall } from './call.ts'
import { readTries, type SafeAgain, type TriesDraft, triesDraft, type TryAgain, wholeTries } from './tries.ts'
import { linesOf, USUAL_WHEN, type When, whenOf, type WhenProblem } from './when.ts'

export type OneSchedule = Answer<'schedules.get'>
export type Schedule = OneSchedule['schedule']
export type Choices = Answer<'schedules.choices'>
export type Workflow = Choices['workflows'][number]
export type TimeValue = Choices['timeValues'][number]['id']
type FieldSchema = ObjectData['properties'][string]

/** Where a field of the input comes from. `package`: its file says it. `empty`: it is left out. */
export type Source = 'package' | 'empty' | 'value' | 'time'
export interface FieldDraft {
  from: Source
  value: Draft | undefined
  time: TimeValue
}

export interface ScheduleDraft {
  /** `package/workflow`, for a new one. */
  workflow: string
  /** What it calls, in place of a workflow. Null: it starts one. */
  call: CallDraft | null
  title: string
  when: When
  timeZone: string
  isHolidays: boolean
  /** `de-be`, or nothing. */
  place: string
  isDays: boolean
  /** `2026-12-31` */
  days: readonly string[]
  catchUp: 'none' | 'last' | 'all'
  /** With `all`: so many at most. */
  most: string
  whileRunning: 'start' | 'wait' | 'leave_out'
  tries: TriesDraft
  fields: Readonly<Record<string, FieldDraft>>
  /** Only what the schedule says itself: for every other name the usual connection holds. */
  connections: Chosen
  eachTime: boolean
}

/** As the settings file writes it, and every field of it can be left out for a schedule of a package. */
export interface ScheduleValue {
  title?: string
  at?: string[]
  timeZone?: string
  leaveOut?: { holidays?: string; days?: string[] }
  catchUp?: 'none' | 'last' | { all: number }
  whileRunning?: 'start' | 'wait' | 'leave_out'
  tryAgain?: TryAgain
  input?: Record<string, { value: unknown } | { time: TimeValue }>
  connections?: Record<string, string>
  case?: 'each_time'
  call?: CallValue
}

export const MOST_CAUGHT_UP = 100
/** With the values that the page has drawn (`docs/gaps/FLW-1.webp`): a new one makes up for one start, and does not begin while the last one works. */
export const emptyDraft = (timeZone: string, workflow = ''): ScheduleDraft => ({
  workflow, call: null, title: '', when: USUAL_WHEN, timeZone, isHolidays: false, place: '', isDays: false, days: [], catchUp: 'last', most: '10', whileRunning: 'leave_out', tries: triesDraft(null), fields: {}, connections: {}, eachTime: false,
})
/** One that calls a web address. With only one connection, it is that one. */
export const emptyCallDraft = ({ timeZone, connections, mayChangeOutside }: Pick<Choices, 'timeZone' | 'connections' | 'mayChangeOutside'>): ScheduleDraft => {
  const usable = connections.filter(({ trouble }) => trouble === null)
  const call = emptyCall(usable.length === 1 ? usable[0]!.name : '')
  return { ...emptyDraft(timeZone), call: mayChangeOutside ? call : { ...call, method: 'GET' } }
}

/** What is saved, as a form. `input`: the fields of the workflow. */
export function draftOf({ schedule, ofPackage, setting }: Pick<OneSchedule, 'schedule' | 'ofPackage' | 'setting'>, input: ObjectData): ScheduleDraft {
  const { at, timeZone, leaveOut, catchUp, whileRunning, tryAgain, title, package: name, workflow } = schedule
  const value = (setting?.value ?? {}) as ScheduleValue
  const days = leaveOut?.days ?? []
  return {
    workflow: `${name}/${workflow}`, call: schedule.call ? callDraftOf(callValueOf(value, schedule.call)) : null, title: title ?? '', when: whenOf(at), timeZone, isHolidays: leaveOut?.holidays !== undefined, place: leaveOut?.holidays ?? '', isDays: days.length > 0, days,
    catchUp: typeof catchUp === 'object' ? 'all' : catchUp, most: typeof catchUp === 'object' ? String(catchUp.all) : '10', whileRunning, tries: triesDraft(tryAgain), eachTime: value.case === 'each_time', connections: value.connections ?? {},
    fields: Object.fromEntries(Object.entries(value.input ?? {}).map(([field, given]) => [field, 'time' in given ? { from: 'time' as const, value: undefined, time: given.time } : { time: 'day' as const, from: 'value' as const, value: writtenOf(input.properties[field], given.value) }])),
  }
}

/** A field that nobody has said anything about. One that the workflow needs waits for a value. */
export const fieldDraft = (name: string, input: ObjectData, ofPackage: OneSchedule['ofPackage']): FieldDraft => ({ from: ofPackage && Object.hasOwn(ofPackage.input, name) ? 'package' : needs(input, name) && canWrite(input.properties[name]!) ? 'value' : 'empty', value: undefined, time: 'day' })
/** Nobody writes the number of a file down, and the clock has none to give. */
export const canWrite = (schema: FieldSchema): boolean => !takesFiles(schema)

/** A value that is saved, as somebody would write it into the form. */
function writtenOf(schema: FieldSchema | undefined, value: unknown): Draft | undefined {
  if (value === null || value === undefined) return undefined
  if (Array.isArray(value)) return value.map((one) => writtenOf(schema?.type === 'array' ? schema.items : undefined, one))
  if (typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, writtenOf(schema?.type === 'object' ? schema.properties[name] : undefined, one)]))
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  // the field of the browser shows a moment in the time of the person, without a zone
  if (typeof value === 'string' && schema?.type === 'string' && schema.format === 'date-time' && !Number.isNaN(Date.parse(value))) return localOf(new Date(value))
  return String(value)
}
const localOf = (at: Date): string => new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)

/** What is wrong, by its place: `when`, `timeZone`, `title`, `workflow`, `leaveOut`, `days`, `catchUp`, `whileRunning`, `case`, `tryAgain.notAfter`, `connections.supplier`, and `input.order` for a field. */
export type Problems = ReadonlyMap<string, TextKey>

const OF_WHEN: Record<WhenProblem, TextKey> = { times: 'schedules.form.times.missing', days: 'schedules.form.days.missing', minute: 'schedules.form.minute.wrong', hours: 'schedules.form.hours.wrong', text: 'schedules.form.text.missing' }

export interface Read {
  /** What is saved. Null: it says nothing else than the package, so there is nothing to keep. */
  value: ScheduleValue | null
  /** What the form can say by itself. With one of them, nothing is saved. */
  problems: Problems
  /** Its times, also when the package says the same. */
  lines: string[]
}

const NO_CALLS: AroundCall = { connections: [], times: [], mayChangeOutside: false }
/** `ofPackage`: null for one of the area. `safe`: what the package says about doing its workflow again. `around`: for one that calls an address. `choices`: what its workflow has to choose. A field with a problem is left out of `value`, so the next starts can be shown while somebody still writes. */
export function read(draft: ScheduleDraft, input: ObjectData, ofPackage: OneSchedule['ofPackage'], safe: SafeAgain = null, around: AroundCall = NO_CALLS, choices: readonly FormChoices[] = []): Read {
  const problems = new Map<string, TextKey>()
  const isOwn = ofPackage === null
  const title = draft.title.trim()
  if (isOwn && !draft.call && draft.workflow === '') problems.set('workflow', 'schedules.form.workflow.missing')
  if (isOwn && title === '') problems.set('title', 'schedules.form.title.missing')
  const when = linesOf(draft.when)
  if ('problem' in when) problems.set('when', OF_WHEN[when.problem])
  const lines = 'lines' in when ? when.lines : []
  if (draft.isHolidays && draft.place === '') problems.set('leaveOut', 'schedules.form.place.missing')
  if (draft.isDays && draft.days.length === 0) problems.set('days', 'schedules.form.ownDays.missing')
  const most = wholeNumberOf(draft.most) ?? 0
  const isMost = most >= 1 && most <= MOST_CAUGHT_UP
  if (draft.catchUp === 'all' && !isMost) problems.set('catchUp', 'schedules.form.most.wrong')
  if (draft.catchUp === 'all' && draft.whileRunning === 'leave_out') problems.set('whileRunning', 'schedules.form.all.leavesOut')
  const { value: tryAgain, problems: ofTries } = readTries(draft.tries, safe, ofPackage?.tryAgain ?? null)
  for (const [place, text] of ofTries) problems.set(place, text)
  const { fields, problems: ofFields } = fieldsOf(draft, input, ofPackage)
  for (const [place, text] of ofFields) problems.set(`input.${place}`, text)
  const call = draft.call && readCall(draft.call, around)
  for (const [place, text] of call?.problems ?? []) problems.set(place, text)
  for (const [name, text] of problemsOfChosen(choices, draft.connections)) problems.set(fieldOfChoice(name), text)
  const catchUp = draft.catchUp === 'all' ? { all: isMost ? most : 1 } : draft.catchUp
  const leaveOut = { ...(draft.isHolidays && draft.place !== '' && { holidays: draft.place }), ...(draft.isDays && draft.days.length > 0 && { days: draft.days.toSorted() }) }
  const value: ScheduleValue = {
    ...((isOwn || (title !== '' && title !== ofPackage.title)) && { title }),
    ...((isOwn || JSON.stringify(lines) !== JSON.stringify(linesAsWritten(ofPackage.at))) && { at: lines }),
    ...((isOwn || draft.timeZone !== ofPackage.timeZone) && { timeZone: draft.timeZone }),
    ...(Object.keys(leaveOut).length > 0 && { leaveOut }),
    ...((isOwn || catchUp !== ofPackage.catchUp) && { catchUp }),
    ...((isOwn || draft.whileRunning !== 'start') && { whileRunning: draft.whileRunning }),
    ...(tryAgain && { tryAgain }),
    ...(Object.keys(fields).length > 0 && { input: fields }),
    ...(Object.keys(draft.connections).length > 0 && { connections: draft.connections }),
    ...(isOwn && !call && draft.eachTime && { case: 'each_time' as const }),
    ...(call && { call: call.value }),
  }
  return { value: Object.keys(value).length === 0 ? null : value, problems, lines }
}

/** The lines of a package as this form would write them: `0 7 * * MON-FRI` and `0 7 * * 1-5` are the same time. */
function linesAsWritten(lines: readonly string[]): readonly string[] {
  const read = linesOf(whenOf(lines))
  return 'lines' in read ? read.lines : lines
}

/** What the fields hold, and which of them have nothing that can be read. */
function fieldsOf({ fields }: ScheduleDraft, input: ObjectData, ofPackage: OneSchedule['ofPackage']): { fields: NonNullable<ScheduleValue['input']>; problems: Problems } {
  const found: NonNullable<ScheduleValue['input']> = {}
  const problems = new Map<string, TextKey>()
  for (const [name, schema] of Object.entries(input.properties)) {
    const { from, value: draft, time } = fields[name] ?? fieldDraft(name, input, ofPackage)
    if (from === 'package' || from === 'empty') continue
    if (from === 'time') {
      found[name] = { time }
      continue
    }
    const written = inputOf({ ...input, properties: { [name]: schema }, required: [name] }, { [name]: draft })
    for (const place of written.unclear) problems.set(place, 'inbox.field.unclear')
    if (written.unclear.length > 0) continue
    const value = written.input[name]
    for (const place of missingIn(schema, value, name)) problems.set(place, 'starts.field.missing')
    if (value !== undefined) found[name] = { value }
  }
  return { fields: found, problems }
}

/** The place in the form of a field that the Runtime names: `value.at.0`, `input.order`. */
export function placeOf(field: string): string {
  const [first = '', ...rest] = field.replace(/^value\.?/, '').split('.')
  if (first === 'at') return 'when'
  if (first === 'call') return placeOfCall(rest)
  // one that failed at `errors.0` is said at the group
  if (first === 'tryAgain') return ['tryAgain', rest[0] ?? 'times'].join('.')
  if (first === 'leaveOut') return rest[0] === 'days' ? 'days' : 'leaveOut'
  // `input.order.value` is the field `order`, and `input.papers.value.0` its first row
  if (first === 'input') return ['input', rest[0], ...rest.slice(1).filter((part, at) => at > 0 || (part !== 'value' && part !== 'time'))].filter(Boolean).join('.')
  if (first === 'connections' && rest[0] !== undefined) return fieldOfChoice(rest[0])
  return first === '' ? 'workflow' : first
}

/** Whether both drafts would keep the same. */
export const isSame = (a: ScheduleDraft, b: ScheduleDraft): boolean => JSON.stringify(whole(a)) === JSON.stringify(whole(b))
const whole = ({ when, tries, fields, call, connections, place, days, isHolidays, isDays, most, ...draft }: ScheduleDraft): unknown => {
  const lines = linesOf(when)
  return {
    ...draft, call: call && wholeCall(call), title: draft.title.trim(), when: 'lines' in lines ? lines.lines : when, tries: wholeTries(tries), place: isHolidays && place, days: isDays && days.toSorted(), most: draft.catchUp === 'all' && most.trim(),
    connections: Object.entries(connections).toSorted(([a], [b]) => (a < b ? -1 : 1)),
    fields: Object.entries(fields).filter(([, { from }]) => from === 'value' || from === 'time').map(([name, { from, value, time }]) => [name, from === 'time' ? time : (value ?? '')]).sort(([a], [b]) => (String(a) < String(b) ? -1 : 1)),
  }
}

/** Fields whose value can go with the time of a start: texts and days. A choice, a file and an amount cannot. */
export const takesTime = (schema: FieldSchema): boolean => schema.type === 'string' && !schema.enum && canWrite(schema) && (schema.format === undefined || schema.format === 'date' || schema.format === 'date-time')
/** The values that fit there: a field for a day takes no month. */
export const timesFor = (schema: FieldSchema, all: Choices['timeValues']): Choices['timeValues'] =>
  schema.type === 'string' && (schema.format === 'date' || schema.format === 'date-time') ? all.filter(({ now }) => (schema.format === 'date' ? /^\d{4}-\d\d-\d\d$/ : /T.*Z$/).test(now)) : all
