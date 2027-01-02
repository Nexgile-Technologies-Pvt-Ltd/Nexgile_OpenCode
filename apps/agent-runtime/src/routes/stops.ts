/** The switches that stop runs, agents and tools. docs/agents/stops.md says what each of them does. */
import { type NewPlan, type NewStop, type NoPlan, type NoStop, type OpenStop as HeldStop, type PlannedPause as Plan, type StoppedBy, toStop, WEEKS_OF_MONTH } from '@nexgile/agent-runtime/stops'
import { getRelease, listRuns } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { hasFeature } from '../features.ts'
import { HttpError, type HttpErrorCode } from '../http/errors.ts'
import { GivenTime, Id, reason } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { runsOf, seesAllRuns } from '../runs/may-see.ts'
import { coveredNow } from '../stop-names.ts'

export const COVERS = ['run', 'agent', 'workflow', 'release', 'tool', 'connection', 'model', 'area'] as const
const FORMS = ['pause', 'end'] as const

const Stop = z.object({
  stopId: Id,
  /** `runtime`: everything, set on the server. */
  covers: z.enum([...COVERS, 'runtime']),
  /** Null for the area and the whole Runtime. */
  id: z.string().nullable(),
  form: z.enum(FORMS),
  /** Of a model or a connection: the reserve model answers in its place. */
  allowsReserve: z.boolean(),
  reason: z.string(),
  /** The id of a person, `key:<id>` of an access key, or `server:<name>`. */
  by: z.string(),
  at: z.iso.datetime(),
  /** When it ends by itself. Null: somebody takes it away. */
  until: z.iso.datetime().nullable(),
  /** The id of the planned pause that it comes from, which can be deleted by now. Null: it was set at that moment. */
  plan: z.string().nullable(),
})

/** Of a stop of a release: which one it is, because nobody reads its id. Null: of anything else, or the release was deleted. */
export const StoppedRelease = z.object({ package: z.string(), version: z.string() }).nullable()
/** Those of these stops. */
export async function releasesOfStops({ store }: Runtime, area: string, stops: ReadonlyArray<{ covers: string; id: string | null }>): Promise<(stop: { covers: string; id: string | null }) => z.output<typeof StoppedRelease>> {
  const ids = [...new Set(stops.flatMap(({ covers, id }) => (covers === 'release' && id !== null ? [id] : [])))]
  const known = new Map<string, { package: string; version: string }>()
  if (ids.length > 0) {
    await store.inArea(area, async (tx) => {
      for (const id of ids) {
        const found = await getRelease(tx, id)
        if (found) known.set(id, { package: found.package, version: found.version })
      }
    }, 'stops.releases')
  }
  return ({ covers, id }) => (covers === 'release' ? known.get(id ?? '') ?? null : null)
}

const OpenStop = Stop.extend({
  release: StoppedRelease,
  /** Null: this person is not here any more. */
  byName: z.string().nullable(),
  /** Open runs that it covers. Null for an agent, a tool, a connection and a model: nobody knows before which runs come to them. Null also for a caller who sees only their own runs. */
  openRuns: z.number().nullable(),
  /** Runs that wait at it now. Null for a caller who sees only their own runs. */
  waitingRuns: z.number().nullable(),
  /**
   * The actions that were at a business system when it was set, and how they ended. A stop does not break them off. Null for a model, and for a
   * caller who sees only their own runs.
   */
  actions: z.object({ /** Still there. */ running: z.number(), done: z.number(), failed: z.number(), /** Nobody can say whether they happened. */ unknown: z.number() }).nullable(),
  /** When its author got the email that it still holds. */
  remindedAt: z.iso.datetime().nullable(),
})

function whoOf(caller: Caller): StoppedBy {
  if (caller.kind === 'nobody') throw new HttpError('not_signed_in', 'Sign in first, or send an access key.')
  return { kind: caller.kind, id: caller.id }
}

