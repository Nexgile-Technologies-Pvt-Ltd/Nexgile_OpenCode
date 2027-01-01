/** BIG-3: the `specs.pageTakes.*` routes (packages/platform-client/src/schemas/specs-page-takes.ts), behind `specs.full_depth`. */
import type { SPECS_PAGE_TAKE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { specsCheckOf } from '../authz.ts'
import { actorOf, OWN_AUDIT, projectResource, READS, traceProject } from '../http.ts'
import { beginTake, getTake, takeAgain, undoTake, type Asker } from './service.ts'

/** Each one may make, or take back, a thousand pages. */
const PRESSES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }

export function pageTakeHandlers(deps: AppDeps): Handlers<typeof SPECS_PAGE_TAKE_ROUTES> {
  const asker = (ctx: RequestContext, projectId: string): Asker => {
    traceProject(ctx, projectId)
    return { userId: actorOf(ctx).userId, checkSpecs: specsCheckOf(deps), now: new Date(deps.now()) }
  }
  const press = { authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource }, rateLimit: PRESSES, audit: { none: OWN_AUDIT } } as const
  return {
    'specs.pageTakes.create': { ...press, handle: (ctx, { params, body }) => beginTake(orgScope(ctx).tx, asker(ctx, params.projectId), params.projectId, body) },
    'specs.pageTakes.get': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      handle: (ctx, { params }) => getTake(orgScope(ctx).tx, asker(ctx, params.projectId), params.projectId, params.takeId),
    },
    'specs.pageTakes.again': { ...press, handle: (ctx, { params }) => takeAgain(orgScope(ctx).tx, asker(ctx, params.projectId), params.projectId, params.takeId) },
    'specs.pageTakes.undo': { ...press, handle: (ctx, { params }) => undoTake(orgScope(ctx).tx, asker(ctx, params.projectId), params.projectId, params.takeId) },
  }
}
