/** The switches that stop runs, agents and tools. docs/agents/stops.md says what each of them does. */
import type { NewStop, NoStop, StoppedBy } from '@nexgile/agent-runtime/stops'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { HttpError, type HttpErrorCode } from '../http/errors.ts'
import { Id, reason } from '../http/fields.ts'
import { route } from '../http/routes.ts'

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
  /** Open runs that it covers. Null for an agent, a tool, a connection and a model: nobody knows before which runs come to them. */
  openRuns: z.number().nullable(),
  /** Runs that wait at it now. */
  waitingRuns: z.number(),
  /**
   * The actions that were at a business system when it was set, and how they ended. A stop does not break them off. Null for a model.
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

export const stopRoutes = [
  route({
    id: 'stops.list',
    method: 'GET',
    path: '/api/v1/areas/:area/stops',
    who: { kind: 'any_role' },
    summary: 'The stops that hold in the area now, the oldest first, those of the whole Runtime too, how many runs wait at each, and what became of the actions that were at work.',
    answer: z.object({ stops: z.array(OpenStop) }),
    handle: async ({ runtime, area }) => ({ stops: await runtime.switches.list(area) }),
  }),
  route({
    id: 'stops.set',
    method: 'POST',
    path: '/api/v1/areas/:area/stops',
    who: { kind: 'roles', roles: ['operator'] },
    summary: 'Stops a run, an agent, a workflow, the runs of a release, a tool, a connection, a model or the area, from this moment on. "pause" lets nothing new begin; "end" cancels the runs too.',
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
    answer: z.object({ stop: Stop }),
    handle: async ({ runtime, area, caller, body }) => {
      const { covers, id = null, form, allowsReserve = false } = body
      const stop: NewStop = { covers, id, form, allowsReserve, reason: body.reason }
      const result = await runtime.switches.set(area, stop, whoOf(caller))
      if (result.kind === 'refused') {
        const { code, field } = REFUSED[result.code]
        throw new HttpError(code, result.message, code === 'bad_request' ? { fields: [{ field, message: result.message }] } : {})
      }
      runtime.log.info('stop_set', { stop: result.stop.stopId, covers, id, form, by: result.stop.by })
      return { stop: result.stop }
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
          throw new HttpError('conflict', 'This stop is over already.')
        case 'of_the_runtime':
          throw new HttpError('conflict', 'This stop is for the whole Runtime. It was set on the server, and is taken away there.')
        case 'not_found':
          throw new HttpError('not_found', 'There is no such stop in this area.')
      }
    },
  }),
]
