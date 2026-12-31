/** The runs that failed and are tried again as a whole (STP-5, #2173): which tries there were, what comes next, and the buttons Try now and Stop the tries. docs/agents/tries.md is the page. */
import { placeOfKey } from '@nexgile/agent-runtime/interpreter'
import { BEGINNINGS, type FailedAs, type SeriesChange, type SeriesNow, TRIED_FAILURES } from '@nexgile/agent-runtime/series'
import { z } from 'zod'
import { actorOf } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Id, reason, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { namesOfPackage, type PackageNames } from '../runs/package-names.ts'
import { rolesOf } from '../runs/may-see.ts'
import { packageOf } from '../runs/packages.ts'
import { wordsAbout } from '../runs/words-about.ts'
import type { Runtime } from '../runtime.ts'
import { ChangedBy, namesIn } from './people.ts'
import { isThere, noSuchRun, RunPath } from './runs.ts'

const ACTS = { kind: 'roles', roles: ['operator', 'administrator'] } as const

/** What is said about tries, as `schedules.<name>` and the body of `runs.start` have it. */
export const TryAgain = z.object({
  /** After the first run. */
  times: z.int(),
  pause: z.string().optional(),
  longer: z.boolean().optional(),
  notAfter: z.string().optional(),
  errors: z.array(z.enum(TRIED_FAILURES)).optional(),
  begins: z.enum(BEGINNINGS).optional(),
  tellEach: z.boolean().optional(),
})
/** How a run can be done again although it has changed something outside, as its package says it. */
export const SafeAgain = z.enum(['from_start', 'from_failed_step'])

const Try = z.object({
  /** 1 is the first run. */
  number: z.int(),
  runId: Id,
  /** When it should begin, and when it did. */
  plannedAt: Time,
  startedAt: Time.nullable(),
  endedAt: Time.nullable(),
  state: z.enum(['queued', 'running', 'waiting', 'paused', 'done', 'failed', 'canceled', 'overdue']),
  /** `clock`: by itself. `now`: somebody did not want to wait. `by_hand`: somebody has repeated the run, and nothing goes on by itself after it. */
  how: z.enum(['clock', 'now', 'by_hand']),
  by: ChangedBy.nullable(),
  /** Which kind of failure it was, the word of the step, the step with its name, and the connection that it uses. Null: it did not fail, or nobody has looked at it yet. */
  failed: z.object({ as: z.enum(['away', 'time_up', 'refused', 'unknown', 'other', 'canceled']), code: z.string().nullable(), step: z.string().nullable(), stepTitle: z.string().nullable(), system: z.string().nullable() }).nullable(),
})
export const Series = z.object({
  /** The first run. */
  id: Id,
  /** For which time it was planned. */
  plannedAt: Time,
  /** `runs`: the last try works. `waits`: the next one begins at `next.at`. `asks`: somebody has to go on by hand. `over`: none comes any more. */
  state: z.enum(['runs', 'waits', 'done', 'over', 'asks', 'stopped']),
  /** Why it is `over`, `asks` or `stopped`, as a word. */
  why: z
    .enum(['last', 'too_late', 'refused', 'other_failure', 'release_gone', 'starter_gone', 'input_gone', 'budget_over', 'changed', 'unknown', 'canceled', 'by_person', 'by_hand'])
    .nullable(),
  /** So often it is tried after the first run. */
  times: z.int(),
  begins: z.enum(BEGINNINGS),
  /** No try begins later. */
  notAfter: Time.nullable(),
  tries: z.array(Try),
  next: z.object({ number: z.int(), at: Time }).nullable(),
  /** When the ones after it would begin, if each failed at once. */
  then: z.array(Time),
  /** Of `asks`: so many pieces of work were done outside already, and so many of which nobody can say it. */
  outside: z.object({ done: z.int(), unknown: z.int() }).nullable(),
  /** Whoever stopped it. */
  by: ChangedBy.nullable(),
})

