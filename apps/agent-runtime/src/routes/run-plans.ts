/** What a person does with a plan that goes on: they say something to its planner, or stop one of its workers (`plans.md`). */
import type { PlanAnswered, PlanRefusal } from '@nexgile/agent-runtime/plans'
import { z } from 'zod'
import { HttpError, type HttpErrorCode } from '../http/errors.ts'
import { Id } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { personOf } from './people.ts'
import { idempotencyKey } from './starts.ts'

const CODES: Record<PlanRefusal, HttpErrorCode> = {
  no_run: 'not_found', no_plan: 'not_found', no_worker: 'not_found', over: 'conflict', words_missing: 'bad_request', too_long: 'bad_request', bad_character: 'bad_request', content_refused: 'bad_request',
}
function done(answer: PlanAnswered): void {
  if (answer.kind !== 'refused') return
  const { code, message, details } = answer.problem
  const { say } = (details ?? {}) as { say?: string }
  throw new HttpError(CODES[code], message, { reason: code, ...(say !== undefined && { say }) })
}

const Run = z.object({ area: z.string(), run: Id })
/** The desk itself says what is wrong with a text, so only its size is looked at here. */
const Words = z.string().max(20_000)
const Key = z.string().min(1).max(1000)

export const runPlanRoutes = [
  route({
    id: 'runs.tell_plan',
    method: 'POST',
    path: '/api/v1/areas/:area/runs/:run/plan/words',
    who: { kind: 'roles', roles: ['operator'], people: true },
    summary: 'Says something to the planner of a step that plans its own work. No other worker begins, the ones at work go on, and then the planner reads it and looks at its plan once more. The name and the words stand in the record of the run. With the header Idempotency-Key the same request twice is written once.',
    params: Run,
    body: z.strictObject({
      /** The step that plans, as `plan.made` in the events of the run names it. */
      step: Key,
      /** 2,000 characters at most. */
      words: Words,
    }),
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, params, body: { step, words }, caller, request }) {
      done(await runtime.plans.tell({ areaId: area, runId: params.run, step, words, person: personOf(caller).id, key: idempotencyKey(request) ?? crypto.randomUUID() }))
    },
  }),
  route({
    id: 'runs.stop_worker',
    method: 'POST',
    path: '/api/v1/areas/:area/runs/:run/plan/stop-worker',
    who: { kind: 'roles', roles: ['operator'], people: true },
    summary: 'Stops one worker of a step that plans its own work. It begins nothing more, what it has asked people for is withdrawn, and the others go on. The planner hears that this part is missing. To stop a worker twice is no error.',
    params: Run,
    body: z.strictObject({
      /** The step of the worker, as `job.asked` in the events of the run names it. */
      step: Key,
    }),
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, params, body: { step }, caller }) {
      done(await runtime.plans.stop({ areaId: area, runId: params.run, worker: step, person: personOf(caller).id }))
    },
  }),
]
