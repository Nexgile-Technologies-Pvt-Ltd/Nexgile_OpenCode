/**
 * The cases that wait at a stop, and those whose time was over while they waited (#2215). docs/agents/stops.md#cases-that-wait says how they go on.
 */
import { type HeldCounts, MOST_HELD, toStop, type WhichCases } from '@nexgile/agent-runtime/stops'
import { getRelease, type HeldCase, type LateCase, listActiveReleases, listRuns, pageOf, ROLES, type SaidOfCase } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { Cursor, cursorOf, Id, reason, RunNames, runNames, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { workflowTitles } from '../runs/workflow-titles.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'
import { COVERS, releasesOfStops, StoppedRelease } from './stops.ts'

const PATH = '/api/v1/areas/:area/stops/:stop/cases'
const StopPath = z.object({ area: z.string(), stop: Id })
const CASES_ON_A_PAGE = 50
/** So many that somebody has ticked. */
const MOST_TICKED = 100
/** Who decides how they go on: whoever sets and takes away stops, and no program. */
const DECIDES = { kind: 'roles', roles: ['operator'], people: true } as const

const List = z.enum(['waiting', 'late'])
const Ticked = z.array(Id).min(1).max(MOST_TICKED).refine((runs) => new Set(runs).size === runs.length, 'names one of them twice')

const CaseAtStop = z.object({
  run: Id,
  ...RunNames,
  package: z.string(),
  workflow: z.string(),
  /** As its package calls it. Null: it has no title that somebody can read any more. */
  workflowTitle: z.string().nullable(),
  version: z.string(),
  /** New runs of its package take another release than this one. */
  isOld: z.boolean(),
  startedAt: Time,
  /** When it came to the stop, or, in the list `late`, when its time was over. */
  since: Time,
  /** When its time is over, also while it waits. Null: it has no such time, or it is over already. */
  deadline: Time.nullable(),
  /** What somebody has said about it. Null: nothing. */
  said: z.object({
    /** With which release it goes on: the one that it began with, or the one that new runs take. */
    release: z.enum(['same', 'today']),
    /** The stop holds it no longer. False: it waits on, with its whole time again. */
    passes: z.boolean(),
    by: ChangedBy,
    at: Time,
    why: z.string(),
    /** `on_its_way`: a program does it now, or tries it again at `again`. `done`, or `not_possible`: a person has to say something else. */
    state: z.enum(['on_its_way', 'done', 'not_possible']),
    again: Time.nullable(),
    /** Why it could not go on so, in the words of `runs.repeat`. */
    problem: z.string().nullable(),
    /** The step that is another one in the release of today. */
    step: z.string().nullable(),
  }).nullable(),
})

const noSuch = (): HttpError => new HttpError('not_found', 'There is no such stop in this area.')
const ofTheRuntime = (): HttpError => new HttpError('conflict', 'This stop is for the whole Runtime. It was set on the server, and no case of an area passes it.', { reason: 'of_the_runtime' })

/** The version that new runs take of each of these packages. */
async function todayOf({ store }: Runtime, area: string, packages: ReadonlySet<string>): Promise<Array<{ package: string; version: string }>> {
  return store.inArea(area, async (tx) => {
    const active = (await listActiveReleases(tx)).filter((release) => packages.has(release.package))
    return Promise.all(active.map(async ({ package: name, releaseId }) => ({ package: name, version: (await getRelease(tx, releaseId))!.version })))
  }, 'stops.today')
}

const stateOf = ({ doneAt, nextAt }: SaidOfCase): 'on_its_way' | 'done' | 'not_possible' => (doneAt !== null ? 'done' : nextAt !== null ? 'on_its_way' : 'not_possible')

async function shown(runtime: Runtime, area: string, rows: ReadonlyArray<{ held: HeldCase | LateCase; said: SaidOfCase | null }>): Promise<Array<z.input<typeof CaseAtStop>>> {
  if (rows.length === 0) return []
  const [runs, titleOf, names] = await Promise.all([
    runtime.store.inArea(area, (tx) => listRuns(tx, { ids: rows.map(({ held }) => held.runId) }), 'stops.named'),
    workflowTitles(runtime, area),
    namesIn(runtime, area, rows.flatMap(({ said }) => said?.by ?? [])),
  ])
  const byId = new Map(runs.map((run) => [run.id, run]))
  return rows.flatMap(({ held, said }) => {
    const run = byId.get(held.runId)
    if (!run) return []
    return [{
      run: run.id, ...runNames(run), package: run.package, workflow: run.workflow, workflowTitle: titleOf(run.package, run.workflow), version: held.version, isOld: held.isOld, startedAt: held.createdAt,
      since: 'since' in held ? held.since : held.endedAt, deadline: 'since' in held ? held.deadlineAt : null,
      said: said && { release: said.release, passes: said.passes, by: { id: said.by, name: names.get(said.by) ?? null }, at: said.askedAt, why: said.reason, state: stateOf(said), again: said.nextAt, problem: said.problem, step: said.problemStep },
    }]
  })
}

const counted = ({ waiting, old, line, talks, oldTalks, firstEndsAt, late }: HeldCounts) => ({ waiting, old, line, talks, oldTalks, firstEndsAt, late })

export const heldCaseRoutes = [
  route({
    id: 'stops.cases',
    method: 'GET',
    path: PATH,
    who: { kind: 'roles', roles: ROLES },
    summary: 'The cases that wait at a stop, the oldest first, or with "late" those whose time was over while they waited there, the newest first. Also of a stop that is over: what was late there can still begin again.',
    params: StopPath,
    query: z.object({
      list: List.default('waiting'),
      /** These alone, with commas between them. */
      run: z.string().max(25_000).transform((text) => text.split(',')).pipe(Ticked).optional(),
      /** `next` of the page before. */
      after: Cursor.optional(),
      limit: z.coerce.number().int().min(1).max(MOST_TICKED).default(CASES_ON_A_PAGE),
    }),
    answer: z.object({
      stop: z.object({ stopId: Id, covers: z.enum([...COVERS, 'runtime']), id: z.string().nullable(), release: StoppedRelease, form: z.enum(['pause', 'end']), reason: z.string(), by: ChangedBy, at: Time, until: Time.nullable() }),
      /** `all`: everything that it covers. `old`: somebody has taken it away for the release of today, and what began with an older one waits until it goes on. Null: nothing, it is over. */
      holds: z.enum(['all', 'old']).nullable(),
      counts: z.object({
        /** Cases that wait, without the messages in conversations. */
        waiting: z.int(),
        /** Of these, so many began with an older release than new runs take. */
        old: z.int(),
        /** So many more stand in line behind them, because their start lets in only some at once. They begin when one of these has gone on. */
        line: z.int(),
        /** Messages in conversations that wait for their answer. Nobody decides about them one by one. */
        talks: z.int(),
        /** So many open conversations that this stop covers would go on with an older release than new ones take, whether a message waits in them or not. */
        oldTalks: z.int(),
        /** When the time of the first one is over. */
        firstEndsAt: Time.nullable(),
        /** So many ended because their time was over, and nobody has let them begin again. */
        late: z.int(),
      }),
      /** The versions that new runs take, of the packages on this page and of the conversations that `oldTalks` counts. */
      today: z.array(z.object({ package: z.string(), version: z.string() })),
      cases: z.array(CaseAtStop),
      next: z.string().nullable(),
    }),
    async handle({ runtime, area, params, query: { list, run, after, limit } }) {
      const found = await runtime.heldCases.counts(area, params.stop)
      if (!found) throw noSuch()
      const { stop, holds, counts } = found
      const { page, last } = pageOf(await runtime.heldCases.page(area, stop, list, { ...(after && { after: { at: after.at, runId: after.id } }), ...(run && { runs: run }), limit: limit + 1 }), limit)
      const { id } = toStop(stop)
      const [cases, names, releaseOf] = await Promise.all([shown(runtime, area, page), namesIn(runtime, area, [stop.setBy]), releasesOfStops(runtime, area, [{ covers: stop.covers, id }])])
      return {
        stop: { stopId: stop.id, covers: stop.covers, id, release: releaseOf({ covers: stop.covers, id }), form: stop.form, reason: stop.reason, by: { id: stop.setBy, name: names.get(stop.setBy) ?? null }, at: stop.setAt, until: stop.until },
        holds, counts: counted(counts), today: await todayOf(runtime, area, new Set([...cases.map((one) => one.package), ...counts.talkPackages])), cases,
        next: last ? cursorOf('since' in last.held ? last.held.createdAt : last.held.endedAt, last.held.runId) : null,
      }
    },
  }),
  route({
    id: 'stops.cases_go',
    feature: 'flows',
    method: 'POST',
    path: `${PATH}/go`,
    who: DECIDES,
    summary: 'Cases at a stop go on: these ones, the first ones, or all of them. With "passes" the stop holds them no longer and all others still wait. Without it they wait on with their whole time again. Those of the list "late" begin again at the step at which they stood. A program does it within moments.',
    params: StopPath,
    body: z.strictObject({
      list: List,
      /** Ticked ones. */
      runs: Ticked.optional(),
      /** The first ones of the list. */
      first: z.int().min(1).max(MOST_HELD).optional(),
      all: z.literal(true).optional(),
      /** `today`: each one goes on as a new run, with the release that new runs take, at the step at which it waits. `same`: with the one that it began with. */
      release: z.enum(['same', 'today']),
      passes: z.boolean(),
      reason: reason('say why they go on'),
    }).refine(({ runs, first, all }) => [runs, first, all].filter((one) => one !== undefined).length === 1, { path: ['runs'], error: 'is one of three: name either "runs", "first" or "all"' }),
    errors: ['conflict'],
    /** One that waits no longer, or that is on its way already, is not counted. */
    answer: z.object({ asked: z.int() }),
    async handle({ runtime, area, caller, params: { stop: stopId }, body: { list, runs, first, release, passes, reason } }) {
      const found = await runtime.heldCases.counts(area, stopId)
      if (!found) throw noSuch()
      if (passes && found.stop.covers === 'runtime') throw ofTheRuntime()
      const which: WhichCases = runs !== undefined ? { runs } : first !== undefined ? { first } : 'all'
      const result = await runtime.heldCases.goOn(area, stopId, list, which, { release, passes, reason, by: personOf(caller).id })
      if (result === 'not_found') throw noSuch()
      if (result.asked > 0) runtime.log.info('stop_cases_go_on', { stop: stopId, cases: result.asked, release, passes, list })
      return result
    },
  }),
  route({
    id: 'stops.cases_by_hand',
    method: 'POST',
    path: `${PATH}/by-hand`,
    who: DECIDES,
    summary: 'Somebody has done these cases by hand, so they end, and say so. The agent does not do them a second time.',
    params: StopPath,
    body: z.strictObject({ runs: Ticked, reason: reason('say what was done, and by whom') }),
    answer: z.object({ ended: z.int() }),
    async handle({ runtime, area, caller, params: { stop: stopId }, body: { runs, reason } }) {
      const ended = await runtime.heldCases.byHand(area, stopId, runs, { by: personOf(caller).id, reason })
      if (ended === 'not_found') throw noSuch()
      if (ended > 0) runtime.log.info('stop_cases_by_hand', { stop: stopId, cases: ended })
      return { ended }
    },
  }),
]
