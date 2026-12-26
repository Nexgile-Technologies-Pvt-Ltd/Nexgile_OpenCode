/**
 * The routes of the tries of a draft (STU-10, `STUDIO_TRIES_ROUTES`; docs/agents/try-a-draft.md). Every member sees them, and who may edit
 * the package starts, answers and stops them, also those that somebody else started. An answer reaches a made-up person of the try in the
 * Runtime, and no approval of real work.
 */
import type { STUDIO_TRIES_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { actorOf } from '../projects/routes.ts'
import { inputOfTry, lookAtTry, sayToTry, startTries, stopTry, tryList, type TryEnv } from './service.ts'

/** The page looks once a second at each of up to four tries, in more than one window. */
export const LOOKS: RateLimitRule = { key: 'user', limit: 1_200, windowSeconds: 60 }
const READS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const STARTS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
const ANSWERS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const

export function studioTriesHandlers(deps: AppDeps): Handlers<typeof STUDIO_TRIES_ROUTES> {
  const env: TryEnv = {
    audit: deps.auditSink, now: deps.now,
    encryptForOrg: (tx, ctx, plain) => deps.keys.encryptForOrg(tx, ctx, plain), decryptForOrg: (tx, ctx, value) => deps.keys.decryptForOrg(tx, ctx, value),
  }
  return {
    'studio.tries.list': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params, query }) => tryList(orgScope(ctx).tx, params.projectId, query.before ?? null) },
    'studio.tries.start': {
      authz: EDIT, rateLimit: STARTS, audit: { none: 'writes studio.runtime.ordered for each try, in the transaction of the change' },
      handle: async (ctx, { params, body }) => ({ tries: await startTries(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, body) }),
    },
    'studio.tries.look': { authz: VIEW, rateLimit: LOOKS, audit: null, handle: (ctx, { params, query }) => lookAtTry(env, orgScope(ctx).tx, params.projectId, params.tryId, query.after) },
    'studio.tries.input': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => inputOfTry(env, orgScope(ctx).tx, params.projectId, params.tryId) },
    'studio.tries.say': {
      authz: EDIT, rateLimit: ANSWERS, audit: { none: 'an answer to a made-up person of a try on test systems: who gave it stands with the try for 30 days' },
      handle: (ctx, { params, body }) => sayToTry(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.tryId, body.what),
    },
    'studio.tries.stop': {
      authz: EDIT, rateLimit: ANSWERS, audit: { none: 'writes studio.runtime.order_stopped in the transaction of the change (none when it was over)' },
      handle: (ctx, { params }) => stopTry(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.tryId),
    },
  }
}
