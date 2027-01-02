/** The switches that stop runs, agents and tools. docs/agents/stops.md says what each of them does. */
import type { NewStop, NoStop, OpenStop as HeldStop, StoppedBy } from '@nexgile/agent-runtime/stops'
import { listRuns } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { HttpError, type HttpErrorCode } from '../http/errors.ts'
import { Id, reason } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { runsOf, seesAllRuns } from '../runs/may-see.ts'
import { coveredNow } from '../stop-names.ts'

const COVERS = ['run', 'agent', 'workflow', 'release', 'tool', 'connection', 'model', 'area'] as const
const FORMS = ['pause', 'end'] as const

const Stop = z.object({
  stopId: Id,
  /** `runtime`: everything, set on the server. */
  covers: z.enum([...COVERS, 'runtime']),
  /** Null for the area and the whole Runtime. */
  id: z.string().nullable(),
  form: z.enum(FORMS),
  /** Of a model or a connection: the reserve model answers in its place. */
  allowsReserve: z.boolean(),
  reason: z.string(),
  /** The id of a person, `key:<id>` of an access key, or `server:<name>`. */
  by: z.string(),
  at: z.iso.datetime(),
})

const OpenStop = Stop.extend({
  /** Null: this person is not here any more. */
  byName: z.string().nullable(),
  /** Open runs that it covers. Null for an agent, a tool, a connection and a model: nobody knows before which runs come to them. Null also for a caller who sees only their own runs. */
  openRuns: z.number().nullable(),
  /** Runs that wait at it now. Null for a caller who sees only their own runs. */
  waitingRuns: z.number().nullable(),
  /**
   * The actions that were at a business system when it was set, and how they ended. A stop does not break them off. Null for a model, and for a
   * caller who sees only their own runs.
   */
  actions: z.object({ /** Still there. */ running: z.number(), done: z.number(), failed: z.number(), /** Nobody can say whether they happened. */ unknown: z.number() }).nullable(),
  /** When its author got the email that it still holds. */
  remindedAt: z.iso.datetime().nullable(),
})

function whoOf(caller: Caller): StoppedBy {
  if (caller.kind === 'nobody') throw new HttpError('not_signed_in', 'Sign in first, or send an access key.')
  return { kind: caller.kind, id: caller.id }
}

const REFUSED: Record<NoStop['code'], { code: HttpErrorCode; field: string }> = {
  no_such_run: { code: 'not_found', field: 'id' },
  no_such_release: { code: 'not_found', field: 'id' },
  run_is_over: { code: 'conflict', field: 'id' },
  only_runs_end: { code: 'bad_request', field: 'form' },
  no_reserve: { code: 'bad_request', field: 'allowsReserve' },
}

/** Why a run of theirs does not go on, without a word about the runs of others. */
async function holdingOwnRuns({ store }: Runtime, area: string, caller: Caller, stops: readonly HeldStop[]): Promise<Array<z.input<typeof OpenStop>>> {
  const own = { ...runsOf(caller, area), states: ['queued', 'running', 'waiting', 'paused'] } as const
  const named = (kind: 'run' | 'workflow'): string[] => [...new Set(stops.flatMap(({ covers, id }) => (covers === kind && id !== null ? [id] : [])))]
  // asked for what is stopped, and not for their runs: somebody can have thousands that are open
  const { runs, workflows } = await store.inArea(area, async (tx) => {
    const [runs, workflows] = [new Set((await listRuns(tx, { ...own, ids: named('run') })).map(({ id }) => id)), new Set<string>()]
    for (const workflow of named('workflow')) if ((await listRuns(tx, { ...own, workflow, limit: 1 })).length > 0) workflows.add(workflow)
    return { runs, workflows }
  }, 'stops.own')
  const isTheirs = ({ covers, id }: HeldStop): boolean => covers === 'area' || covers === 'runtime' || (id !== null && (covers === 'run' ? runs.has(id) : covers === 'workflow' && workflows.has(id)))
  return stops.filter(isTheirs).map((stop) => ({ ...stop, openRuns: null, waitingRuns: null, actions: null }))
}

