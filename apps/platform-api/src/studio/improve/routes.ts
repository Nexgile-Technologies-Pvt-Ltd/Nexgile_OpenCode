/**
 * The routes of what went wrong and of the changes for it (QUA-5, `STUDIO_IMPROVE_ROUTES`; docs/agents/improve.md), behind the switch
 * `studio.gaps.qua`. Every member sees them. Who may change the package lets a Runtime look and try, and takes a change over or says no.
 */
import type { STUDIO_IMPROVE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { studioEnv } from '../env.ts'
import { actorOf } from '../projects/routes.ts'
import { allowAgain, type ImproveEnv, improvePage, lookAtChange, refuseChange, startChange, startLook, stopImproving, takeChange } from './service.ts'

/** The page looks at what is under way every two seconds, in more than one window. */
const LOOKS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
/** Each one asks models for as much money as it may cost. */
const STARTS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
const ORDERED = { none: 'writes studio.runtime.ordered in the transaction of the change' } as const
const OWN_ROWS = { none: 'writes its own studio.* audit row in the transaction of the change (none when nothing changed)' } as const

export function studioImproveHandlers(deps: AppDeps): Handlers<typeof STUDIO_IMPROVE_ROUTES> {
  const env: ImproveEnv = {
    ...studioEnv(deps), encryptForOrg: (tx, ctx, plain) => deps.keys.encryptForOrg(tx, ctx, plain), decryptForOrg: (tx, ctx, value) => deps.keys.decryptForOrg(tx, ctx, value),
  }
  return {
    'studio.improve.page': { authz: VIEW, rateLimit: LOOKS, audit: null, handle: (ctx, { params }) => improvePage(env, orgScope(ctx).tx, params.projectId) },
    'studio.improve.look': { authz: EDIT, rateLimit: STARTS, audit: ORDERED, handle: (ctx, { params, body }) => startLook(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, body) },
    'studio.improve.start': { authz: EDIT, rateLimit: STARTS, audit: ORDERED, handle: (ctx, { params, body }) => startChange(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, body) },
    'studio.improve.get': { authz: VIEW, rateLimit: LOOKS, audit: null, handle: (ctx, { params }) => lookAtChange(env, orgScope(ctx).tx, params.projectId, params.changeId) },
    'studio.improve.stop': {
      authz: EDIT, rateLimit: CHANGES, audit: { none: 'writes studio.runtime.order_stopped in the transaction of the change (none when it was over)' },
      async handle(ctx, { params }) {
        await stopImproving(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.orderId)
        return undefined
      },
    },
    'studio.improve.take': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => takeChange(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.changeId, body.newestVersion) },
    'studio.improve.refuse': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => refuseChange(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.changeId, body.why) },
    'studio.improve.allow': {
      authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params }) {
        await allowAgain(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.decisionId)
        return undefined
      },
    },
  }
}
