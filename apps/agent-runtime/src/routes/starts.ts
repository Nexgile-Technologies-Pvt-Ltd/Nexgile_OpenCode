/** Starting a run (RTM-7): by a person, and by a program with an access key. docs/agents/starts.md is the page. */
import type { StartRefusal, StartRefused } from '@nexgile/agent-runtime/triggers'
import { z } from 'zod'
import { HttpError, type HttpErrorCode } from '../http/errors.ts'
import { Id } from '../http/fields.ts'
import { route } from '../http/routes.ts'

const CODES: Record<StartRefusal, HttpErrorCode> = {
  no_such_workflow: 'not_found',
  not_started_this_way: 'conflict',
  say_which: 'bad_request',
  release_revoked: 'conflict',
  release_unusable: 'conflict',
  input_wrong: 'bad_request',
  no_case_key: 'bad_request',
  case_key_hidden: 'bad_request',
  content_refused: 'bad_request',
  other_input: 'conflict',
  busy: 'unavailable',
}

export const refusedStart = ({ reason, message, fields }: StartRefused): HttpError => new HttpError(CODES[reason], message, { reason, ...(fields ? { fields } : {}) })

/** The name that a caller gives to a request, so that it can send it again after an answer that did not arrive. */
function idempotencyKey(request: Request): string | undefined {
  const key = request.headers.get('idempotency-key')
  if (key === null) return undefined
  if (key === '' || key.length > 255) throw new HttpError('bad_request', 'An Idempotency-Key has between 1 and 255 characters.')
  return key
}

const Started = z.object({ runId: Id, /** False: the case had this run already, and nothing was started. */ isNew: z.boolean() })

export const startRoutes = [
  route({
    id: 'runs.start',
    method: 'POST',
    path: '/api/v1/areas/:area/workflows/:workflow/runs',
    who: { kind: 'roles', roles: ['operator', 'builder'] },
    summary: 'Starts a run of the active release, and answers before its work begins. The same case gives the run that is there. With the header Idempotency-Key, the same request can be sent again.',
    params: z.object({ area: z.string(), workflow: Id }),
    body: z.strictObject({
      input: z.record(z.string(), z.unknown()),
      /** Only needed when two packages have a workflow of this name. */
      package: Id.optional(),
      /** Only needed when the workflow has several starts of this kind. */
      trigger: Id.optional(),
      /** The run acts in the name and with the rights of the person who calls. */
      inMyName: z.boolean().optional(),
    }),
    answer: { own: '201: the run is new. 200: the case had this run already.', json: { 200: Started, 201: Started } },
    errors: ['conflict', 'unavailable'],
    async handle({ runtime, request, caller, area, params, body }) {
      if (caller.kind === 'nobody') throw new HttpError('not_signed_in', 'Sign in first, or send an access key.')
      if (body.inMyName && caller.kind !== 'person') throw new HttpError('bad_request', 'An access key has no rights of a person. Leave out "inMyName".')
      const { input, package: name, trigger, inMyName } = body
      const result = await runtime.starts.start({
        areaId: area, workflow: params.workflow, package: name, trigger, input, idempotencyKey: idempotencyKey(request),
        by: { kind: caller.kind === 'person' ? 'person' : 'api', id: caller.id }, inTheirName: inMyName,
      })
      if (result.kind === 'refused') throw refusedStart(result)
      const { runId, isNew } = result
      return Response.json(Started.parse({ runId, isNew }), { status: isNew ? 201 : 200 })
    },
  }),
]