const REFUSED: Record<NoStop['code'], { code: HttpErrorCode; field: string }> = {
  no_such_run: { code: 'not_found', field: 'id' },
  no_such_release: { code: 'not_found', field: 'id' },
  run_is_over: { code: 'conflict', field: 'id' },
  only_runs_end: { code: 'bad_request', field: 'form' },
  no_reserve: { code: 'bad_request', field: 'allowsReserve' },
  bad_until: { code: 'bad_request', field: 'until' },
}
function refusedAs({ code: why, message }: NoStop): HttpError {
  const { code, field } = REFUSED[why]
  return new HttpError(code, message, code === 'bad_request' ? { fields: [{ field, message }] } : {})
}
/** What the switches say of themselves, where an older form of a stop leaves it out. */
const shown = <S extends { until?: string | null; plan?: string | null }>(stop: S) => ({ ...stop, until: stop.until ?? null, plan: stop.plan ?? null })

const PLANNED = ['connection', 'tool', 'model', 'workflow', 'agent', 'area'] as const
const Clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'is not a time of a day such as 02:30')
/** Once, from one moment to another. */
const Once = z.strictObject({ from: GivenTime, to: GivenTime })
/** On these days of each week, on the clock of the area. */
const EachWeek = z.strictObject({
  /** The days on which it begins: 1 is Monday, 7 is Sunday. */
  days: z.array(z.int().min(1).max(7)).min(1, 'names no day').max(7).transform((days) => [...new Set(days)].sort((a, b) => a - b)),
  from: Clock,
  /** Not later than `from`: on the next day. */
  to: Clock,
  /** Only these of a month: with `days` [2] and ["second"], the second Tuesday. Null or left out: each week. */
  weeks: z.array(z.enum(WEEKS_OF_MONTH)).min(1, 'names no week').max(5).transform((weeks) => WEEKS_OF_MONTH.filter((week) => weeks.includes(week))).nullish().transform((weeks) => weeks ?? null),
})
const PlannedPause = z.object({
  planId: Id,
  covers: z.enum(PLANNED),
  /** Null for the area. */
  id: z.string().nullable(),
  allowsReserve: z.boolean(),
  reason: z.string(),
  /** One of the two is null. */
  once: z.object({ from: z.iso.datetime(), to: z.iso.datetime() }).nullable(),
  eachWeek: z.object({ days: z.array(z.int()), from: z.string(), to: z.string(), weeks: z.array(z.enum(WEEKS_OF_MONTH)).nullable() }).nullable(),
  /** On whose clock the times of each week are: that of the area. */
  timeZone: z.string(),
  /** As `by` and `byName` of a stop. */
  by: z.string(),
  byName: z.string().nullable(),
  at: z.iso.datetime(),
  /** The next times, three at most. The first one can have begun. */
  next: z.array(z.object({ from: z.iso.datetime(), to: z.iso.datetime() })),
  /** The stop that holds because of it now. Null while the first of `next` has begun: see `endedEarly`. */
  stopId: z.string().nullable(),
  /** When that stop ends, which somebody can have changed. Null: nothing holds, or it holds until somebody takes it away. */
  stopUntil: z.iso.datetime().nullable(),
  /** The first of `next` has begun, and somebody has ended it before its planned end. False with no stop: it begins within moments. */
  endedEarly: z.boolean(),
})
const period = ({ from, to }: { from: Date; to: Date }) => ({ from: from.toISOString(), to: to.toISOString() })
const shownPlan = ({ times, next, ...plan }: Plan): z.input<typeof PlannedPause> => ({
  ...plan, next: next.map(period), once: 'once' in times ? period(times.once) : null, eachWeek: 'once' in times ? null : { ...times.eachWeek, days: [...times.eachWeek.days], weeks: times.eachWeek.weeks && [...times.eachWeek.weeks] },
})
const NO_PLAN: Record<NoPlan['code'], { code: HttpErrorCode; field: (body: { once?: unknown }) => string }> = {
  bad_times: { code: 'bad_request', field: ({ once }) => (once ? 'once' : 'eachWeek') },
  no_reserve: { code: 'bad_request', field: () => 'allowsReserve' },
  too_many: { code: 'conflict', field: () => '' },
}

