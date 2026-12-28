/** A run on the picture of its workflow (#2048): the picture, and what a step was given. How each step went say the events of the run. */
import { getRunFacts, inputOfStep, listRuns, listStartsOfRuns } from '@nexgile/agent-runtime/store'
import { innerRunId } from '@nexgile/agent-runtime/runs'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { Id } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { maySeeValues, readerOf, runsOf, seesAllRuns } from '../runs/may-see.ts'
import { othersDataOf } from '../runs/others-data.ts'
import { packageOf } from '../runs/packages.ts'
import { PictureOfWorkflow, pictureOfWorkflow } from '../runs/picture.ts'
import { isThere, noSuchRun, RunPath } from './runs.ts'

export const runPictureRoutes = [
  route({
    id: 'runs.picture',
    feature: 'runs',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/:run/picture',
    who: { kind: 'any_role' },
    summary: 'The workflow of a run as its release has it, for a picture: its steps with their titles, and which one stands in which. How each step went say the events of the run (`runs.events`).',
    params: RunPath,
    answer: z.object({
      /** Null: the release was deleted or cannot be read now, or the run belongs to an agent of another kit and has no steps. Conditions are for whoever has a role of the Runtime. */
      workflow: PictureOfWorkflow.nullable(),
      /** The runs that its steps have started. `step`: the key of the step in this run, such as `pay/2`. */
      inner: z.array(z.object({ step: z.string(), run: Id })),
    }),
    handle: async ({ runtime, area, caller, params: { run: runId } }) => {
      const found = await runtime.store.inArea(area, async (tx) => {
        const [run] = await listRuns(tx, { ids: [runId], limit: 1, ...runsOf(caller, area) })
        const facts = run && (await getRunFacts(tx, runId))
        return facts ? { workflow: run!.workflow, facts, starts: await listStartsOfRuns(tx, runId) } : null
      }, 'runs.picture')
      if (!found) throw noSuchRun()
      const pack = await packageOf(runtime, area, found.facts.release.digest)
      const inner = found.starts.map((step) => ({ step, run: innerRunId(runId, step) }))
      const children = new Set(found.facts.children.map(({ id }) => id))
      return { workflow: pack && pictureOfWorkflow(pack, found.workflow, seesAllRuns(caller, area)), inner: inner.filter(({ run }) => children.has(run)) }
    },
  }),
  route({
    id: 'runs.step_input',
    feature: 'runs',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/:run/step-input',
    who: { kind: 'any_role' },
    summary: 'What a step of a run was given, the last time that it began. `step` is its key in the run, such as `book/2` for the second item.',
    params: RunPath,
    query: z.object({ step: z.string().min(1).max(2_000) }),
    answer: z.object({
      /** Null: it was given nothing, it has not begun, or `values` says why it is not here. */
      input: z.unknown(),
      /**
       * `hidden`: the caller may not see the values of cases. `other_person`: the run has read something with the own access of a person, and a step does not say
       * what of it is in its input. `conversation`: the run belongs to the conversation of another person. `deleted`: the personal data of the case was deleted.
       */
      values: z.enum(['shown', 'hidden', 'other_person', 'conversation', 'deleted']),
    }),
    handle: async ({ runtime, area, caller, params: { run: runId }, query: { step } }) => {
      const { store } = runtime
      const facts = await store.inArea(area, async (tx) => ((await isThere(tx, runId, caller, area)) ? getRunFacts(tx, runId) : null), 'runs.step_input')
      if (!facts) throw noSuchRun()
      const without = (values: 'hidden' | 'other_person' | 'conversation' | 'deleted') => ({ input: null, values })
      if (facts.valuesDeleted || facts.recordDeleted) return without('deleted')
      if (!maySeeValues(caller, area)) return without('hidden')
      const others = await othersDataOf(runtime, area, runId, readerOf(caller, area))
      if (others.isThere) return without(others.isTalk ? 'conversation' : 'other_person')
      const kept = await store.inArea(area, (tx) => inputOfStep(tx, runId, step), 'runs.step_input')
      try {
        return { input: kept === undefined ? null : await store.load(area, kept), values: 'shown' as const }
      } catch {
        // It is in the object store, which is away, or it was deleted a moment ago
        throw new HttpError('unavailable', 'The values of this step cannot be read now. Try again in a moment.')
      }
    },
  }),
]
