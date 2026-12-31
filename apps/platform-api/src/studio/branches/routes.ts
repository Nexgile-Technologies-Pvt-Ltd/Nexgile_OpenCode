/**
 * The routes of the branches of a project of Studio (BLD-8, `STUDIO_BRANCH_ROUTES`; docs/agents/branches.md), behind the switch
 * `studio.gaps.lib`. Whoever sees the project sees its branches. Whoever may change it makes, renames and deletes them, and whoever manages it
 * says which ones are protected and which may be released.
 */
import type { STUDIO_BRANCH_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { studioEnv } from '../env.ts'
import { actorOf, standingIn } from '../projects/routes.ts'
import { bringBackBranch, changeName, changeRules, deleteBranch, makeBranch, takeInOutside, viewBranches, type BranchActor, type BranchEnv } from './service.ts'

const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
const RULE = { action: 'studio.project.share', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own studio.branch.* audit row in the transaction of the change (none when nothing changed)' } as const

const by = (ctx: RequestContext): BranchActor => ({ ...actorOf(ctx), ...standingIn(ctx) })

export function studioBranchHandlers(deps: AppDeps): Handlers<typeof STUDIO_BRANCH_ROUTES> {
  const env: BranchEnv = {
    ...studioEnv(deps), notifier: deps.notifier,
    encryptForOrg: (tx, ctx, plain) => deps.keys.encryptForOrg(tx, ctx, plain), decryptForOrg: (tx, ctx, value) => deps.keys.decryptForOrg(tx, ctx, value),
  }
  return {
    'studio.branches.list': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params }) => viewBranches(env, orgScope(ctx).tx, by(ctx), params.projectId) },
    'studio.branches.make': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => makeBranch(env, orgScope(ctx).tx, by(ctx), params.projectId, body) },
    'studio.branches.rename': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => changeName(env, orgScope(ctx).tx, by(ctx), params.projectId, params.branchId, body) },
    'studio.branches.rules': { authz: RULE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => changeRules(env, orgScope(ctx).tx, by(ctx), params.projectId, params.branchId, body) },
    'studio.branches.delete': {
      authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params, query }) {
        await deleteBranch(env, orgScope(ctx).tx, by(ctx), params.projectId, params.branchId, query.version, query.git)
        return undefined
      },
    },
    'studio.branches.takeIn': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => takeInOutside(env, orgScope(ctx).tx, by(ctx), params.projectId, body) },
    'studio.branches.bringBack': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params }) => bringBackBranch(env, orgScope(ctx).tx, by(ctx), params.projectId, params.branchId) },
  }
}