/** Why a run of theirs does not go on, without a word about the runs of others. */
async function holdingOwnRuns({ store }: Runtime, area: string, caller: Caller, stops: readonly HeldStop[]): Promise<Array<z.input<typeof OpenStop>>> {
  const own = { ...runsOf(caller, area), states: ['queued', 'running', 'waiting', 'paused'] } as const
  const named = (kind: 'run' | 'workflow'): string[] => [...new Set(stops.flatMap(({ covers, id }) => (covers === kind && id !== null ? [id] : [])))]
  // asked for what is stopped, and not for their runs: somebody can have thousands that are open
  const { runs, workflows } = await store.inArea(area, async (tx) => {
    const [runs, workflows] = [new Set((await listRuns(tx, { ...own, ids: named('run') })).map(({ id }) => id)), new Set<string>()]
    for (const workflow of named('workflow')) if ((await listRuns(tx, { ...own, workflow, limit: 1 })).length > 0) workflows.add(workflow)
    return { runs, workflows }
  }, 'stops.own')
  const isTheirs = ({ covers, id }: HeldStop): boolean => covers === 'area' || covers === 'runtime' || (id !== null && (covers === 'run' ? runs.has(id) : covers === 'workflow' && workflows.has(id)))
  return stops.filter(isTheirs).map((stop) => ({ ...shown(stop), release: null, openRuns: null, waitingRuns: null, actions: null }))
}

function notThere(why: 'over' | 'of_the_runtime' | 'not_found'): HttpError {
  if (why === 'over') return new HttpError('conflict', 'This stop is over already.', { reason: 'over' })
  if (why === 'of_the_runtime') return new HttpError('conflict', 'This stop is for the whole Runtime. It was set on the server, and is taken away there.', { reason: 'of_the_runtime' })
  return new HttpError('not_found', 'There is no such stop in this area.')
}

/** Each of these cases is repeated in the name of whoever says it, with the part that repeats runs. */
/** With what waits only in conversations nothing is repeated, so the part `flows` is not needed for it. */
async function noteToday({ settings, heldCases }: Runtime, area: string, stop: string, caller: Caller): Promise<void> {
  const no = (message: string): HttpError => new HttpError('bad_request', message, { fields: [{ field: 'waiting', message }] })
  if (caller.kind !== 'person') throw no('can only be "today" when a person says it: cases begin again in their name.')
  if (!hasFeature(settings, area, 'flows') && ((await heldCases.counts(area, stop))?.counts.old ?? 0) > 0) throw no('can only be "same" in this area: the part "flows" is off, which repeats cases.')
}

