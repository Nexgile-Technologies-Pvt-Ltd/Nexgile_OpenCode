/** SWI-2 (#2272): the routes of the tries (`packages/platform-client/src/schemas/specs-connection-tries.ts`), for whoever runs the product; 404 for everybody else (operators.ts). */
import type { CONNECTION_TRY_ROUTES } from '@nexgile/platform-client'
import { deniedError } from '../../authz/authorize.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { actorOf } from '../http.ts'
import { operatorOf } from './operators.ts'
import { checkStep, getTry, giveUp, listTries, startTry, switchPlace, type Operator } from './service.ts'

const LOOKS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** A look asks the other system. */
const CHECKS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }

export function connectionTryHandlers(deps: AppDeps): Handlers<typeof CONNECTION_TRY_ROUTES> {
  const signedIn = async (ctx: RequestContext) => (ctx.principal.kind === 'user' ? 'allow' : 'deny')
  const operator = async (ctx: RequestContext): Promise<Operator> => {
    const { userId, meta } = actorOf(ctx)
    const found = await operatorOf(deps, userId)
    if (!found) throw new ApiError('not_found')
    ctx.responseHeaders.set('Cache-Control', 'no-store')
    return {
      userId, email: found.email, meta: meta ?? {},
      async requireAdmin(orgId) {
        const result = await deps.authorizer.inOrg(ctx.principal, 'knowledge.connect', { orgId }, async () => undefined, { name: 'specs.connection_tries.admin' })
        if (!result.allowed) throw deniedError(result.decision, 'Only an Owner or Admin of an organisation can try a connection there.')
      },
    }
  }
  const look = { authz: signedIn, rateLimit: LOOKS, audit: null } as const
  const own = { authz: signedIn, rateLimit: CHANGES, audit: { none: 'writes admin.flag_changed and admin.connection_* in the transaction of the change' } } as const

  return {
    'me.connectionTries.list': {
      ...look,
      async handle(ctx) {
        await operator(ctx)
        return listTries(deps)
      },
    },
    'me.connectionTries.get': { ...look, handle: async (ctx, { params }) => getTry(deps, await operator(ctx), params.place) },
    'me.connectionTries.start': { ...own, handle: async (ctx, { params, body }) => startTry(deps, await operator(ctx), params.place, body.orgId) },
    'me.connectionTries.check': { ...own, rateLimit: CHECKS, handle: async (ctx, { params, body }) => checkStep(deps, await operator(ctx), params.place, params.step, body.answer) },
    'me.connectionTries.end': { ...own, handle: async (ctx, { params }) => giveUp(deps, await operator(ctx), params.place) },
    'me.connectionTries.switch': { ...own, handle: async (ctx, { params, body }) => switchPlace(deps, await operator(ctx), params.place, body) },
  }
}
