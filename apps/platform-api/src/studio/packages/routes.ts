/** The routes that say which flows and agents of other projects a flow can use (FLW-5, `STUDIO_PACKAGES_ROUTES`; docs/agents/other-packages.md), behind the switch `studio.gaps.flw`. */
import type { STUDIO_PACKAGES_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { packageFor, packagesFor } from './store.ts'

const READS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const

export function studioPackagesHandlers(_: AppDeps): Handlers<typeof STUDIO_PACKAGES_ROUTES> {
  return {
    'studio.packages.list': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { query }) => packagesFor(orgScope(ctx).tx, query.caller) },
    'studio.packages.get': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { params, query }) => packageFor(orgScope(ctx).tx, params.name, query.caller) },
  }
}