export const stopRoutes = [
  route({
    id: 'stops.list',
    method: 'GET',
    path: '/api/v1/areas/:area/stops',
    who: { kind: 'any_role' },
    summary: 'The stops that hold in the area now, the oldest first, those of the whole Runtime too, how many runs wait at each, and what became of the actions that were at work. Whoever has only a role that a package names gets those that hold their own runs.',
    answer: z.object({
      stops: z.array(OpenStop),
      /** Stops that somebody has taken away for the release of today, at which cases still wait. `stuck`: so many of them go on only when a person says something else (`stops.cases`). None for a caller who sees only their own runs. */
      over: z.array(z.object({ stopId: Id, covers: z.enum(COVERS), id: z.string().nullable(), release: StoppedRelease, endedAt: z.iso.datetime(), waiting: z.int(), stuck: z.int() })),
    }),
    handle: async ({ runtime, area, caller }) => {
      const stops = await runtime.switches.list(area)
      if (!seesAllRuns(caller, area)) return { stops: await holdingOwnRuns(runtime, area, caller, stops), over: [] }
      const over = (await runtime.heldCases.leftOver(area)).map(({ stop, waiting, stuck }) => ({ stopId: stop.id, covers: stop.covers as (typeof COVERS)[number], id: toStop(stop).id, endedAt: stop.endedAt!.toISOString(), waiting, stuck }))
      const releaseOf = await releasesOfStops(runtime, area, [...stops, ...over])
      return { stops: stops.map((stop) => ({ ...shown(stop), release: releaseOf(stop) })), over: over.map((stop) => ({ ...stop, release: releaseOf(stop) })) }
    },
  }),
  route({
    id: 'stops.set',
    method: 'POST',
    path: '/api/v1/areas/:area/stops',
    who: { kind: 'roles', roles: ['operator'] },
    summary: 'Stops a run, an agent, a workflow, the runs of a release, a tool, a connection, a model or the area, from this moment on. "pause" lets nothing new begin; "end" cancels the runs too. A name that nothing in the area has now is taken all the same, and the answer says so.',
    body: z
      .strictObject({
        covers: z.enum(COVERS, { error: `is not one of ${COVERS.join(', ')}. Only the command on the server stops the whole Runtime` }),
        id: Id.nullish(),
        form: z.enum(FORMS),
        allowsReserve: z.boolean().optional(),
        reason: reason('say why you stop it'),
        /** Of a pause: when it ends by itself, a year ahead at most. Null or left out: somebody takes it away. */
        until: GivenTime.nullish(),
      })
      .superRefine(({ covers, id }, context) => {
        if (covers === 'area' && id != null) context.addIssue({ code: 'custom', path: ['id'], message: 'is not for the area: the path names it' })
        if (covers !== 'area' && id == null) context.addIssue({ code: 'custom', path: ['id'], message: `is missing: say which ${covers}` })
      }),
    status: 201,
    errors: ['conflict'],
    answer: z.object({
      stop: Stop,
      /** False: nothing in the area has this name now, so the stop holds nothing until something has it. Null: nobody could look. */
      covered: z.boolean().nullable(),
      /** What to do about it, in a sentence. Null when it covers something. */
      message: z.string().nullable(),
      /** What is there, and has a name like it. */
      didYouMean: z.object({ covers: z.enum(COVERS), id: z.string() }).nullable(),
    }),
    handle: async ({ runtime, area, caller, body }) => {
      const { covers, id = null, form, allowsReserve = false, until = null } = body
      const stop: NewStop = { covers, id, form, allowsReserve, reason: body.reason, until }
      const result = await runtime.switches.set(area, stop, whoOf(caller))
      if (result.kind === 'refused') throw refusedAs(result)
      runtime.log.info('stop_set', { stop: result.stop.stopId, covers, id, form, by: result.stop.by })
      return { stop: shown(result.stop), ...(await coveredNow(runtime, area, stop)) }
    },
  }),
  route({
    id: 'stops.until',
    method: 'PUT',
    path: '/api/v1/areas/:area/stops/:stop/until',
    who: { kind: 'roles', roles: ['operator'] },
    summary: 'A pause ends by itself at another time than it said: later or earlier, or with null not any more, so that somebody takes it away.',
    params: z.object({ area: z.string(), stop: Id }),
    body: z.strictObject({ until: GivenTime.nullable(), reason: reason('say why it ends at another time') }),
    errors: ['conflict'],
    answer: z.object({ stop: Stop }),
    handle: async ({ runtime, area, caller, params, body }) => {
      const result = await runtime.switches.changeUntil(area, params.stop, body.until, body.reason, whoOf(caller))
      if (result === 'over' || result === 'of_the_runtime' || result === 'not_found') throw notThere(result)
      if (result.kind === 'refused') throw refusedAs(result)
      runtime.log.info('stop_until_changed', { stop: params.stop, until: result.stop.until ?? null })
      return { stop: shown(result.stop) }
    },
  }),
  route({
    id: 'stops.lift',
    method: 'DELETE',
    path: '/api/v1/areas/:area/stops/:stop',
    who: { kind: 'roles', roles: ['operator'] },
    summary: 'Takes a stop away. What waited goes on by itself, unless another stop covers it: with the release that it began with, or with "waiting": "today" each case as a new run with the release that new runs take, at the step at which it waits.',
    params: z.object({ area: z.string(), stop: Id }),
    body: z.strictObject({
      reason: reason('say why it may go on'),
      /** With which release the cases go on that began before. After the repair of an agent, `same` lets the old one do what waited. Only a person says `today`. */
      waiting: z.enum(['same', 'today']).optional(),
    }),
    errors: ['conflict'],
    answer: null,
    handle: async ({ runtime, area, caller, params, body }) => {
      if (body.waiting === 'today') await noteToday(runtime, area, params.stop, caller)
      const result = await runtime.switches.lift(area, params.stop, body.reason, whoOf(caller), body.waiting)
      if (result !== 'lifted') throw notThere(result)
      runtime.log.info('stop_lifted', { stop: params.stop })
    },
  }),
  route({
    id: 'planned_pauses.list',
    method: 'GET',
    path: '/api/v1/areas/:area/planned-pauses',
    who: { kind: 'any_role' },
    summary: 'The pauses that are planned in the area, the next one first: the hours in which a system is down as somebody knows before. Whoever has only a role that a package names gets those of the whole area.',
    answer: z.object({ /** Of the area: on its clock somebody plans them. */ timeZone: z.string(), plans: z.array(PlannedPause) }),
    handle: async ({ runtime, area, caller }) => {
      const { timeZone, plans } = await runtime.pausePlans.list(area)
      return { timeZone, plans: (seesAllRuns(caller, area) ? plans : plans.filter(({ covers }) => covers === 'area')).map(shownPlan) }
    },
  }),
  route({
    id: 'planned_pauses.add',
    method: 'POST',
    path: '/api/v1/areas/:area/planned-pauses',
    who: { kind: 'roles', roles: ['operator'] },
    summary: 'Plans a pause of a connection, a tool, a model, a workflow, an agent or the area, once or for each week. It begins and ends by itself: what comes to it in the meantime waits, and goes on afterwards.',
    body: z
      .strictObject({
        covers: z.enum(PLANNED, { error: `is not one of ${PLANNED.join(', ')}` }),
        id: Id.nullish(),
        allowsReserve: z.boolean().optional(),
        reason: reason('say what is done in this time'),
        once: Once.nullish(),
        eachWeek: EachWeek.nullish(),
      })
      .superRefine(({ covers, id, once, eachWeek }, context) => {
        if (covers === 'area' && id != null) context.addIssue({ code: 'custom', path: ['id'], message: 'is not for the area: the path names it' })
        if (covers !== 'area' && id == null) context.addIssue({ code: 'custom', path: ['id'], message: `is missing: say which ${covers}` })
        if ((once == null) === (eachWeek == null)) context.addIssue({ code: 'custom', path: ['once'], message: 'is missing: say when, with either "once" or "eachWeek"' })
      }),
    status: 201,
    errors: ['conflict'],
    answer: z.object({ plan: PlannedPause, /** As the answer of `stops.set` says it. */ covered: z.boolean().nullable(), message: z.string().nullable(), didYouMean: z.object({ covers: z.enum(COVERS), id: z.string() }).nullable() }),
    handle: async ({ runtime, area, caller, body }) => {
      const { covers, id = null, allowsReserve = false, once, eachWeek } = body
      const plan: NewPlan = { covers, id, allowsReserve, reason: body.reason, times: once ? { once } : { eachWeek: eachWeek! } }
      const result = await runtime.pausePlans.add(area, plan, whoOf(caller))
      if (result.kind === 'refused') {
        const { code, field } = NO_PLAN[result.code]
        throw new HttpError(code, result.message, code === 'bad_request' ? { fields: [{ field: field(body), message: result.message }] } : { reason: result.code })
      }
      runtime.log.info('pause_planned', { plan: result.plan.planId, covers, id, by: result.plan.by })
      return { plan: shownPlan(result.plan), ...(await coveredNow(runtime, area, plan)) }
    },
  }),
  route({
    id: 'planned_pauses.delete',
    method: 'DELETE',
    path: '/api/v1/areas/:area/planned-pauses/:plan',
    who: { kind: 'roles', roles: ['operator'] },
    summary: 'A planned pause comes no more. When it holds now, that is over too.',
    params: z.object({ area: z.string(), plan: Id }),
    body: z.strictObject({ reason: reason('say why it is not planned any more') }),
    answer: null,
    handle: async ({ runtime, area, caller, params, body }) => {
      if (!(await runtime.pausePlans.delete(area, params.plan, body.reason, whoOf(caller)))) throw new HttpError('not_found', 'There is no such planned pause in this area.')
      runtime.log.info('pause_plan_deleted', { plan: params.plan })
    },
  }),
]
