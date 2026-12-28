/**
 * The routes of rounds of simulated users (QUA-4, `STUDIO_ROUND_ROUTES`; docs/agents/simulated-users.md), behind the switch `studio.gaps.qua`.
 * Every member sees them, and who may change the package starts and stops them, also those that somebody else started.
 */
import type { STUDIO_ROUND_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { actorOf } from '../projects/routes.ts'
import { judgeTalk, lookAtRound, type RoundEnv, roundList, startRound, stopRound, talkOf } from './service.ts'

/** The page looks at a round that runs every two seconds, in more than one window. */
const LOOKS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
/** Each one asks models for as much money as it may cost. */
const STARTS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const

export function studioRoundHandlers(deps: AppDeps): Handlers<typeof STUDIO_ROUND_ROUTES> {
  const env: RoundEnv = {
    audit: deps.auditSink, now: deps.now,
    encryptForOrg: (tx, ctx, plain) => deps.keys.encryptForOrg(tx, ctx, plain), decryptForOrg: (tx, ctx, value) => deps.keys.decryptForOrg(tx, ctx, value),
  }
  return {
    'studio.rounds.list': { authz: VIEW, rateLimit: LOOKS, audit: null, handle: (ctx, { params, query }) => roundList(env, orgScope(ctx).tx, params.projectId, query.before ?? null) },
    'studio.rounds.start': {
      authz: EDIT, rateLimit: STARTS, audit: { none: 'writes studio.runtime.ordered in the transaction of the change' },
      handle: (ctx, { params, body }) => startRound(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, body),
    },
    'studio.rounds.get': { authz: VIEW, rateLimit: LOOKS, audit: null, handle: (ctx, { params }) => lookAtRound(env, orgScope(ctx).tx, params.projectId, params.roundId) },
    'studio.rounds.stop': {
      authz: EDIT, rateLimit: CHANGES, audit: { none: 'writes studio.runtime.order_stopped in the transaction of the change (none when it was over)' },
      handle: (ctx, { params }) => stopRound(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.roundId),
    },
    'studio.rounds.talk': { authz: VIEW, rateLimit: LOOKS, audit: null, handle: (ctx, { params }) => talkOf(env, orgScope(ctx).tx, params.projectId, params.roundId, params.place) },
    'studio.rounds.judge': {
      authz: EDIT, rateLimit: CHANGES, audit: { none: 'what a person says of a conversation of a made-up user: who said it stands with it for 30 days' },
      handle: (ctx, { params, body }) => judgeTalk(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.roundId, params.place, body),
    },
  }
}
