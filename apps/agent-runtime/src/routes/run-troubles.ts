/** Runs that hang, and a failed step that is let run again: what the durable engine knows, for the area that asks. */
import { getRun, isRunDeleted, type RunRow } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { Id, reason, RunNames, runNames, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { isOverdue, runInside, stepOf } from '../runs/go-on.ts'
import { workflowTitles } from '../runs/workflow-titles.ts'
import type { Runtime } from '../runtime.ts'
import { personOf } from './people.ts'

const MOST = 100

const RunInTrouble = z.object({
  id: Id,
  ...RunNames,
  package: z.string(),
  workflow: z.string(),
  /** As a release that is in use has it. */
  workflowTitle: z.string().nullable(),
  startedAt: Time,
  /** `docs/agents/engine.md` says what to do about each. */
  trouble: z.enum(['program_missing', 'no_worker', 'step_fails', 'step_is_slow']),
  steps: z.array(z.object({ step: z.string(), attempt: z.number(), failures: z.number(), since: Time, error: z.string().nullable() })),
})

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
    async handle({ runtime, area, params, body, caller }) {
      const runId = params.run
      const { id: by } = personOf(caller)
      const run = await runtime.store.inArea(area, (tx) => getRun(tx, runId), 'runs.retry_step')
      if (!run) throw new HttpError('not_found', 'There is no such run in this area.')
      const { step } = body
      // The engine may have forgotten a run of long ago
      const ended = await runtime.engine.result(runId)
      const failed = ended?.status === 'failed' && ended.step !== null && [ended.step, stepOf(ended.step)].includes(step) ? ended.step : null
      const notFailed = () => new HttpError('conflict', 'The run did not fail at this step, or it goes on already.', { reason: 'not_failed' })
      if (failed === null) throw notFailed()
      if (await runtime.store.inArea(area, (tx) => isRunDeleted(tx, runId), 'runs.deleted')) throw new HttpError('conflict', 'The data of this run was deleted, so it cannot go on.', { reason: 'data_deleted' })
      if (isOverdue(run, runtime.clock.now())) throw new HttpError('conflict', 'The time that the workflow gives a run is over. Start a new run.', { reason: 'overdue' })
      const inside = await runInside(runtime, area, runId, stepOf(failed))
      if (inside) throw new HttpError('conflict', `The step waits for the run ${inside.id}, which is not done (${inside.state}). That one comes first.`, { reason: 'run_inside' })
      if ((await runtime.engine.retryStep({ runId, step: failed, by, reason: body.reason })) === 'not_failed') throw notFailed()
      runtime.log.info('step_runs_again', { run: runId, step, by })
    },
  }),
]
