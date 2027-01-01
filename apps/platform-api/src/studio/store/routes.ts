/**
 * The routes of Studio's app store (#1775, `STUDIO_STORE_ROUTES`; docs/agents/app-store.md). Every member sees what is approved. Owners, Admins
 * and Editors put projects in and begin with one; Owners, Admins and Studio approvers approve, withdraw and delete.
 */
import type { STUDIO_STORE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { studioEnv } from '../env.ts'
import { givenIsOn } from '../given/env.ts'
import { actorOf } from '../projects/routes.ts'
import { type Beside, type Caller, compareStore, decide, deleteFromStore, listStore, originOf, packageOf, putIn, takeBack, takeNewer, useFromStore, withdraw } from './service.ts'

const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
/** Answers with all files of a package, or reads them. */
const PACKAGES: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const CREATE = { action: 'studio.project.create', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
const APPROVE = { action: 'studio.store.approve', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.* audit row in the transaction of the change (none when nothing changed)' } as const

const callerOf = (ctx: RequestContext): Caller => ({ ...actorOf(ctx), approves: memberAllows(orgScope(ctx).standing, 'studio.store.approve') })

export function studioStoreHandlers(deps: AppDeps): Handlers<typeof STUDIO_STORE_ROUTES> {
  const env = { ...studioEnv(deps), notifier: deps.notifier }
  const besideOf = (ctx: RequestContext): Beside => {
    const who = { orgId: orgScope(ctx).orgId, userId: callerOf(ctx).userId }
    return { industries: deps.flags.isEnabled('studio.gaps.lib', who), given: givenIsOn(deps, who) }
  }
  return {
    'studio.store.list': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx) => listStore(orgScope(ctx).tx, callerOf(ctx)) },
    'studio.store.putIn': { authz: CREATE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { body }) => putIn(env, orgScope(ctx).tx, callerOf(ctx), body) },
    'studio.store.use': { authz: CREATE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { body }) => useFromStore(env, orgScope(ctx).tx, callerOf(ctx), besideOf(ctx), body) },
    'studio.store.delete': {
      authz: APPROVE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params }) {
        await deleteFromStore(env, orgScope(ctx).tx, callerOf(ctx), params.entryId)
        return undefined
      },
    },
    'studio.store.withdraw': { authz: APPROVE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params }) => withdraw(env, orgScope(ctx).tx, callerOf(ctx), params.entryId, 'out') },
    'studio.store.bringBack': { authz: APPROVE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params }) => withdraw(env, orgScope(ctx).tx, callerOf(ctx), params.entryId, 'in') },
    'studio.store.compare': { authz: VIEW, rateLimit: PACKAGES, audit: null, handle: (ctx, { params, query }) => compareStore(orgScope(ctx).tx, callerOf(ctx), params.entryId, query) },
    'studio.store.package': { authz: VIEW, rateLimit: PACKAGES, audit: null, handle: (ctx, { params }) => packageOf(orgScope(ctx).tx, callerOf(ctx), params.entryId, params.number) },
    'studio.store.decide': { authz: APPROVE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => decide(env, orgScope(ctx).tx, callerOf(ctx), params.entryId, params.number, body) },
    'studio.store.takeBack': {
      authz: CREATE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params }) {
        await takeBack(env, orgScope(ctx).tx, callerOf(ctx), params.entryId, params.number)
        return undefined
      },
    },
    'studio.store.origin': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => originOf(orgScope(ctx).tx, callerOf(ctx), besideOf(ctx), params.projectId) },
    'studio.store.take': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => takeNewer(env, orgScope(ctx).tx, callerOf(ctx), besideOf(ctx), params.projectId, body) },
  }
}
