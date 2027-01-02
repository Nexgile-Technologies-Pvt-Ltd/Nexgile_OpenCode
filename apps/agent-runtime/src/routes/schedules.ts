/**
 * The schedules of an area (FLW-1, #2062): what the clock starts and when, what became of each time, and the buttons Pause, Go on and Start now. The times
 * and the input of a schedule are a setting of the area, `schedules.<name>`: `settings.set` changes them. docs/agents/schedules.md is the page.
 */
import type { Json } from '@nexgile/agent-runtime/contracts'
import { CALL_METHODS, changes, holidayCalendars, isOwnSchedule, nameOfPlace, type AreaSchedule, problemsOfKey, SCHEDULE_KEY, scheduleSchema, TIME_VALUES, USUAL_FAILED, USUAL_WITHIN, valuesOfTime, whyNoCall } from '@nexgile/agent-runtime/schedules'
import type { ScheduleActor, ScheduleChange, ScheduleToSee } from '@nexgile/agent-runtime/triggers'
import { getArea, getSettingProposal, pageOf, ROLES, type ScheduleStartToSee } from '@nexgile/agent-runtime/store'
import { lookedFor } from '@nexgile/agent-spec/signs'
import { z } from 'zod'
import { hasFeature } from '../features.ts'
import { actorOf, type Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { BudgetStop, byName, Cursor, cursorOf, Id, NamePlace, placeOfName, Search, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { realSystems } from '../real-systems.ts'
import { rolesOf } from '../runs/may-see.ts'
import type { Runtime } from '../runtime.ts'
import { readValue } from '../settings.ts'
import { Setting, settingsToSee } from './area-settings.ts'
import { FormChoices, withChoices } from './connection-choices.ts'
import { ChangedBy, namesIn } from './people.ts'
import { idempotencyKey, refusedStart } from './starts.ts'
import { SafeAgain, Series, seriesToSee, TryAgain } from './tries.ts'

const AREA = '/api/v1/areas/:area'
const PAGE = 200
/** Whoever has only a role that a package names sees no schedule: none is open to them. */
const READS = { kind: 'roles', roles: ROLES } as const
const ACTS = { kind: 'roles', roles: ['operator', 'administrator'] } as const

const STATES = ['on', 'paused', 'stopped', 'gone', 'no_connection'] as const
const Holiday = z.object({ en: z.string(), de: z.string() })
const Start = z.object({
  id: Id,
  /** The time for which it was planned. For a start by a person, the moment when they pressed the button. */
  plannedAt: Time,
  at: Time,
  /** `joined`: the case had a run already. `left_out`: the last run was still at work. `missed`: nobody was there to start it in time. `refused`: the start was not possible. */
  outcome: z.enum(['started', 'joined', 'left_out', 'missed', 'refused']),
  /** `running` or `waits` of `left_out`, `late` or `too_many` of `missed`, and the reason of a refusal, as `runs.start` has it. */
  why: z.string().nullable(),
  /** Of `missed`: so many times in a row, and `plannedAt` is the last of them. */
  times: z.int(),
  /** Whoever pressed the button. Null: the clock. */
  by: ChangedBy.nullable(),
  /** It began much later than it was planned, for example because the program was off. */
  isLate: z.boolean(),
  run: z.object({ id: Id, state: z.enum(['queued', 'running', 'waiting', 'paused', 'done', 'failed', 'canceled', 'overdue']), startedAt: Time.nullable(), endedAt: Time.nullable(), /** Why it failed, as a word. */ error: z.string().nullable(), /** So many runs it has started itself, such as one for each entry of a list. */ made: z.int() }).nullable(),
})

const CatchUp = z.union([z.enum(['none', 'last']), z.object({ all: z.int() })])

const Schedule = z.object({
  /** The start, as in the lists of runs: `refunds.refund.nightly`. */
  id: z.string(),
  /** `schedules.<name>` is its setting. */
  name: z.string(),
  title: z.string().nullable(),
  /** The area has made it. The others come with a package, and the area can change their times. */
  isOwn: z.boolean(),
  /** The area says something else than the package. */
  isChanged: z.boolean(),
  package: z.string(),
  packageTitle: z.string().nullable(),
  /** Of the active release. */
  version: z.string().nullable(),
  workflow: z.string(),
  workflowTitle: z.string().nullable(),
  /** The web address that it calls, in place of a workflow of a package. Its headers and what it sends stand in its setting, for whoever can change it. */
  call: z.object({
    connection: z.string(), method: z.enum(CALL_METHODS), path: z.string(),
    /** The statuses of a good answer, and the words that have to be in it. */
    expects: z.object({ from: z.int(), to: z.int(), contains: z.string().nullable() }),
    /** Seconds. */
    within: z.int(),
    /** The service can get the same call twice, so one without a clear answer goes again by itself. */
    sameTwice: z.boolean(),
    /** The operators hear of it after so many calls that went wrong one after the other (0: never), and when one took longer than so many seconds. */
    tell: z.object({ failed: z.int(), slowerThan: z.int().nullable() }),
    /** Why its connection cannot be called now, whatever its state is. Null: it can. */
    trouble: z.enum(['gone', 'other_kind', 'of_people', 'in_message']).nullable(),
  }).nullable(),
  /** Its times, in lines of five fields: minute, hour, day of the month, month, day of the week. `L` is the last day of the month. */
  at: z.array(z.string()),
  timeZone: z.string(),
  leaveOut: z.object({ holidays: z.string().optional(), /** What the place of these holidays is called: "Germany, Berlin". */ place: Holiday.optional(), days: z.array(z.string()).optional() }).nullable(),
  /** What becomes of times that nobody started because the program was off or a stop held them. */
  catchUp: CatchUp,
  /** When the last run works still. */
  whileRunning: z.enum(['start', 'wait', 'leave_out']),
  /** How often a run of it that failed is tried again as a whole. Null: never. */
  tryAgain: TryAgain.nullable(),
  safeAgain: SafeAgain.nullable(),
  /** Which of several connections its runs work with, where the area says it: `{ supplier: "south" }`. Null: the usual ones. */
  connections: z.record(z.string(), z.string()).nullable(),
  /** `stopped`: a stop holds it. `gone`: no active release has its workflow any more. `no_connection`: what it calls is not there any more, or cannot be called. */
  state: z.enum(STATES),
  paused: z.object({ at: Time, by: ChangedBy }).nullable(),
  /** Over while a stop holds it. Null: it is paused or gone, or no day has its time. */
  nextAt: Time.nullable(),
  /** The times that have come since it was paused or stopped. */
  missed: z.object({ times: z.int(), last: Time }).nullable(),
  /** Why its next time would begin nothing, for example because a new release asks for a value that nobody gives. `field`: the value of the run. Null: nothing is wrong. */
  wrong: z.object({ what: z.enum(['missing', 'other', 'choice']), field: z.string().nullable() }).nullable(),
  /** What became of its last time. Null: nothing yet, or it was before the area had this part. `series`: its run with all of its tries. Null: it is not tried again when it fails. */
  last: Start.extend({ series: Series.nullable() }).nullable(),
  /** When the clock last started a run. */
  lastAt: Time.nullable(),
  /** Of an area for tests: the connections through which its runs can change something outside, and that the settings do not call ones for tests. Empty: there are none, or the area is one for real work. */
  realSystems: z.array(z.string()),
})

const Planned = z.object({ at: Time, /** Null: it starts. */ leftOut: z.object({ /** Null: a day that the schedule names itself. */ holiday: Holiday.nullable() }).nullable() })

const idOf = (caller: Caller): ScheduleActor => actorOf(caller)

async function whoOf(runtime: Runtime, area: string, ids: ReadonlyArray<string | null>): Promise<(id: string) => z.input<typeof ChangedBy>> {
  const names = await namesIn(runtime, area, ids.filter((id) => id !== null && !id.startsWith('key:')) as string[])
  return (id) => ({ id, name: names.get(id) ?? null })
}

const LATE_MS = 60_000
const startToSee = ({ run, runId, by, ...start }: ScheduleStartToSee, who: Awaited<ReturnType<typeof whoOf>>): z.input<typeof Start> => ({
  ...start, by: by === null ? null : who(by), isLate: start.outcome === 'started' && start.at.getTime() - start.plannedAt.getTime() > LATE_MS,
  run: run && { id: runId!, state: run.state, startedAt: run.startedAt, endedAt: run.endedAt, error: run.error?.code ?? null, made: run.made },
})

function callToSee({ calls, trouble }: NonNullable<ScheduleToSee['call']>): z.input<typeof Schedule>['call'] {
  const { connection, method, path, expects, sameTwice, tell } = calls
  return {
    connection, method, path, expects: { from: expects?.from ?? 200, to: expects?.to ?? 299, contains: expects?.contains ?? null }, within: calls.within ?? USUAL_WITHIN, sameTwice: sameTwice !== undefined,
    tell: { failed: tell?.failed ?? USUAL_FAILED, slowerThan: tell?.slowerThan ?? null }, trouble,
  }
}
type SeriesSeen = z.input<typeof Series>
/** The last runs of these schedules with their tries, by the first run: one that failed may have gone well at the third try. */
async function lastTries(runtime: Runtime, area: string, all: readonly ScheduleToSee[]): Promise<ReadonlyMap<string, SeriesSeen>> {
  const series = await runtime.schedules.triesOf(area, all.flatMap(({ last }) => last?.runId ?? []))
  return new Map((await seriesToSee(runtime, area, series)).map((one) => [one.id, one]))
}
function toSee({ pausedAt, pausedBy, last, leaveOut, call, atOnce: _, ofPackage: __, ...schedule }: ScheduleToSee, who: Awaited<ReturnType<typeof whoOf>>, tries: ReadonlyMap<string, SeriesSeen>, realSystems: string[]): z.input<typeof Schedule> {
  return { ...schedule, realSystems, call: call && callToSee(call), leaveOut: leaveOut && { ...(leaveOut.holidays !== undefined && { holidays: leaveOut.holidays, place: nameOfPlace(leaveOut.holidays) }), ...(leaveOut.days && { days: [...leaveOut.days] }) }, paused: pausedAt && { at: pausedAt, by: who(pausedBy ?? '') }, last: last && { ...startToSee(last, who), series: tries.get(last.runId ?? '') ?? null } }
}

/** Of each, in the same order. */
const realOnes = (runtime: Runtime, area: string, all: readonly ScheduleToSee[]): Promise<string[][]> =>
  realSystems(runtime, area, all.map(({ call, connections, ...one }) => (!call ? { ...one, chosen: connections } : { connection: changes(call.calls.method) ? call.calls.connection : null })))

const peopleIn = (all: readonly ScheduleToSee[]): Array<string | null> => all.flatMap(({ pausedBy, last }) => [pausedBy, last?.by ?? null])
const notThere = (): HttpError => new HttpError('not_found', 'There is no such schedule in this area.')

/** Whether this caller can change the times of schedules on a page. */
export function mayChange({ settings, settingsDesk }: Runtime, area: string, caller: Caller): boolean {
  return hasFeature(settings, area, 'settings') && caller.kind === 'person' && rolesOf(caller, area).has('administrator') && !settingsDesk.one(area, OF_A_NEW_ONE).isLocked
}
/** What the settings file says about new schedules: by its own words for one that it does not name. */
const OF_A_NEW_ONE = 'schedules.a_a__aaaaaaaa'

const text = (word: string | null): string => lookedFor(word ?? '')
function fits({ title, workflowTitle, packageTitle, workflow, package: name, call }: ScheduleToSee, search: string): boolean {
  const all = (call ? [title, call.calls.method, call.calls.path, call.calls.connection] : [title, workflowTitle, packageTitle, workflow, name]).map(text).join('\n')
  return lookedFor(search).split(/\s+/).every((word) => all.includes(word))
}
const nameToSort = ({ title, workflowTitle, workflow }: ScheduleToSee): string => title ?? workflowTitle ?? workflow

async function changed(runtime: Runtime, area: string, change: ScheduleChange): Promise<z.input<typeof Schedule>> {
  if (change.kind === 'not_there') throw notThere()
  if (change.kind === 'gone') throw new HttpError('conflict', 'No active release has the workflow of this schedule any more, so the clock does not start it.', { reason: 'gone' })
  return toSee(change.schedule, await whoOf(runtime, area, peopleIn([change.schedule])), await lastTries(runtime, area, [change.schedule]), (await realOnes(runtime, area, [change.schedule]))[0]!)
}

const params = z.object({ area: z.string(), /** As `schedules.list` has it. */ schedule: Id })
export const RunStarted = z.object({ runId: Id, /** False: the case has this run already, and nothing was started. */ isNew: z.boolean(), waitsFor: BudgetStop.optional() })
const zoneOf = async ({ store }: Runtime, area: string): Promise<string> => (await store.inArea(area, getArea))!.timeZone

export const scheduleRoutes = [
  route({
    id: 'schedules.list',
    method: 'GET',
    path: `${AREA}/schedules`,
    feature: 'schedules',
    who: READS,
    summary: 'What the clock starts in the area, those of its packages and those that the area has made, by their titles: when each one starts next, what became of its last time, and whether it is paused or stopped.',
    query: z.object({
      /** Words of the title, of the workflow or of the package. */
      search: Search.optional(),
      state: z.enum(STATES).optional(),
      /** `next` of the page before. */
      after: NamePlace.optional(),
      limit: z.coerce.number().int().min(1).max(PAGE).default(50),
    }),
    answer: z.object({
      timeZone: z.string(),
      schedules: z.array(Schedule),
      next: z.string().nullable(),
      /** Of the whole area, whatever was looked for. */
      count: z.int(),
      paused: z.int(),
      /** You can change times here, and make new schedules. */
      mayChange: z.boolean(),
      /** You can pause a schedule, let it go on and start it now. */
      mayAct: z.boolean(),
    }),
    async handle({ runtime, area, caller, query: { search, state, after, limit } }) {
      const all = await runtime.schedules.list(area)
      // it goes on behind the place of the last one that somebody has seen, also when that one is paused, is called something else or is gone since then
      const { page, last } = pageOf(byName(all, nameToSort, after).filter((one) => (state === undefined || one.state === state) && (search === undefined || fits(one, search))), limit)
      const [who, tries, real] = await Promise.all([whoOf(runtime, area, peopleIn(page)), lastTries(runtime, area, page), realOnes(runtime, area, page)])
      const roles = rolesOf(caller, area)
      return {
        timeZone: await zoneOf(runtime, area), schedules: page.map((one, at) => toSee(one, who, tries, real[at]!)), next: last ? placeOfName(last, nameToSort(last)) : null, count: all.length, paused: all.filter((one) => one.state === 'paused').length,
        mayChange: mayChange(runtime, area, caller), mayAct: ACTS.roles.some((role) => roles.has(role)),
      }
    },
  }),
  route({
    id: 'schedules.choices',
    method: 'GET',
    path: `${AREA}/schedules/choices`,
    feature: 'schedules',
    who: { kind: 'roles', roles: ['administrator'] },
    summary: 'What a form for a schedule offers: the workflows of the active releases with their inputs, the countries and regions whose public holidays can be left out, and the values that go with the time of a start.',
    answer: z.object({
      timeZone: z.string(),
      workflows: z.array(z.object({
        package: z.string(), packageTitle: z.string(), version: z.string(), workflow: z.string(), title: z.string(), description: z.string().nullable(), timeZone: z.string(),
        /** As its file has it: docs/agents/package-format.md. */
        input: z.record(z.string(), z.unknown()),
        /** Where the area has several connections under one name: what the schedule can say, as `connections: { supplier: "south" }` of its value. */
        connections: z.array(FormChoices),
        safeAgain: SafeAgain.nullable(),
        /** Why the clock cannot start it: it begins only by events, or it acts in the name of a person. Null: it can. */
        whyNot: z.enum(['only_by_events', 'needs_person', 'needs_file']).nullable(),
      })),
      calendars: z.array(z.object({ id: z.string(), en: z.string(), de: z.string(), /** One of them has to be chosen. Empty: the days are the same in all of the country. */ regions: z.array(z.object({ id: z.string(), en: z.string(), de: z.string() })) })),
      /** Each with what it would be now. */
      timeValues: z.array(z.object({ id: z.enum(TIME_VALUES), now: z.string() })),
      /** What a schedule can call by itself, in place of a workflow: the connections of the area for services over HTTP. `trouble`: why one cannot be called, as `schedules.get` has it. */
      connections: z.array(z.object({ name: z.string(), address: z.string(), trouble: z.enum(['of_people', 'in_message']).nullable() })),
      /** You can make calls that change something in another system: you have a role that `callMakers` names. */
      mayChangeOutside: z.boolean(),
      /** Those roles. */
      callMakers: z.array(z.string()),
      /** A second administrator has to agree to a new one. */
      twoPeople: z.boolean(),
    }),
    async handle({ runtime, area, caller }) {
      const timeZone = await zoneOf(runtime, area)
      const now = valuesOfTime(runtime.clock.now(), timeZone)
      await runtime.areaSettings.look()
      const callMakers = [...runtime.areaSettings.of(area, 'callMakers')]
      const connections = Object.values(runtime.areaSettings.of(area, 'connections')).filter(({ kind }) => kind === 'http').map((one) => ({ name: one.name, address: String(one.settings.url), trouble: whyNoCall(one) as 'of_people' | 'in_message' | null }))
      return { connections: connections.toSorted((a, b) => (a.name < b.name ? -1 : 1)), mayChangeOutside: [...rolesOf(caller, area)].some((role) => callMakers.includes(role)), callMakers, timeZone, workflows: await withChoices(runtime, caller, area, await runtime.schedules.workflows(area)), calendars: holidayCalendars(), timeValues: TIME_VALUES.map((id) => ({ id, now: now[id] })), twoPeople: runtime.settingsDesk.one(area, OF_A_NEW_ONE).second !== 'never' }
    },
  }),
  route({
    id: 'schedules.look',
    method: 'POST',
    path: `${AREA}/schedules/look`,
    feature: 'schedules',
    who: { kind: 'roles', roles: ['administrator'] },
    summary: 'What would come of a schedule before somebody saves it: its next five starts with the days between them that are left out, what the first one begins with, and what is wrong. It changes nothing.',
    body: z.strictObject({
      /** Of the setting: `refunds_refund_nightly`, or a new one such as `refunds_refund__k3f9a2xy`. */
      name: z.string().max(220).regex(SCHEDULE_KEY, 'is no name of a schedule'),
      /** As `settings.set` takes it. Null: as the package says. */
      value: z.unknown(),
    }),
    answer: z.object({
      /** What `settings.set` would refuse, by the place in the value. The words repeat no value. */
      problems: z.array(z.object({ field: z.string(), message: z.string() })),
      next: z.array(Planned),
      first: z.object({ input: z.record(z.string(), z.unknown()), /** The key of its case. */ caseKey: z.string() }).nullable(),
      /** The first two starts belong to one case, so the second one begins nothing. */
      isSameCase: z.boolean(),
      /** What `schedules.try_call` sends at this moment. Null: it is none that calls a web address, or something is wrong with it. */
      now: z.record(z.string(), z.unknown()).nullable(),
    }),
    async handle({ runtime, area, body: { name, value = null } }) {
      const say = (problems: ReadonlyArray<{ path: ReadonlyArray<string | number>; message: string }>) => problems.map(({ path, message }) => ({ field: path.join('.'), message }))
      const reading = value === null ? null : readValue<AreaSchedule>(scheduleSchema, value as Json)
      if (reading && !reading.ok) return { problems: say(reading.problems), next: [], first: null, isSameCase: false, now: null }
      const missing = reading ? problemsOfKey(name, reading.value) : isOwnSchedule(name) ? [{ path: [], message: 'is missing' }] : []
      if (missing.length > 0) return { problems: say(missing), next: [], first: null, isSameCase: false, now: null }
      const { problems, next, first, isSameCase, now } = await runtime.schedules.look(area, name, reading?.value ?? null)
      return { problems: say(problems), next: next.map(({ at, leftOut }) => ({ at, leftOut: leftOut && { holiday: leftOut === 'own_day' ? null : leftOut.holiday } })), first, isSameCase, now }
    },
  }),
  route({
    id: 'schedules.get',
    method: 'GET',
    path: `${AREA}/schedules/:schedule`,
    feature: 'schedules',
    who: READS,
    summary: 'One schedule, and what the area says about it.',
    params,
    answer: z.object({
      timeZone: z.string(),
      schedule: Schedule,
      /** What its package says, whatever the area has made of it. Null: the area has made it, or no active release has it. */
      ofPackage: z.object({ title: z.string().nullable(), at: z.array(z.string()), timeZone: z.string(), catchUp: CatchUp, tryAgain: TryAgain.nullable(), /** As its file has it, with its expressions. */ input: z.record(z.string(), z.unknown()) }).nullable(),
      /** Its setting, as `settings.list` has it, for whoever can change it. Null for everybody else. */
      setting: Setting.nullable(),
      /** The change that waits for another administrator. Null: none does. */
      waits: z.object({ by: ChangedBy, at: Time, reason: z.string() }).nullable(),
      mayChange: z.boolean(),
      mayAct: z.boolean(),
    }),
    async handle({ runtime, area, caller, params: { schedule: id } }) {
      const { areaSettings, settings, settingsDesk, schedules, store } = runtime
      // another copy of the Runtime may have changed it a moment ago
      await areaSettings.look()
      const schedule = await schedules.one(area, id)
      if (!schedule) throw notThere()
      const name = `schedules.${schedule.name}`
      const waits = await store.inArea(area, (tx) => getSettingProposal(tx, { waitsFor: name }), 'schedules.proposal')
      const roles = rolesOf(caller, area)
      const who = await whoOf(runtime, area, [...peopleIn([schedule]), waits?.by ?? null])
      const isForThem = hasFeature(settings, area, 'settings') && roles.has('administrator')
      return {
        timeZone: await zoneOf(runtime, area), schedule: toSee(schedule, who, await lastTries(runtime, area, [schedule]), (await realOnes(runtime, area, [schedule]))[0]!), ofPackage: schedule.ofPackage,
        setting: isForThem ? (await settingsToSee(runtime, area, [settingsDesk.one(area, name)]))[0]! : null, waits: waits && { by: who(waits.by), at: waits.at, reason: waits.reason },
        mayChange: mayChange(runtime, area, caller), mayAct: ACTS.roles.some((role) => roles.has(role)),
      }
    },
  }),
  route({
    id: 'schedules.history',
    method: 'GET',
    path: `${AREA}/schedules/:schedule/starts`,
    feature: 'schedules',
    who: READS,
    summary: 'What became of each time of a schedule, the newest first: the run that it started with its tries when it failed, and otherwise why there is none. Kept for 400 days. Days that the schedule leaves out are not in it.',
    params,
    query: z.object({ /** `next` of the page before. */ before: Cursor.optional(), limit: z.coerce.number().int().min(1).max(PAGE).default(20) }),
    answer: z.object({
      timeZone: z.string(),
      starts: z.array(Start.extend({
        /** Of its run. Null: it is not tried again when it fails. */
        series: Series.nullable(),
        /** Of a schedule that calls a web address: each call that went out, also those of later tries, the first one first. Empty where none did, and for every other schedule. */
        calls: z.array(z.object({
          run: Id, at: Time, tookMs: z.int(),
          /** Null: no answer came. */
          status: z.int().nullable(),
          /** A word for what is wrong with it. Null: the answer is the expected one. */
          problem: z.string().nullable(),
          /** The beginning of the answer, without the secrets in it. Null: it has no text, or a rule of the area hides it, or you are no operator and no administrator (`showsAnswers`). */
          begins: z.string().nullable(),
          /** The answer goes on. */
          isCut: z.boolean(),
        })),
      })),
      /** You see what the services answered. */
      showsAnswers: z.boolean(),
      /** The runs that are tried again now, whatever page this is. */
      open: z.array(Series),
      next: z.string().nullable(),
    }),
    async handle({ runtime, area, caller, params: { schedule: id }, query: { before, limit } }) {
      const rows = await runtime.schedules.history(area, id, { ...(before && { after: { plannedAt: before.at, id: before.id } }), limit: limit + 1 })
      if (!rows) throw notThere()
      const page = rows.slice(0, limit)
      const who = await whoOf(runtime, area, page.map(({ by }) => by))
      const last = page.at(-1)
      const series = new Map((await seriesToSee(runtime, area, page.flatMap((row) => row.series ?? []))).map((one) => [one.id, one]))
      const open = await seriesToSee(runtime, area, await runtime.schedules.openTries(area, id))
      const roles = rolesOf(caller, area)
      const showsAnswers = ACTS.roles.some((role) => roles.has(role))
      const heard = (calls: (typeof page)[number]['calls']) => calls.map(({ runId, at, tookMs, status, problem, begins, isCut }) => ({ run: runId, at, tookMs, status, problem, begins: showsAnswers ? begins : null, isCut }))
      return { showsAnswers, timeZone: await zoneOf(runtime, area), starts: page.map(({ series: own, calls, ...row }) => ({ ...startToSee(row, who), calls: heard(calls), series: (own && series.get(own.id)) ?? null })), open, next: rows.length > limit && last ? cursorOf(last.plannedAt, last.id) : null }
    },
  }),
  route({
    id: 'schedules.pause',
    method: 'POST',
    path: `${AREA}/schedules/:schedule/pause`,
    feature: 'schedules',
    who: ACTS,
    summary: 'The clock starts nothing for this schedule until somebody lets it go on, also after a restart and with a new release. Its runs that have begun go on.',
    params,
    errors: ['conflict'],
    answer: z.object({ schedule: Schedule }),
    handle: async ({ runtime, area, caller, params: { schedule: id } }) => ({ schedule: await changed(runtime, area, await runtime.schedules.pause(area, id, idOf(caller))) }),
  }),
  route({
    id: 'schedules.go_on',
    method: 'POST',
    path: `${AREA}/schedules/:schedule/go-on`,
    feature: 'schedules',
    who: ACTS,
    summary: 'The schedule starts at its next time from now on. What came while it was paused is over, unless `catchUp` asks for one run for the last of these times.',
    params,
    body: z.strictObject({ catchUp: z.boolean().optional() }),
    errors: ['conflict', 'unavailable', 'too_many'],
    answer: z.object({ schedule: Schedule, /** Of the last time that was missed. Null: nobody asked for it, or there was none. */ run: RunStarted.nullable() }),
    async handle({ runtime, area, caller, params: { schedule: id }, body: { catchUp = false } }) {
      const by = idOf(caller)
      // the run first: when it cannot begin, whoever asked for it hears why, and the schedule is paused still
      const run = catchUp ? await runtime.schedules.startNow(area, id, by, { missed: true }) : null
      if (run?.kind === 'refused') throw refusedStart(run)
      return { schedule: await changed(runtime, area, await runtime.schedules.goOn(area, id, by)), run: run && { runId: run.runId, isNew: run.isNew, waitsFor: run.waitsFor } }
    },
  }),
  route({
    id: 'schedules.start',
    method: 'POST',
    path: `${AREA}/schedules/:schedule/start`,
    feature: 'schedules',
    who: ACTS,
    summary: 'Starts one run at once, with the input that the schedule would give it now. It works also while the schedule is paused, and its next time stays as it is. With the header Idempotency-Key, the same request can be sent again.',
    params,
    errors: ['conflict', 'unavailable', 'too_many'],
    status: 201,
    answer: RunStarted,
    async handle({ runtime, area, caller, request, params: { schedule: id } }) {
      const key = idempotencyKey(request)
      const result = await runtime.schedules.startNow(area, id, idOf(caller), key === undefined ? {} : { idempotencyKey: key })
      if (!result) throw notThere()
      if (result.kind === 'refused') throw refusedStart(result)
      return { runId: result.runId, isNew: result.isNew, waitsFor: result.waitsFor }
    },
  }),
]
