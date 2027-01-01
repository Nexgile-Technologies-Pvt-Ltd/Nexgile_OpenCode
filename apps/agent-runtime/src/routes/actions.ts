/**
 * What was done in a business system, and taking it back (GTW-1). An action is named by its receipt. The gateway takes it back as an action
 * of its own, with its own policy, limit, approval and check, in the name of the operator (docs/agents/gateway.md).
 */
import { getPersonInArea } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { Id } from '../http/fields.ts'
import { route, type RouteContext } from '../http/routes.ts'
import { ActionView, actionView } from '../runs/action-view.ts'
import { personOf } from './people.ts'

const ActionPath = z.object({ area: z.string(), action: Id })

const Outcome = z.enum([
  'done',
  /** Somebody was faster: it is taken back already, or that is on its way. */
  'done_before',
  /** Another person has to approve it first. Then ask again. */
  'waiting',
  /** It was sent, and nobody knows whether it happened: a person has to look. */
  'unknown',
  /** Nothing happened. `problem` says why. */
  'refused',
])

async function viewOf({ runtime, area, caller }: Pick<RouteContext, 'runtime' | 'area' | 'caller'>, attemptId: string): Promise<ActionView> {
  const look = await runtime.gateway.lookAtUndo({ areaId: area, attemptId })
  // the roles as they are now, which can be fewer than at the sign-in
  const person = look && (await runtime.store.inArea(area, (tx) => getPersonInArea(tx, personOf(caller).id), 'actions.person'))
  const view = look && (await actionView(runtime, area, look, person?.roles.includes('operator') ?? false))
  if (!view) throw new HttpError('not_found', 'There is no such action in this area.')
  return view
}

export const actionRoutes = [
  route({
    id: 'actions.get',
    method: 'GET',
    path: '/api/v1/areas/:area/actions/:action',
    who: { kind: 'roles', roles: ['operator', 'auditor'], people: true },
    summary: 'One action by its receipt: what was sent and answered, whether it can be taken back and with which values, and who has done so already.',
    params: ActionPath,
    answer: ActionView,
    handle: (ctx) => viewOf(ctx, ctx.params.action),
  }),
  route({
    id: 'actions.undo',
    method: 'POST',
    path: '/api/v1/areas/:area/actions/:action/undo',
    who: { kind: 'roles', roles: ['operator'], people: true },
    summary: 'Takes back what an action did, with the action that its package names for that, in the name of the person who asks. It happens once. When it needs an approval, ask again after the yes.',
    params: ActionPath,
    errors: ['conflict'],
    answer: z.object({ outcome: Outcome, problem: z.object({ code: z.string(), message: z.string() }).nullable(), action: ActionView }),
    async handle(ctx) {
      const { runtime, area, params, caller } = ctx
      // also: it exists
      await viewOf(ctx, params.action)
      const person = personOf(caller).id
      // whoever goes away does not stop it: what is at the business system cannot be called back
      const result = await runtime.gateway.undo({ areaId: area, attemptId: params.action, person })
      const action = await viewOf(ctx, params.action)
      runtime.log.info('undo_asked', { action: params.action, by: person, result: result.kind, ...('code' in result ? { code: result.code } : {}) })
      switch (result.kind) {
        case 'done':
          return { outcome: 'done' as const, problem: null, action }
        case 'undone_before':
          return { outcome: 'done_before' as const, problem: null, action }
        case 'waiting':
          return { outcome: 'waiting' as const, problem: null, action }
        case 'unknown':
          return { outcome: 'unknown' as const, problem: null, action }
        case 'refused':
        case 'failed':
          return { outcome: 'refused' as const, problem: { code: result.code, message: result.message }, action }
        case 'needs_access':
          throw new HttpError('conflict', 'Taking this back needs an account of your own. Connect it first.', { reason: 'needs_access' })
      }
    },
  }),
]
