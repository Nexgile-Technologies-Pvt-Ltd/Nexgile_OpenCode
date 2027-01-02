/** Runs that hang, and a failed step that is let run again: what the durable engine knows, for the area that asks. */
import { getRun, type RunRow } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { Id, reason, RunNames, runNames, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { letGoOn, type Going } from '../runs/go-on.ts'
import { failedTogether, letAllGoOn, MOST_TOGETHER } from '../runs/go-on-together.ts'
import { wordsAbout } from '../runs/words-about.ts'
import { workflowTitles } from '../runs/workflow-titles.ts'
import type { Runtime } from '../runtime.ts'
import { personOf } from './people.ts'

const MOST = 100
const HOUR_MS = 3_600_000
const WHY_NOT = {
  not_failed: 'The run did not fail at this step, or it goes on already.',
  data_deleted: 'The data of this run was deleted, so it cannot go on.',
  overdue: 'The time that the workflow gives a run is over. Start a new run.',
  settled: 'Somebody has said that nothing is left to do here. Whoever wants it done again repeats the run.',
}

const Inside = z.object({ id: Id, workflow: z.string(), state: z.enum(['queued', 'running', 'waiting', 'paused', 'done', 'failed', 'canceled', 'overdue']) })

const RunInTrouble = z.object({
  id: Id,
  ...RunNames,
  package: z.string(),
  workflow: z.string(),
  /** As a release that is in use has it. */
  workflowTitle: z.string().nullable(),
  startedAt: Time,
  /** `docs/agents/engine.md` says what to do about each. */
  trouble: z.enum(['program_missing', 'release_missing', 'no_worker', 'step_fails', 'step_is_slow']),
  steps: z.array(z.object({ step: z.string(), attempt: z.number(), failures: z.number(), since: Time, error: z.string().nullable() })),
})

const insideOf = (going: Going | undefined) => (going?.kind === 'run_inside' ? going.inside : null)

/** The engine knows no areas, so its runs are looked for in the store of the area, page after page. */
async function runsInTrouble(runtime: Runtime, area: string): Promise<{ runs: Array<z.input<typeof RunInTrouble>>; more: boolean }> {
  const runs: Array<z.input<typeof RunInTrouble>> = []
  const titleOf = await workflowTitles(runtime, area)
  for (let after: { runId: string; startedAt: Date } | undefined; ; ) {
    const page = await runtime.engine.openRuns({ onlyTrouble: true, limit: 500, after })
    const rows = await runtime.store.inArea(area, async (tx) => {
      const found = new Map<string, RunRow>()
      for (const { runId } of page) {
        const row = await getRun(tx, runId)
        if (row) found.set(runId, row)
      }
      return found
    }, 'runs.in_trouble')
    for (const { runId, startedAt, trouble, steps } of page) {
      const row = rows.get(runId)
      if (!row || trouble === null) continue
      if (runs.length === MOST) return { runs, more: true }
      runs.push({ id: runId, ...runNames(row), package: row.package, workflow: row.workflow, workflowTitle: titleOf(row.package, row.workflow), startedAt, trouble, steps })
    }
    after = page.at(-1)
    if (page.length < 500) return { runs, more: false }
  }
}

export const runTroubleRoutes = [
  route({
    id: 'runs.in_trouble',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/in-trouble',
    who: { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] },
    summary: `Open runs that hang or have a step that fails, the oldest first, ${MOST} at most.`,
    answer: z.object({ runs: z.array(RunInTrouble), more: z.boolean() }),
    handle: ({ runtime, area }) => runsInTrouble(runtime, area),
  }),
  route({
    id: 'runs.retry_step',
    method: 'POST',
    path: '/api/v1/areas/:area/runs/:run/retry-step',
    who: { kind: 'roles', roles: ['operator'], people: true },
    summary: 'Lets the step at which a run failed run again, and the run go on after it. The name and the reason stand in the record of the run.',
    params: z.object({ area: z.string(), run: Id }),
    body: z.strictObject({
      /** `goesOnFrom.step` of the run. */
      step: z.string().min(1).max(1000),
      reason: reason('say why the step may run again'),
    }),
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, params, body: { step, reason }, caller }) {
      const going = await letGoOn(runtime, area, { runId: params.run, step, by: personOf(caller).id, reason: await wordsAbout(runtime, area, params.run, reason) })
      if (going.kind === 'goes_on') return
      if (going.kind === 'no_such_run') throw new HttpError('not_found', 'There is no such run in this area.')
      if (going.kind === 'run_inside') throw new HttpError('conflict', `The step waits for the run ${going.inside.id}, which is not done (${going.inside.state}). That one comes first.`, { reason: 'run_inside' })
      if (going.kind === 'repeated') throw new HttpError('conflict', `Somebody has repeated this run, and the run ${going.as} does its work now. Go on there.`, { reason: 'repeated' })
      throw new HttpError('conflict', WHY_NOT[going.kind as keyof typeof WHY_NOT], { reason: going.kind })
    },
  }),
  route({
    id: 'runs.failed',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/failed',
    who: { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] },
    summary: `Runs that failed and can go on, together where they failed at the same step for the same reason, the largest group first. Of each group the first ${MOST_TOGETHER} by name.`,
    query: z.object({
      /** How long ago they failed at most, 30 days at most. */
      endedWithinHours: z.coerce.number().int().min(1).max(720).default(24),
    }),
    answer: z.object({
      groups: z.array(
        z.object({
          package: z.string(),
          workflow: z.string(),
          workflowTitle: z.string().nullable(),
          /** `title`: null when it is no step of the workflow, such as `@output`. An agent begins its task from the start. */
          step: z.object({ id: z.string(), title: z.string().nullable(), isAgent: z.boolean() }),
          /** Of the error of the step. Its words can quote what came in, and stand in the events of each run. */
          code: z.string(),
          /** Somebody has said no: each of these goes on from its own page (`runs.retry_step`), and not together with others. */
          isOneByOne: z.boolean(),
          count: z.int(),
          firstAt: Time,
          lastAt: Time,
          /**
           * In the order in which they failed, but those that do not go on yet behind all others. `after`: the run that its step has started and that has
           * to be done before. `isUnknown`: nobody knows yet whether its action has happened (`unknown_results.list`).
           */
          runs: z.array(z.object({ id: Id, ...RunNames, isTest: z.boolean(), endedAt: Time, after: Inside.extend({ workflowTitle: z.string().nullable() }).nullable(), isUnknown: z.boolean() })),
        }),
      ),
      /** How many of this time never go on: the time of the run is over, its data was deleted, somebody has repeated it or said that nothing is left to do here (`runs.settle`), or it did not fail at a step. */
      cannot: z.int(),
      /** There are more, or more groups. They come when these are gone. */
      more: z.boolean(),
    }),
    async handle({ runtime, area, query }) {
      const { groups, cannot, hasMore } = await failedTogether(runtime, area, query.endedWithinHours * HOUR_MS)
      return { groups: groups.map((group) => ({ ...group, runs: group.runs.map(({ run, ...rest }) => ({ id: run.id, ...runNames(run), isTest: run.isTest, ...rest })) })), cannot, more: hasMore }
    },
  }),
  route({
    id: 'runs.retry_steps',
    method: 'POST',
    path: '/api/v1/areas/:area/runs/retry-steps',
    who: { kind: 'roles', roles: ['operator'], people: true },
    summary: `Lets many runs that failed go on, ${MOST_TOGETHER} at most, each at the step at which it failed, as \`runs.retry_step\` does for one. The answer says what became of each. When no answer comes, send the same again: a run that goes on already stays as it is.`,
    body: z.strictObject({
      runs: z.array(Id).min(1).max(MOST_TOGETHER).refine((ids) => new Set(ids).size === ids.length, 'names a run twice'),
      reason: reason('say why these may run again'),
    }),
    answer: z.object({
      results: z.array(
        z.object({
          id: Id,
          /**
           * The reasons are those of `runs.retry_step`. `one_by_one` and `result_unknown`: see `isOneByOne` and `isUnknown` of `runs.failed`. `no_such_run`:
           * not in this area. `repeated`: another run does its work now, because somebody has repeated it. `settled`: somebody has said that nothing is left to do here. `not_tried`: something broke in the middle. Send these again.
           */
          outcome: z.enum(['goes_on', 'not_failed', 'run_inside', 'overdue', 'data_deleted', 'one_by_one', 'result_unknown', 'no_such_run', 'repeated', 'settled', 'not_tried']),
          /** Of `run_inside`: the run that comes first. */
          after: Inside.nullable(),
        }),
      ),
    }),
    async handle({ runtime, area, body: { runs, reason }, caller }) {
      const { id: by } = personOf(caller)
      // the sign of something hidden belongs to a case, so each run gets the reason in its own words
      const reasons = new Map(await Promise.all(runs.map(async (id) => [id, await wordsAbout(runtime, area, id, reason)] as const)))
      const goings = await letAllGoOn(runtime, area, { runs: reasons, by })
      return { results: runs.map((id) => ({ id, outcome: goings.get(id)?.kind ?? ('not_tried' as const), after: insideOf(goings.get(id)) })) }
    },
  }),
]
