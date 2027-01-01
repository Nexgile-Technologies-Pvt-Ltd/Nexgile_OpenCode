/** The routes of the list of all work (`packages/platform-client/src/schemas/all-work.ts`) and what a runner tells of its own. What happens is in `service.ts`. */
import type { ROUTES } from '@nexgile/platform-client'
import type { RUNNER_ROUTES } from '@nexgile/platform-client/internal'
import { orgScope } from '../../authz/authorize.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { moverOf } from '../../modules/chat-moves/handlers.ts'
import { runnerPrincipal, runnerRoute } from '../../modules/runners/control-handlers.ts'
import { answerWork, listWork, takeFromRunner, waitingFor } from './service.ts'

type Handled = 'allWork.list' | 'allWork.waiting' | 'allWork.answer'
type OfRunner = 'runner.allWork'

/** An open page asks every few seconds, and a person has more than one open. */
const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** One call a second, and at the start the whole list in calls of 100. */
const TELLS: RateLimitRule = { key: 'runner', limit: 180, windowSeconds: 60 }

const personOf = (ctx: RequestContext) => moverOf(ctx, 'This is the list of a person, which a service token does not have.')

export function allWorkHandlers(deps: AppDeps): { [K in Handled]: HandlerDef<(typeof ROUTES)[K]> } & { [K in OfRunner]: HandlerDef<(typeof RUNNER_ROUTES)[K]> } {
  return {
    'allWork.list': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId' }, rateLimit: READS, audit: null,
      handle(ctx, { query }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return listWork(orgScope(ctx).tx, personOf(ctx).userId, query)
      },
    },
    'allWork.waiting': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId' }, rateLimit: READS, audit: null,
      handle(ctx) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return waitingFor(orgScope(ctx).tx, personOf(ctx).userId)
      },
    },
    'allWork.answer': {
      authz: { action: 'workspace.list', orgFrom: 'params.orgId', transaction: 'authz-only' }, rateLimit: WRITES,
      audit: { none: 'the module writes workspace.work_answered when the answer counts' },
      handle: (ctx, { params, body }) => answerWork(deps, params, personOf(ctx), body),
    },
    'runner.allWork': {
      authz: runnerRoute, rateLimit: TELLS,
      audit: { none: 'what the chats of the workspace are now, for the people who may open them anyway' },
      handle(ctx, { body }) {
        const { orgId, workspaceId, runnerInstanceId } = runnerPrincipal(ctx)
        return takeFromRunner(deps, { orgId, workspaceId, runnerInstanceId }, body)
      },
    },
  }
}
