/** What a run has done in other systems and what of it stands there, and how many runs that ends: for whoever ends one in the middle, or finds one that ended so (#2215). */
import { ATTEMPT_STATES } from '@nexgile/agent-runtime/contracts'
import { NOT_SETTLED, type NotSettled, settleRun } from '@nexgile/agent-runtime/record'
import { type ActionOfRun, countEndedBy, countHalfDone, type CoversRuns, getRunFacts, getStop, isWorkTakenOn, listActionsOfRun, listRuns, namesOfIds, placesOfSteps } from '@nexgile/agent-runtime/store'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { Id, reason, RunNames, runNames, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { ContradictionKind } from '../inbox/unknown-view.ts'
import { errorWords } from '../log.ts'
import { rolesOf, runsOf } from '../runs/may-see.ts'
import { NotDone, notDone, stepsToAsk } from '../runs/not-done.ts'
import { packageOf } from '../runs/packages.ts'
import { Settled, settledOf } from '../runs/settled.ts'
import { wordsAbout } from '../runs/words-about.ts'
import { personOf } from './people.ts'
import { noSuchRun, RunPath } from './runs.ts'

/** Who reads what was sent and answered: the roles of `actions.get`. */
const OPENS = ['operator', 'auditor'] as const
/** So many of them help a person who takes them back one after the other. */
const MOST_SHOWN = 100
/** So many runs are settled with one request. */
const MOST_SETTLED = 100

const DoneOutside = z.object({
  /** Its receipt: `actions.get` says more about it, and `actions.undo` takes it back. */
  id: Id,
  action: z.string(),
  /** As the release of its run has it. Null: that cannot be read now. */
  title: z.string().nullable(),
  /** `sent`: it is at the system at this moment. `unknown`: nobody knows whether it happened. */
  state: z.enum(ATTEMPT_STATES),
  /** What the system showed later against `state`: it counted as not done and was done, or it was done several times. */
  contradiction: ContradictionKind.nullable(),
  /** The values that say which work it is, such as the number of an invoice. Left out for whoever may not open the action (`actions.get`), and empty when the data of the case is deleted. */
  about: z.array(z.string()).optional(),
  /** When it ended, or else when it was called. */
  at: Time,
  /** The run that has done it, when it is another one: one that this run has started, or the one that it repeats. */
  run: z.object({ id: Id, ...RunNames, workflow: z.string() }).nullable(),
  /** The action that takes it back, or null: it is final. Left out: the release of its run cannot be read now. */
  undo: z.object({ action: z.string(), title: z.string() }).nullable().optional(),
  /** What takes it back: `done`, or nobody knows that yet. `by` is `run` when a step or an agent of the run itself has done so. `person` is null then, and when the data of the case is deleted. */
  takenBack: z.object({ id: Id, action: z.string(), title: z.string().nullable(), state: z.enum(ATTEMPT_STATES), at: Time, by: z.enum(['person', 'run']), person: z.object({ id: z.string(), name: z.string().nullable() }).nullable() }).nullable(),
})

/** What these actions are called in the releases of their runs. */
function told(pack: AgentPackage | null, { action, takenBack }: ActionOfRun) {
  const of = (id: string) => (pack && Object.hasOwn(pack.actions, id) ? pack.actions[id]! : null)
  const own = of(action)
  return { title: own?.title ?? null, backTitle: takenBack && (of(takenBack.action)?.title ?? null), ...(own && { undo: own.undo === null ? null : { action: own.undo, title: of(own.undo)?.title ?? own.undo } }) }
}

const COVERS = ['run', 'workflow', 'release', 'area'] as const satisfies readonly CoversRuns[]

export const runLeftRoutes = [
  route({
    id: 'runs.left',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/:run/left',
    who: { kind: 'any_role' },
    summary: 'What a run has done in other systems, with the runs that it has started and the one that it repeats, the last first: in this order somebody takes it back. What failed is not there. Of a run that ended in the middle, also what it has not done any more.',
    params: RunPath,
    answer: z.object({
      actions: z.array(DoneOutside),
      /** Of all its actions, also when there are more than in `actions`. `stand`: they happened, and nobody has taken them back. `atWork`: they are at their system at this moment. */
      numbers: z.object({ stand: z.int(), unknown: z.int(), atWork: z.int(), takenBack: z.int() }),
      /** Somebody has repeated the run, or it is tried again by itself: another run does the rest. */
      goesOn: z.boolean(),
      /**
       * The steps of its workflow that change something outside and that did not come to their end, in their order. Empty while the run is open, when it is done, when its workflow ended it, and when it `goesOn`.
       * Null: nobody can tell, because its release cannot be read now, or the data of its case is deleted.
       */
      notDone: z.array(NotDone).nullable(),
      /** A person has said that nothing is left to do here (`runs.settle`). */
      settled: Settled.nullable(),
    }),
    handle: async ({ runtime, area, caller, params: { run: runId } }) => {
      const found = await runtime.store.inArea(area, async (tx) => {
        const [run] = await listRuns(tx, { ids: [runId], limit: 1, ...runsOf(caller, area) })
        const facts = run && (await getRunFacts(tx, runId))
        if (!facts) return null
        const { actions, numbers } = await listActionsOfRun(tx, runId, MOST_SHOWN)
        const others = new Map((await listRuns(tx, { ids: [...new Set(actions.flatMap((one) => (one.runId === runId ? [] : [one.runId])))] })).map((one) => [one.id, one]))
        const { people } = await namesOfIds(tx, { people: [...new Set(actions.flatMap(({ takenBack }) => takenBack?.person ?? []))] })
        return { run: run!, digest: facts.release.digest, isForgotten: facts.valuesDeleted, actions, numbers, others, people, goesOn: await isWorkTakenOn(tx, runId) }
      }, 'runs.left')
      if (!found) throw noSuchRun()
      const { run, digest, isForgotten, actions, numbers, others, people, goesOn } = found
      const packs = new Map(await Promise.all([...new Set([digest, ...actions.map((one) => one.releaseDigest)])].map(async (one) => [one, await packageOf(runtime, area, one)] as const)))
      const [pack, isInTheMiddle] = [packs.get(digest)!, !goesOn && ['failed', 'canceled', 'overdue'].includes(run.state)]
      const workflow = pack && Object.hasOwn(pack.workflows, run.workflow) ? pack.workflows[run.workflow]! : null
      const opens = caller.kind === 'person' && OPENS.some((role) => rolesOf(caller, area).has(role))
      return {
        actions: actions.map((one) => {
          const { title, backTitle, undo } = told(packs.get(one.releaseDigest)!, one)
          const other = others.get(one.runId)
          const { takenBack } = one
          return {
            id: one.id, action: one.action, title, state: one.state, contradiction: one.contradiction as ContradictionKind | null, ...(opens && { about: one.about }), at: one.at, run: other ? { id: other.id, ...runNames(other), workflow: other.workflow } : null, ...(undo !== undefined && { undo }),
            takenBack: takenBack && { ...takenBack, title: backTitle, person: takenBack.person === null ? null : { id: takenBack.person, name: people[takenBack.person] ?? null } },
          }
        }),
        numbers,
        goesOn,
        // the run of an agent with which people talk, or of another kit, has no steps of its own
        notDone: !isInTheMiddle ? [] : pack === null || isForgotten ? null : workflow === null ? [] : notDone(pack, workflow, await runtime.store.inArea(area, (tx) => placesOfSteps(tx, runId, stepsToAsk(pack, workflow)), 'runs.left_steps')),
        settled: isInTheMiddle ? await settledOf(runtime, area, runId) : null,
      }
    },
  }),
  route({
    id: 'runs.settle',
    method: 'POST',
    path: '/api/v1/areas/:area/runs/settled',
    who: { kind: 'roles', roles: ['operator'], people: true },
    summary: 'A person says of runs that ended in the middle that nothing is left to do there, such as because somebody has done the rest by hand. The name and the reason stand in the record of each run, `has=left` finds it no more, and no step of it is tried again. Nothing changes in other systems. When no answer comes, send the same again.',
    body: z.strictObject({
      runs: z.array(Id).min(1).max(MOST_SETTLED).refine((ids) => new Set(ids).size === ids.length, 'names a run twice'),
      reason: reason('say what was done, or why nothing has to be done'),
    }),
    answer: z.object({
      results: z.array(z.object({
        id: Id,
        /**
         * `settled`: it is now, or somebody has said it before. `goes_on`: somebody has repeated the run, or it is tried again by itself. `open`, `done`: it did not end in the middle.
         * `data_deleted`: with its case. `not_tried`: something broke in the middle. Send these again.
         */
        outcome: z.enum([...NOT_SETTLED, 'not_tried']),
      })),
    }),
    async handle({ runtime, area, caller, body }) {
      const { store, record, log } = runtime
      const by = personOf(caller).id
      // the sign of something hidden belongs to a case, so each run gets the reason in its own words, and nothing is said of any of them when it is refused
      const reasons = await Promise.all(body.runs.map(async (runId) => [runId, await wordsAbout(runtime, area, runId, body.reason)] as const))
      const results: Array<{ id: string; outcome: NotSettled | 'not_tried' }> = []
      for (const [runId, why] of reasons) {
        try {
          const not = await settleRun({ store, record }, { areaId: area, runId, by, reason: why })
          if (not === null) log.info('run_settled', { run: runId, by })
          results.push({ id: runId, outcome: not ?? 'settled' })
        } catch (error) {
          if (results.length === 0) throw error
          log.warn('run_not_settled', { run: runId, ...errorWords(error) })
          break
        }
      }
      return { results: body.runs.map((id, index) => results[index] ?? { id, outcome: 'not_tried' as const }) }
    },
  }),
  route({
    id: 'stops.would_end',
    method: 'GET',
    path: '/api/v1/areas/:area/stops/would-end',
    who: { kind: 'roles', roles: ['operator'] },
    summary: 'Before somebody sets a stop with the form "end": how many open runs it would end, and how many of them have done something in other systems already. That stays there.',
    query: z.object({ covers: z.enum(COVERS), id: Id.optional() }).superRefine(({ covers, id }, context) => {
      if ((covers === 'area') !== (id === undefined)) context.addIssue({ code: 'custom', path: ['id'], message: covers === 'area' ? 'is not for the area: the path names it' : `is missing: say which ${covers}` })
    }),
    answer: z.object({ /** Without the runs that these have started. */ runs: z.int(), begun: z.int() }),
    handle: ({ runtime, area, query: { covers, id = '' } }) => runtime.store.inArea(area, (tx) => countHalfDone(tx, { covers, target: id }), 'stops.would_end'),
  }),
  route({
    id: 'stops.ended',
    method: 'GET',
    path: '/api/v1/areas/:area/stops/:stop/ended',
    who: { kind: 'roles', roles: ['operator', 'auditor'] },
    summary: 'How many runs a stop with the form "end" has ended, and how many of them have left something in other systems that nobody has taken back. `runs.find` with `has=left` finds them.',
    params: z.object({ area: z.string(), stop: Id }),
    answer: z.object({ runs: z.int(), left: z.int() }),
    handle: async ({ runtime, area, params }) => {
      const ended = await runtime.store.inArea(area, async (tx) => {
        const stop = await getStop(tx, params.stop)
        return stop && (stop.form === 'end' ? await countEndedBy(tx, stop) : { runs: 0, left: 0 })
      }, 'stops.ended')
      if (!ended) throw new HttpError('not_found', 'There is no such stop in this area.')
      return ended
    },
  }),
]