const nobody = (id: string | null): id is null => id === null
export async function seriesToSee(runtime: Runtime, area: string, all: readonly SeriesNow[]): Promise<Array<z.input<typeof Series>>> {
  if (all.length === 0) return []
  const people = all.flatMap(({ by, tries }) => [by, ...tries.map((one) => one.by)]).filter((id): id is string => !nobody(id) && !id.startsWith('key:'))
  const names = people.length === 0 ? new Map<string, string>() : await namesIn(runtime, area, people)
  const who = (id: string | null) => (nobody(id) ? null : { id, name: names.get(id) ?? null })
  const packages = new Map<string, Promise<PackageNames | null>>()
  /** Of the step at which it failed, as the release of this run calls it. */
  const titleOf = async ({ step, workflow, releaseDigest }: SeriesNow['tries'][number]): Promise<string | null> => {
    const id = step === null ? undefined : placeOfKey(step)?.id
    if (id === undefined) return null
    const place = `${releaseDigest} ${workflow}`
    if (!packages.has(place)) packages.set(place, packageOf(runtime, area, releaseDigest).then((pkg) => pkg && namesOfPackage(pkg, workflow)))
    const steps = (await packages.get(place))?.steps
    return steps && Object.hasOwn(steps, id) ? steps[id]!.title : null
  }
  return Promise.all(all.map(async ({ id, plannedAt, state, why, setting, notAfter, tries, number, nextAt, then, outside, by }) => ({
    id, plannedAt, state, why, times: setting.times, begins: setting.begins, notAfter, next: nextAt && { number: number + 1, at: nextAt }, then, outside: outside && { done: outside.done, unknown: outside.unknown }, by: who(by),
    tries: await Promise.all(tries.map(async (one) => ({
      number: one.number, runId: one.runId, plannedAt: one.plannedAt, startedAt: one.startedAt, endedAt: one.endedAt, state: one.state, how: one.how, by: who(one.by),
      failed: one.failedAs === null ? null : { as: one.failedAs as FailedAs, code: one.code, step: one.step, stepTitle: await titleOf(one), system: one.system },
    }))),
  })))
}

const NOT_WAITING = 'No try of this run waits now: it works, it is over, or somebody was faster.'
function changed(change: SeriesChange): { runId: string | null } {
  switch (change.kind) {
    case 'done': return { runId: change.runId }
    case 'no_series': throw new HttpError('not_found', 'This run is not tried again when it fails: its start does not say so.')
    case 'not_waiting': throw new HttpError('conflict', NOT_WAITING, { reason: 'not_waiting' })
    case 'held': throw new HttpError('conflict', 'A stop holds this workflow. The next try begins when somebody has lifted it.', { reason: 'held' })
    case 'asks': throw new HttpError('conflict', change.why === 'unknown' ? 'Nobody can say whether an action of this run happened. Look in the system first, and then repeat the run by hand.' : 'Something was changed outside already. Repeat the run by hand, from the step that failed.', { reason: change.why })
    case 'refused': throw new HttpError('conflict', change.message, { reason: change.reason })
  }
}

export const triesRoutes = [
  route({
    id: 'runs.tries',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/:run/tries',
    feature: 'schedules',
    who: { kind: 'any_role' },
    summary: 'The tries to which this run belongs, when its start says that a run that fails is tried again as a whole: each with its time and why it failed, and when the next one begins.',
    params: RunPath,
    answer: z.object({ /** Null: it is not tried again. */ series: Series.nullable(), /** You can let the next try begin now, and stop the tries. */ mayAct: z.boolean() }),
    async handle({ runtime, area, caller, params: { run } }) {
      if (!(await runtime.store.inArea(area, (tx) => isThere(tx, run, caller, area), 'tries.run'))) throw noSuchRun()
      const series = await runtime.series.ofRun(area, run)
      const roles = rolesOf(caller, area)
      return { series: series && (await seriesToSee(runtime, area, [series]))[0]!, mayAct: ACTS.roles.some((role) => roles.has(role)) }
    },
  }),
  route({
    id: 'runs.try_now',
    method: 'POST',
    path: '/api/v1/areas/:area/runs/:run/tries/now',
    feature: 'schedules',
    who: ACTS,
    summary: 'The next try of this run begins now and not at its time. Everything that is looked at before a try is looked at here too: a stop, whether something was changed outside, and the budgets.',
    params: RunPath,
    errors: ['conflict'],
    answer: z.object({ /** Of the new run. */ runId: Id }),
    async handle({ runtime, area, caller, params: { run } }) {
      const { runId } = changed(await runtime.series.tryNow(area, run, actorOf(caller)))
      return { runId: runId! }
    },
  }),
  route({
    id: 'runs.stop_tries',
    method: 'POST',
    path: '/api/v1/areas/:area/runs/:run/tries/stop',
    feature: 'schedules',
    who: ACTS,
    summary: 'This run is not tried again any more. One that is at work now goes on until it is over: runs.cancel ends it. The next start of a schedule comes at its time.',
    params: RunPath,
    body: z.strictObject({ reason: reason('say why the run is not tried again') }),
    errors: ['conflict'],
    answer: z.object({ series: Series }),
    async handle({ runtime, area, caller, params: { run }, body }) {
      changed(await runtime.series.stop(area, run, actorOf(caller), await wordsAbout(runtime, area, run, body.reason)))
      return { series: (await seriesToSee(runtime, area, [(await runtime.series.ofRun(area, run))!]))[0]! }
    },
  }),
]
