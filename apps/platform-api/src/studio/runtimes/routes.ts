/**
 * The routes of the connected Runtimes (STU-12, `STUDIO_RUNTIME_ROUTES`; docs/agents/connect-studio.md). Every member may see them; Owners
 * and Admins connect, rename, take a key back and remove. A Runtime of another organisation is 404.
 *
 * Whoever looks after the Runtimes sees every package that works there. For everybody else, those of projects that are shut to them are left
 * out, also of the numbers (ORG-1).
 */
import { STUDIO_RUNTIME_LIMITS as L,  type STUDIO_RUNTIME_ROUTES } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../../authz/authorize.ts'
import { type Who } from '../../authz/own-roles.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { studioEnv } from '../env.ts'
import { actorOf } from '../projects/routes.ts'
import { shutReleases } from '../releases/store.ts'
import { createRuntime, deleteRuntime, lookAtDelete, newCode, oneRuntime, renameRuntime, takeKeyBack } from './service.ts'
import { listRuntimes, NOTHING_HIDDEN, readNumbers, runtimeJson, testRuntime, testRuntimeJson, type Hidden } from './store.ts'

const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const MANAGE = { action: 'studio.runtime.manage', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.runtime.* audit row in the transaction of the change (none when nothing changed)' } as const
const DAY_MS = 86_400_000

const day = (at: number): string => new Date(at).toISOString().slice(0, 10)

/** Whoever looks after the Runtimes sees every package that works there. For everybody else those of projects that are shut to them are left out. */
export const hiddenFor = async (tx: OrgTx, who: Who): Promise<Hidden> => (memberAllows(who, 'studio.runtime.manage') ? NOTHING_HIDDEN : shutReleases(tx))
const hiddenFrom = (ctx: RequestContext): Promise<Hidden> => hiddenFor(orgScope(ctx).tx, orgScope(ctx).standing)

export function studioRuntimeHandlers(deps: AppDeps): Handlers<typeof STUDIO_RUNTIME_ROUTES> {
  const env = studioEnv(deps)
  return {
    'studio.runtimes.list': {
      authz: VIEW,
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        const { tx } = orgScope(ctx)
        const own = await listRuntimes(tx)
        const ours = await testRuntime(tx)
        const hidden = await hiddenFrom(ctx)
        // in the organisation that has connected it, it is one of its own
        return { runtimes: own.map((row) => runtimeJson(row, deps.now(), hidden)), limit: L.runtimes, ours: ours && !own.some(({ id }) => id === ours.id) ? testRuntimeJson(ours, deps.now()) : null }
      },
    },
    'studio.runtimes.create': {
      authz: MANAGE,
      rateLimit: CHANGES,
      audit: OWN_ROWS,
      handle(ctx, { body }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return createRuntime(env, orgScope(ctx).tx, actorOf(ctx), body)
      },
    },
    'studio.runtimes.get': {
      authz: VIEW,
      rateLimit: READS,
      audit: null,
      handle: async (ctx, { params }) => runtimeJson(await oneRuntime(orgScope(ctx).tx, params.runtimeId), deps.now(), await hiddenFrom(ctx)),
    },
    'studio.runtimes.rename': {
      authz: MANAGE,
      rateLimit: CHANGES,
      audit: OWN_ROWS,
      handle: (ctx, { params, body }) => renameRuntime(env, orgScope(ctx).tx, actorOf(ctx), params.runtimeId, body),
    },
    'studio.runtimes.lookAtDelete': { authz: MANAGE, rateLimit: READS, audit: null, handle: (ctx, { params }) => lookAtDelete(orgScope(ctx).tx, params.runtimeId) },
    'studio.runtimes.delete': {
      authz: MANAGE,
      rateLimit: CHANGES,
      audit: OWN_ROWS,
      async handle(ctx, { params }) {
        await deleteRuntime(env, orgScope(ctx).tx, actorOf(ctx), params.runtimeId)
        return undefined
      },
    },
    'studio.runtimes.newCode': {
      authz: MANAGE,
      rateLimit: CHANGES,
      audit: OWN_ROWS,
      handle(ctx, { params }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return newCode(env, orgScope(ctx).tx, actorOf(ctx), params.runtimeId)
      },
    },
    'studio.runtimes.takeBack': {
      authz: MANAGE,
      rateLimit: CHANGES,
      audit: OWN_ROWS,
      handle: (ctx, { params }) => takeKeyBack(env, orgScope(ctx).tx, actorOf(ctx), params.runtimeId),
    },
    'studio.runtimes.numbers': {
      authz: VIEW,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        await oneRuntime(tx, params.runtimeId)
        const now = deps.now()
        // the day has begun already in the areas east of us
        return readNumbers(tx, params.runtimeId, day(now - (query.days - 1) * DAY_MS), day(now + 14 * 3_600_000), await hiddenFrom(ctx))
      },
    },
  }
}
