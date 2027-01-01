/**
 * The routes of better texts for tools (TOL-3, `STUDIO_TOOL_TEXTS_ROUTES`; docs/agents/tool-texts.md). Everybody who sees the project sees the proposals; who
 * may change its files starts them, measures and takes them over. While `studio.gaps.cnx` is off, no route answers.
 */
import type { STUDIO_TOOL_TEXTS_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { ApiError } from '../../http/errors.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { assistantEnvOf } from '../assistant/routes.ts'
import { actorOf } from '../projects/routes.ts'
import { estimate, leave, list, look, start, take, work } from './service.ts'

const FLAG = 'studio.gaps.cnx'

/** The page looks again every two seconds while the model works. */
const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
const LOOKS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const STARTS: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 3_600 }
const DECISIONS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
/** The decision has a transaction of its own: the runner is told after its commit. */
const EDIT_APART = { ...EDIT, transaction: 'authz-only' } as const
const OWN_ROWS = { none: 'writes its own studio.* audit row in the transaction of the change' } as const

export function studioToolTextsHandlers(deps: AppDeps): Handlers<typeof STUDIO_TOOL_TEXTS_ROUTES> {
  const env = assistantEnvOf(deps)
  const requireOpen = (orgId: string, userId: string): void => {
    if (!deps.flags.isEnabled(FLAG, { orgId, userId })) throw new ApiError('feature_disabled', 'Better texts for tools are not open yet.', { details: { flag: FLAG } })
  }

  return {
    'studio.toolTexts.get': {
      authz: VIEW,
      rateLimit: READS,
      audit: null,
      handle(ctx, { params, query }) {
        requireOpen(params.orgId, actorOf(ctx).userId)
        return look(orgScope(ctx).tx, params.projectId, query)
      },
    },
    'studio.toolTexts.calls': {
      authz: VIEW,
      rateLimit: READS,
      audit: null,
      handle(ctx, { params, query }) {
        requireOpen(params.orgId, actorOf(ctx).userId)
        return list(orgScope(ctx).tx, params.projectId, query)
      },
    },
    'studio.toolTexts.estimate': {
      authz: EDIT,
      rateLimit: LOOKS,
      audit: { none: 'changes nothing: it says what a round would cost' },
      handle(ctx, { params, body }) {
        requireOpen(params.orgId, actorOf(ctx).userId)
        return estimate(env, orgScope(ctx).tx, params.projectId, body)
      },
    },
    'studio.toolTexts.start': {
      authz: EDIT_APART,
      rateLimit: STARTS,
      audit: OWN_ROWS,
      handle(ctx, { params, body }) {
        requireOpen(params.orgId, actorOf(ctx).userId)
        return start(env, params.orgId, actorOf(ctx), params.projectId, body)
      },
    },
    'studio.toolTexts.work': {
      authz: EDIT_APART,
      rateLimit: STARTS,
      audit: OWN_ROWS,
      handle(ctx, { params, body }) {
        requireOpen(params.orgId, actorOf(ctx).userId)
        return work(env, params.orgId, actorOf(ctx), params.projectId, params.roundId, body)
      },
    },
    'studio.toolTexts.take': {
      authz: EDIT,
      rateLimit: DECISIONS,
      audit: OWN_ROWS,
      handle(ctx, { params, body }) {
        requireOpen(params.orgId, actorOf(ctx).userId)
        return take(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, body)
      },
    },
    'studio.toolTexts.leave': {
      authz: EDIT,
      rateLimit: DECISIONS,
      audit: OWN_ROWS,
      handle(ctx, { params, body }) {
        requireOpen(params.orgId, actorOf(ctx).userId)
        return leave(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, body)
      },
    },
  }
}
