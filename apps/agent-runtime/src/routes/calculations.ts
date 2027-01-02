/** Programs that agents have written to calculate (SBX-3): somebody lets one run once more, to see whether the same comes out. docs/agents/calculate.md is the page. */
import { addAreaEvent } from '@nexgile/agent-runtime/record'
import { getRun, listRuns, receiptOfProgram } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { route } from '../http/routes.ts'
import { runsOf } from '../runs/may-see.ts'
import { maySeeValuesOf } from '../runs/others-data.ts'
import { personOf } from './people.ts'
import { noSuchRun, RunPath } from './runs.ts'

/** A person waits for it, and the lines on the way do not wait longer. */
const MOST_SECONDS = 50
const NOT_NOW = {
  stopped: 'A person has stopped this agent, its workflow or the area, so none of its programs runs now.',
  busy: 'All sealed boxes are at work. Try it again in a moment.',
  away: 'The service of the sealed boxes does not answer. Try it again in a moment.',
} as const
/** Of each person one at a time, so that nobody takes the boxes from the runs. */
const atWork = new Set<string>()

const Said = z.object({ text: z.string(), isSame: z.boolean() })

export const calculationRoutes = [
  route({
    id: 'runs.program_again',
    method: 'POST',
    path: '/api/v1/areas/:area/runs/:run/programs/:number/again',
    who: { kind: 'any_role', people: true },
    feature: 'sealed_box',
    summary: 'Runs a program that an agent has written once more in a sealed box, with the same files, and says whether the same comes out. The run and its record stay as they are. For whoever may see what the program printed; who did it stands in the record of the area.',
    params: RunPath.extend({ /** Of its event `code.ended`. */ number: z.coerce.number().int().min(1).max(2_147_483_647) }),
    answer: z.object({
      /** The same words, the same errors and the same files as in the run. */
      isSame: z.boolean(),
      /** As the program printed it now. */
      output: Said,
      errors: Said,
      exit: z.int().nullable(),
      /** It was broken off, and for what reason. */
      brokeOff: z.string().nullable(),
      /** `new`: it did not write this file in the run. `missing`: it did, and now it does not. */
      files: z.array(z.object({ name: z.string(), bytes: z.int(), is: z.enum(['same', 'other', 'new', 'missing']) })),
      tookMs: z.number(),
    }),
    errors: ['conflict', 'unavailable'],
    async handle({ runtime, area, caller, params: { run: runId, number }, request }) {
      const { store, record, calculations, clock } = runtime
      const [event] = await record.withNumbers({ areaId: area, runId, numbers: [number], size: { ofOne: 10_000_000, ofAll: 10_000_000 } })
      const ended = event?.event.type === 'code.ended' ? event.event : null
      const found = await store.inArea(area, async (tx) => {
        const [run] = await listRuns(tx, { ids: [runId], limit: 1, ...runsOf(caller, area) })
        return run ? { run: (await getRun(tx, runId))!, receipt: ended && (await receiptOfProgram(tx, { runId, requestKey: ended.requestKey })) } : null
      }, 'runs.program')
      if (!found) throw noSuchRun()
      const { run, receipt } = found
      if (!event || !ended || receipt === null || event.actor.kind !== 'agent') throw new HttpError('not_found', 'There is no program of an agent here that has run.', { reason: 'no_program' })
      if (!(await maySeeValuesOf(runtime, area, runId, { event: ended, number }, caller))) throw new HttpError('forbidden', 'You may not see what this program was given, so you cannot run it.')

      const person = personOf(caller)
      const key = `${area}/${person.id}`
      if (atWork.has(key)) throw new HttpError('conflict', 'A program that you have started is still at work. Wait until it is over.', { reason: 'at_work' })
      atWork.add(key)
      try {
        await store.inArea(area, (tx) => addAreaEvent(tx, clock, { type: 'code.run_again', v: 1, actor: person, details: { run: runId, program: ended.requestKey } }), 'runs.program')
        const again = await calculations.again({
          scope: { areaId: area, runId, caseId: run.caseId, releaseDigest: event.releaseDigest }, workflowId: run.workflow, agentId: event.actor.id, receipt,
          limits: { ...ended.limits, seconds: Math.min(ended.limits?.seconds ?? MOST_SECONDS, MOST_SECONDS) },
        }, request.signal)
        if (again.kind === 'gone') throw new HttpError('conflict', 'What this program was given is not kept any more, so it cannot run once more.', { reason: 'gone' })
        // not `unavailable`: that is the Runtime itself, and the Console says then that the answer did not arrive
        if (again.kind === 'not_now') throw new HttpError('conflict', NOT_NOW[again.why], { reason: again.why })
        if (again.kind === 'refused') throw new HttpError('conflict', again.message, { reason: 'refused' })
        const { kind: _, ...answer } = again
        return answer
      } finally {
        atWork.delete(key)
      }
    },
  }),
]
