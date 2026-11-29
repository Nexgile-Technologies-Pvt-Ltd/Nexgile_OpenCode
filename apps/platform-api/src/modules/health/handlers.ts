/**
 * GET /healthz (`health.live`): the process is alive. GET /readyz (`health.ready`): every readiness check passes and
 * the process is not shutting down. Both are public and exempt from rate limits.
 */
import type { ROUTES } from '@nexgile/platform-client'
import type { AppDeps } from '../../http/deps.ts'
import { WithStatus, type HandlerDef } from '../../http/bind-routes.ts'

type Routes = typeof ROUTES

export function healthHandlers(deps: AppDeps): {
  'health.live': HandlerDef<Routes['health.live']>
  'health.ready': HandlerDef<Routes['health.ready']>
} {
  return {
    'health.live': {
      authz: { public: 'liveness probe for load balancers and orchestrators, which call it without credentials' },
      rateLimit: { exempt: 'load balancers probe it several times a second' },
      audit: null,
      async handle() {
        return { status: 'ok', version: deps.config.version }
      },
    },
    'health.ready': {
      authz: { public: 'readiness probe for load balancers and orchestrators, which call it without credentials' },
      rateLimit: { exempt: 'load balancers probe it several times a second' },
      audit: null,
      async handle(ctx) {
        if (deps.lifecycle.draining) return new WithStatus(503, { status: 'not_ready', checks: { shutdown: 'failed' } })
        const result = await deps.readiness.evaluate(ctx.log)
        if (result.ready) return { status: 'ready', checks: result.checks as Record<string, 'ok'> }
        return new WithStatus(503, { status: 'not_ready', checks: result.checks })
      },
    },
  }
}