export const stopRoutes = [
  route({
    id: 'stops.list',
    method: 'GET',
    path: '/api/v1/areas/:area/stops',
    who: { kind: 'any_role' },
    summary: 'The stops that hold in the area now, the oldest first, those of the whole Runtime too, how many runs wait at each, and what became of the actions that were at work. Whoever has only a role that a package names gets those that hold their own runs.',
    answer: z.object({ stops: z.array(OpenStop) }),
    handle: async ({ runtime, area, caller }) => {
      const stops = await runtime.switches.list(area)
      return { stops: seesAllRuns(caller, area) ? stops : await holdingOwnRuns(runtime, area, caller, stops) }
    },
  }),
  route({
    id: 'stops.set',
    method: 'POST',
    path: '/api/v1/areas/:area/stops',
    who: { kind: 'roles', roles: ['operator'] },
    summary: 'Stops a run, an agent, a workflow, the runs of a release, a tool, a connection, a model or the area, from this moment on. "pause" lets nothing new begin; "end" cancels the runs too. A name that nothing in the area has now is taken all the same, and the answer says so.',
    body: z
      .strictObject({
        covers: z.enum(COVERS, { error: `is not one of ${COVERS.join(', ')}. Only the command on the server stops the whole Runtime` }),
        id: Id.nullish(),
        form: z.enum(FORMS),
        allowsReserve: z.boolean().optional(),
        reason: reason('say why you stop it'),
      })
      .superRefine(({ covers, id }, context) => {
        if (covers === 'area' && id != null) context.addIssue({ code: 'custom', path: ['id'], message: 'is not for the area: the path names it' })
        if (covers !== 'area' && id == null) context.addIssue({ code: 'custom', path: ['id'], message: `is missing: say which ${covers}` })
      }),
    status: 201,
    errors: ['conflict'],
    answer: z.object({
      stop: Stop,
      /** False: nothing in the area has this name now, so the stop holds nothing until something has it. Null: nobody could look. */
      covered: z.boolean().nullable(),
      /** What to do about it, in a sentence. Null when it covers something. */
      message: z.string().nullable(),
      /** What is there, and has a name like it. */
      didYouMean: z.object({ covers: z.enum(COVERS), id: z.string() }).nullable(),
    }),
    handle: async ({ runtime, area, caller, body }) => {
      const { covers, id = null, form, allowsReserve = false } = body
      const stop: NewStop = { covers, id, form, allowsReserve, reason: body.reason }
      const result = await runtime.switches.set(area, stop, whoOf(caller))
      if (result.kind === 'refused') {
        const { code, field } = REFUSED[result.code]
        throw new HttpError(code, result.message, code === 'bad_request' ? { fields: [{ field, message: result.message }] } : {})
      }
      runtime.log.info('stop_set', { stop: result.stop.stopId, covers, id, form, by: result.stop.by })
      return { stop: result.stop, ...(await coveredNow(runtime, area, stop)) }
    },
  }),
  route({
    id: 'stops.lift',
    method: 'DELETE',
    path: '/api/v1/areas/:area/stops/:stop',
    who: { kind: 'roles', roles: ['operator'] },
    summary: 'Takes a stop away. What waited goes on by itself, unless another stop covers it.',
    params: z.object({ area: z.string(), stop: Id }),
    body: z.strictObject({ reason: reason('say why it may go on') }),
    errors: ['conflict'],
    answer: null,
    handle: async ({ runtime, area, caller, params, body }) => {
      switch (await runtime.switches.lift(area, params.stop, body.reason, whoOf(caller))) {
        case 'lifted':
          return runtime.log.info('stop_lifted', { stop: params.stop })
        case 'over':
          throw new HttpError('conflict', 'This stop is over already.', { reason: 'over' })
        case 'of_the_runtime':
          throw new HttpError('conflict', 'This stop is for the whole Runtime. It was set on the server, and is taken away there.', { reason: 'of_the_runtime' })
        case 'not_found':
          throw new HttpError('not_found', 'There is no such stop in this area.')
      }
    },
  }),
]
