/**
 * The runner routes of the internal listener (PLT-15 step 2; control.ts does the work).
 *
 * POST /internal/v1/runner/register    runner.register    bootstrap token   5 per 10 minutes per instance
 * GET  /internal/v1/runner/workspace   runner.workspace   session token     60 per hour per instance
 * POST /internal/v1/runner/refresh     runner.refresh     session token     10 per hour per instance
 * POST /internal/v1/runner/heartbeat   runner.heartbeat   session token     6 per minute per instance
 *
 * The binder authenticates with `deps.runnerControl.authenticator` (bind-routes.ts) and counts the limits per runner
 * instance (`key: 'runner'`). A route another issue adds under `/internal/v1/runner/` (WEB-14, WEB-16, WEB-17) uses
 * `runnerRoute` below, so it gets the same credential and workspace rule. Answers that carry a token are `no-store`.
 */
import type { ROUTES } from '@nexgile/platform-client'
import type { AuthzDecision, HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext, RunnerPrincipal } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { REGISTER_ROUTE_ID, type RunnerRequestMeta } from './control.ts'

type Routes = typeof ROUTES

/** Only a runner, with the credential kind of the route (the bootstrap token on `register` only). */
export async function runnerRoute(ctx: RequestContext): Promise<AuthzDecision> {
  const p = ctx.principal
  if (p.kind !== 'runner') return 'deny'
  return p.credential === (ctx.route.id === REGISTER_ROUTE_ID ? 'bootstrap' : 'session') ? 'allow' : 'deny'
}

export function runnerPrincipal(ctx: RequestContext): RunnerPrincipal {
  if (ctx.principal.kind !== 'runner') throw new ApiError('unauthenticated')
  return ctx.principal
}

export function runnerMeta(ctx: RequestContext): RunnerRequestMeta {
  return { requestId: ctx.requestId, clientIp: ctx.clientIp, userAgent: ctx.headers.get('user-agent'), log: ctx.log }
}

const OWN_AUDIT = 'the handler writes its audit row (runner.registered, runner.register_refused, runner.token_refreshed) in its own transaction'

export function runnerControlHandlers(deps: AppDeps): {
  'runner.register': HandlerDef<Routes['runner.register']>
  'runner.workspace': HandlerDef<Routes['runner.workspace']>
  'runner.refresh': HandlerDef<Routes['runner.refresh']>
  'runner.heartbeat': HandlerDef<Routes['runner.heartbeat']>
} {
  const control = () => deps.runnerControl
  const noStore = (ctx: RequestContext) => ctx.responseHeaders.set('Cache-Control', 'no-store')
  return {
    'runner.register': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 5, windowSeconds: 600 },
      audit: { none: OWN_AUDIT },
      async handle(ctx, input) {
        noStore(ctx)
        return control().register(runnerPrincipal(ctx), input.body, runnerMeta(ctx))
      },
    },
    'runner.workspace': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 60, windowSeconds: 3600 },
      audit: null,
      async handle(ctx) {
        noStore(ctx)
        return control().workspace(runnerPrincipal(ctx))
      },
    },
    'runner.refresh': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 10, windowSeconds: 3600 },
      audit: { none: OWN_AUDIT },
      async handle(ctx) {
        noStore(ctx)
        return control().refresh(runnerPrincipal(ctx), runnerMeta(ctx))
      },
    },
    'runner.heartbeat': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 6, windowSeconds: 60 },
      audit: { none: 'a heartbeat reports state and changes no setting: runner_heartbeats keeps the latest one per instance' },
      async handle(ctx, input) {
        return control().heartbeat(runnerPrincipal(ctx), input.body, runnerMeta(ctx))
      },
    },
  }
}
