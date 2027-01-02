/** What came for the case of a run after it had begun, such as a second letter about the same invoice, and who has read it (docs/agents/came-again.md, #2215). */
import { type CameLater, lookAtNews } from '@nexgile/agent-runtime/came-again'
import { cameAgainOf, listRuns } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { type Caller, isProgramKey } from '../http/caller.ts'
import { route } from '../http/routes.ts'
import { CameLaterView, cameLaterOf } from '../runs/came-again.ts'
import { runsOf } from '../runs/may-see.ts'
import { maySeeValuesOf } from '../runs/others-data.ts'
import type { Runtime } from '../runtime.ts'
import { personOf } from './people.ts'
import { noSuchRun, RunPath } from './runs.ts'

/** The run is there for the caller: who sees the one that has the case also hears what came for it. */
async function runIsThere(runtime: Runtime, area: string, runId: string, caller: Caller): Promise<void> {
  const [run] = await runtime.store.inArea(area, (tx) => listRuns(tx, { ids: [runId], limit: 1, ...runsOf(caller, area) }), 'runs.came_again')
  if (!run) throw noSuchRun()
}

async function viewFor(runtime: Runtime, area: string, runId: string, caller: Caller): Promise<z.input<typeof CameLaterView> | null> {
  const view = await cameLaterOf(runtime, area, runId, caller, ({ runId: of, number, start, startedBy, input, changed, waits, isThanks, isSameLetter }: CameLater) =>
    maySeeValuesOf(runtime, area, of, { event: { type: 'case.came_again', ...(isThanks ? { v: 2, waits: false } : isSameLetter ? { v: 3, waits: false } : { v: 1, waits }), number, start, startedBy, input: input ?? {}, changed }, number }, caller))
  if (!view || !isProgramKey(caller)) return view
  // a key that was made for one example (TLK-3) hears that somebody did it, and not who that was
  const { things, looked } = view
  return { ...view, things: things.map((thing) => (thing.by.kind === 'person' ? { ...thing, by: { ...thing.by, ...SOMEBODY } } : thing)), looked: looked && { ...looked, person: SOMEBODY } }
}
const SOMEBODY = { id: 'somebody', name: null }

export const cameAgainRoutes = [
  route({
    id: 'runs.came_again',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/:run/came-again',
    who: { kind: 'any_role' },
    summary: 'What came for the case of a run after it had begun, such as a second letter about the same invoice: the last 20, the newest first, each with what it says otherwise than the run has, and who has read them. The same thing once more is none of them.',
    params: RunPath,
    /** Null: nothing came. */
    answer: z.object({ cameAgain: CameLaterView.nullable() }),
    handle: async ({ runtime, area, caller, params: { run } }) => {
      await runIsThere(runtime, area, run, caller)
      return { cameAgain: await viewFor(runtime, area, run, caller) }
    },
  }),
  route({
    id: 'runs.read_came_again',
    method: 'POST',
    path: '/api/v1/areas/:area/runs/:run/came-again/read',
    who: { kind: 'roles', roles: ['operator'], people: true },
    summary: 'A person says that they have read what came for the case of a run. Their name stands in the record, `has=came_again` finds the run no more, and a run that waited for it goes on. Whoever says yes to an action of the run has read it too, and needs no second word.',
    params: RunPath,
    body: z.strictObject({ /** `came`, as the person had it before them. */ upTo: z.int().min(1).max(1_000) }),
    answer: z.object({
      /** `known`: somebody has read it before. `more`: something else came meanwhile, so nothing was changed: read that too, and send the new number. */
      outcome: z.enum(['read', 'known', 'more']),
      cameAgain: CameLaterView.nullable(),
    }),
    handle: async ({ runtime, area, caller, params: { run }, body: { upTo } }) => {
      await runIsThere(runtime, area, run, caller)
      const by = personOf(caller).id
      const looked = await runtime.store.inArea(area, async (tx) => {
        const stand = await cameAgainOf(tx, run)
        return stand && stand.came > 0 ? await lookAtNews(tx, runtime, { runId: run, person: by, upTo }) : null
      }, 'runs.read_came_again')
      if (!looked || looked.kind === 'not_found') throw noSuchRun()
      if (looked.kind === 'read') runtime.log.info('case_looked_at', { run, by, up_to: upTo })
      return { outcome: looked.kind, cameAgain: await viewFor(runtime, area, run, caller) }
    },
  }),
]
