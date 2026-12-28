/**
 * The routes of the locks on a project of Studio (ORG-4, `STUDIO_LOCK_ROUTES`; docs/agents/project-locks.md). Whoever sees a project sees what is
 * locked in it. Whoever manages it or approves its releases locks and unlocks, and whoever may change it asks for that.
 */
import type { STUDIO_LOCK_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { studioEnv } from '../env.ts'
import { actorOf, standingIn } from '../projects/routes.ts'
import { askToUnlock, lock, unlock, viewLocks, type LockActor, type LockEnv } from './service.ts'

const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const LOCK = { action: 'studio.project.lock', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.lock.* audit row in the transaction of the change (none when nothing changed)' } as const

const by = (ctx: RequestContext): LockActor => ({ ...actorOf(ctx), standing: standingIn(ctx) })

export function studioLockHandlers(deps: AppDeps): Handlers<typeof STUDIO_LOCK_ROUTES> {
  const env: LockEnv = { ...studioEnv(deps), notifier: deps.notifier }
  return {
    'studio.locks.list': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => viewLocks(env, orgScope(ctx).tx, by(ctx), params.projectId) },
    'studio.locks.lock': { authz: LOCK, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => lock(env, orgScope(ctx).tx, by(ctx), params.projectId, body) },
    'studio.locks.unlock': { authz: LOCK, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params }) => unlock(env, orgScope(ctx).tx, by(ctx), params.projectId, params.lockId) },
    'studio.locks.ask': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => askToUnlock(env, orgScope(ctx).tx, by(ctx), params.projectId, params.lockId, body.words) },
  }
}
