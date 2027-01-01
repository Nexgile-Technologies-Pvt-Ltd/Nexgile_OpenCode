/**
 * SHW-9 (#2347): the routes of the sign-ins of the browser that hold for the whole organisation.
 *
 * GET    /api/v1/orgs/:orgId/browser-sign-ins                    browserSignIns.list            org.update
 * GET    /api/v1/orgs/:orgId/browser-sign-ins/offers/:offerId    browserSignIns.offer           org.update, and only who made the offer
 * POST   /api/v1/orgs/:orgId/browser-sign-ins                    browserSignIns.share           the same
 * GET    /api/v1/orgs/:orgId/browser-sign-ins/:signInId/uses     browserSignIns.uses            org.update
 * POST   /api/v1/orgs/:orgId/browser-sign-ins/:signInId/renew    browserSignIns.renew           org.update
 * DELETE /api/v1/orgs/:orgId/browser-sign-ins/:signInId          browserSignIns.end             org.update
 * POST   /internal/v1/runner/browser-sign-ins/…                  runner.browserSignIns.*        a runner's session token
 *
 * The public ones stand behind `cloud.org_sign_ins` (the gate of flags/registry.ts). A runner hears 404 while it is off, and each workspace signs in
 * for itself, as ever.
 */
import type { OrgTx } from '@nexgile/db'
import type { BROWSER_SIGN_IN_ROUTES, ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { actingPerson } from '../../http/acting.ts'
import type { HandlerDef, Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { runnerPrincipal, runnerRoute } from '../runners/control-handlers.ts'
import type { AtWork, Who } from './service.ts'

const MANAGES = { action: 'org.update', orgFrom: 'params.orgId' } as const
const READS = { key: 'user', limit: 300, windowSeconds: 60 } as const
const WRITES = { key: 'user', limit: 60, windowSeconds: 60 } as const
const ASKS = { key: 'runner', limit: 300, windowSeconds: 60 } as const
const OWN_AUDIT = { none: 'browser-sign-ins/service.ts writes its own audit rows in the transaction of the change' }

type Routes = typeof ROUTES
type RunnerRoute = 'runner.browserSignIns.offer' | 'runner.browserSignIns.open' | 'runner.browserSignIns.renewed' | 'runner.browserSignIns.held' | 'runner.browserSignIns.account'

const whoOf = (ctx: RequestContext, orgId: string): Who => ({
  orgId,
  userId: actingPerson(ctx),
  meta: { requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null },
})

export function browserSignInHandlers(deps: AppDeps): Handlers<typeof BROWSER_SIGN_IN_ROUTES> & { [R in RunnerRoute]: HandlerDef<Routes[R]> } {
  const signIns = () => deps.browserSignIns
  /** For the workspace of the runner; on the machine of a thread for the workspace that the thread belongs to. */
  const asRunner = async <T>(ctx: RequestContext, name: string, fn: (tx: OrgTx, at: AtWork) => Promise<T>): Promise<T> => {
    const { orgId, homeWorkspaceId } = runnerPrincipal(ctx)
    ctx.responseHeaders.set('Cache-Control', 'no-store')
    if (!signIns().enabled(orgId)) throw new ApiError('not_found')
    return deps.db.withOrg(orgId, (tx) => fn(tx, { orgId, workspaceId: homeWorkspaceId }), { name })
  }
  return {
    'browserSignIns.list': { authz: MANAGES, rateLimit: READS, audit: null, handle: (ctx, { query }) => signIns().list(orgScope(ctx).tx, query) },
    'browserSignIns.uses': { authz: MANAGES, rateLimit: READS, audit: null, handle: (ctx, { params, query }) => signIns().uses(orgScope(ctx).tx, params.signInId, query) },
    'browserSignIns.offer': {
      authz: MANAGES,
      rateLimit: READS,
      audit: null,
      handle: async (ctx, { params }) => ({ offer: await signIns().offer(orgScope(ctx).tx, actingPerson(ctx), params.offerId) }),
    },
    'browserSignIns.share': {
      authz: MANAGES,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      handle: async (ctx, { params, body }) => ({ signIn: await signIns().share(orgScope(ctx).tx, whoOf(ctx, params.orgId), body) }),
    },
    'browserSignIns.renew': {
      authz: MANAGES,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      handle: async (ctx, { params, body }) => ({ signIn: await signIns().renew(orgScope(ctx).tx, whoOf(ctx, params.orgId), params.signInId, body.version) }),
    },
    'browserSignIns.end': {
      authz: MANAGES,
      rateLimit: WRITES,
      audit: OWN_AUDIT,
      handle: async (ctx, { params }) => ({ signIn: await signIns().end(orgScope(ctx).tx, whoOf(ctx, params.orgId), params.signInId) }),
    },
    'runner.browserSignIns.offer': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 60, windowSeconds: 3600 },
      audit: { none: 'an offer holds for nobody; sharing it is audited' },
      handle: (ctx, { body }) => asRunner(ctx, 'browser_sign_ins.offered', (tx, at) => signIns().offered(tx, at, body)),
    },
    'runner.browserSignIns.open': {
      authz: runnerRoute,
      rateLimit: ASKS,
      audit: { none: 'each use is a row of browser_sign_in_uses, which the page shows; an end is audited by the service' },
      handle: (ctx, { body }) => asRunner(ctx, 'browser_sign_ins.open', (tx, at) => signIns().open(tx, at, body)),
    },
    'runner.browserSignIns.renewed': {
      authz: runnerRoute,
      rateLimit: ASKS,
      audit: OWN_AUDIT,
      handle: (ctx, { body }) => asRunner(ctx, 'browser_sign_ins.renewed', (tx, at) => signIns().renewed(tx, at, body)),
    },
    'runner.browserSignIns.held': {
      authz: runnerRoute,
      rateLimit: ASKS,
      audit: { none: 'it changes nothing' },
      handle: (ctx, { body }) => asRunner(ctx, 'browser_sign_ins.held', async (tx) => ({ ended: await signIns().held(tx, body.ids) })),
    },
    'runner.browserSignIns.account': {
      authz: runnerRoute,
      rateLimit: ASKS,
      audit: { none: 'it changes nothing: the test account was shared by an administrator, which is audited' },
      handle: (ctx, { body }) => asRunner(ctx, 'browser_sign_ins.account', async (tx, at) => ({ account: await signIns().account(tx, at, body) })),
    },
  }
}
