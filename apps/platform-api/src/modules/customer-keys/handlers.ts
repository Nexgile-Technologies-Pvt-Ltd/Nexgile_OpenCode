/**
 * The routes of an organisation's own key (CTL-9; schemas: `@nexgile/platform-client` schemas/customer-key.ts; rules: service.ts), behind `cloud.customer_keys`.
 *
 * GET    /api/v1/orgs/:orgId/customer-key           customerKey.get      org.customer_key.read
 * PUT    /api/v1/orgs/:orgId/customer-key           customerKey.set      org.customer_key.manage
 * DELETE /api/v1/orgs/:orgId/customer-key           customerKey.remove   org.customer_key.manage
 * POST   /api/v1/orgs/:orgId/customer-key/check     customerKey.check    org.customer_key.manage
 * POST   /api/v1/orgs/:orgId/customer-key/use       customerKey.use      org.customer_key.manage
 * POST   /api/v1/orgs/:orgId/customer-key/return    customerKey.return   org.customer_key.manage
 *
 * What the data lies under changes only for an owner who signed in within the last 15 minutes (401 `reauth_required`).
 *
 * With the switch off no key can be named or put to use (the binder: `gates.routes`), and the page says so (`isOffered`). Who has one still looks at it, checks
 * it, brings the data back and removes it.
 */
import type { ROUTES } from '@nexgile/platform-client'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { orgScope } from '../../authz/authorize.ts'
import { ruleActorOf } from '../rule-sets/handlers.ts'
import { requireRecentAuth } from '../identity/recent-auth.ts'
import { checkKey, customerKeyPage, type KeysEnv, nameKey, removeKey, returnKey, useKey } from './service.ts'

type Routes = typeof ROUTES
type Ids = 'customerKey.get' | 'customerKey.set' | 'customerKey.remove' | 'customerKey.check' | 'customerKey.use' | 'customerKey.return'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
const CHECKS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }
const OWN_AUDIT = { none: 'the handler writes customer_key.named, .changed, .removed, .checked, .used or .returned in the transaction of the change' }

/** Who puts the data under another key signed in so lately: a page that somebody left open is not enough. */
const RECENT_SECONDS = 15 * 60

const noStore = (ctx: RequestContext) => ctx.responseHeaders.set('Cache-Control', 'no-store')

export function customerKeyHandlers(deps: AppDeps): Pick<{ [K in keyof Routes]: HandlerDef<Routes[K]> }, Ids> {
  const env = (): KeysEnv => deps.customerKeys
  /** The cloud can take seconds to answer, and nothing in the database waits for it. */
  const manage = { action: 'org.customer_key.manage', orgFrom: 'params.orgId', transaction: 'authz-only' } as const
  return {
    'customerKey.get': {
      authz: { action: 'org.customer_key.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      handle(ctx) {
        noStore(ctx)
        return customerKeyPage(env(), orgScope(ctx).tx)
      },
    },
    'customerKey.set': {
      authz: manage,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      handle(ctx, { params, body }) {
        noStore(ctx)
        return nameKey(env(), params.orgId, ruleActorOf(ctx), body.settings, body.version, () => requireRecentAuth(ctx, RECENT_SECONDS))
      },
    },
    'customerKey.remove': {
      authz: manage,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      handle(ctx, { params, query }) {
        noStore(ctx)
        return removeKey(env(), params.orgId, ruleActorOf(ctx), query.version)
      },
    },
    'customerKey.check': {
      authz: manage,
      rateLimit: CHECKS,
      audit: OWN_AUDIT,
      handle(ctx, { params, body }) {
        noStore(ctx)
        return checkKey(env(), params.orgId, ruleActorOf(ctx), body.version)
      },
    },
    'customerKey.use': {
      authz: manage,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      handle(ctx, { params, body }) {
        noStore(ctx)
        requireRecentAuth(ctx, RECENT_SECONDS)
        return useKey(env(), params.orgId, ruleActorOf(ctx), body.version)
      },
    },
    'customerKey.return': {
      authz: manage,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      handle(ctx, { params, body }) {
        noStore(ctx)
        requireRecentAuth(ctx, RECENT_SECONDS)
        return returnKey(env(), params.orgId, ruleActorOf(ctx), body.version)
      },
    },
  }
}
