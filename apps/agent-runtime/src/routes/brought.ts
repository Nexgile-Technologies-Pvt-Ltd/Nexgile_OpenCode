/** What a run has been started with (docs/agents/starts.md#one-sender-with-very-many, #2215). Until it begins, nothing of that stands in its events, and somebody may have to decide whether it does. */
import { inputOfRun } from '@nexgile/agent-runtime/came-again'
import { z } from 'zod'
import { route } from '../http/routes.ts'
import { Fields, fieldsOf, inOrder } from '../inbox/fields.ts'
import { inputOfCase } from '../runs/came-again.ts'
import { maySeeValuesOf } from '../runs/others-data.ts'
import { isThere, noSuchRun, RunPath } from './runs.ts'

export const broughtRoutes = [
  route({
    id: 'runs.brought',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/:run/brought',
    who: { kind: 'any_role' },
    summary: 'What a run has been started with, also before it begins: until then its events say nothing of it. For whoever decides whether what waits in a line may begin.',
    params: RunPath,
    answer: z.object({ /** Null: whoever reads this does not see the values, or they are deleted. */ input: z.unknown().nullable(), fields: Fields }),
    handle: async ({ runtime, area, caller, params: { run } }) => {
      const input = await runtime.store.inArea(area, async (tx) => {
        if (!(await isThere(tx, run, caller, area))) throw noSuchRun()
        return inputOfRun(runtime, tx, run)
      }, 'runs.brought')
      const schema = await inputOfCase(runtime, area, run)
      const shows = input !== null && (await maySeeValuesOf(runtime, area, run, { event: { type: 'run.started', v: 2, workflow: '', startedBy: { kind: 'api', id: '' }, input, headers: {} }, number: 1 }, caller))
      return { input: shows ? inOrder(schema, input) : null, fields: fieldsOf(schema) }
    },
  }),
]
