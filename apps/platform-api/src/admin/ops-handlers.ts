/**
 * The operator routes (packages/platform-client/src/internal/ops.ts): on the internal listener only, under
 * `/internal/v1/ops/`, and bound only while PLATFORM_OPERATOR_TOKEN is set. The binder's authentication answers 401
 * without the operator token and 400 without the `X-Nexgile-Operator` header; the rule below admits only that
 * operator.
 *
 *   ops.launchStatus  GET /internal/v1/ops/launch-status  OPS-10 step 2 (launch-status.ts); reads only, so no audit
 */
import type { ROUTES } from '@nexgile/platform-client'
import type { HandlerDef } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { buildLaunchStatus, LaunchStatusUnavailable } from './launch-status.ts'

type Routes = typeof ROUTES

const operatorOnly = async (ctx: RequestContext) => (ctx.principal.kind === 'operator' ? 'allow' : 'deny') as 'allow' | 'deny'

export function opsHandlers(deps: AppDeps): { 'ops.launchStatus': HandlerDef<Routes['ops.launchStatus']> } {
  return {
    'ops.launchStatus': {
      authz: operatorOnly,
      // launch:check asks once per run; the counts read every organisation, so a loop cannot load the database.
      rateLimit: { key: 'global', limit: 30, windowSeconds: 60 },
      audit: null,
      async handle(ctx) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        try {
          return await buildLaunchStatus(deps)
        } catch (err) {
          if (err instanceof LaunchStatusUnavailable) throw new ApiError('unavailable', err.message)
          throw err
        }
      },
    },
  }
}
