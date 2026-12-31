/**
 * The routes of what went wrong and of the changes for it (QUA-5, `STUDIO_IMPROVE_ROUTES`), of the findings and of how often an agent is looked at
 * (EVA-7, `STUDIO_FINDING_ROUTES`; docs/agents/improve.md), behind the switch `studio.gaps.qua`. The page of all agents is in `all/routes.ts`.
 * Every member sees them. Who may change the package lets a Runtime look and try, and takes a change over or says no.
 */
import type { STUDIO_FINDING_ROUTES, STUDIO_IMPROVE_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { studioEnv } from '../env.ts'
import { findPeople } from '../notes/people.ts'
import { actorOf, standingIn } from '../projects/routes.ts'
import { findingLook, findingsPage, giveFinding, sayOfFinding } from './findings.ts'
import { allowAgain, type ImproveEnv, improvePage, lookAtChange, refuseChange, startChange, startLook, stopImproving, takeChange } from './service.ts'
import { listWatches, setWatch } from './watches.ts'

/** The page looks at what is under way every two seconds, in more than one window. */
const LOOKS: RateLimitRule = { key: 'user', limit: 600, windowSeconds: 60 }
/** Each one asks models for as much money as it may cost. */
const STARTS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
const ORDERED = { none: 'writes studio.runtime.ordered in the transaction of the change' } as const
const OWN_ROWS = { none: 'writes its own studio.* audit row in the transaction of the change (none when nothing changed)' } as const

export const improveEnv = (deps: AppDeps): ImproveEnv => ({
  ...studioEnv(deps), notifier: deps.notifier, encryptForOrg: (tx, ctx, plain) => deps.keys.encryptForOrg(tx, ctx, plain), decryptForOrg: (tx, ctx, value) => deps.keys.decryptForOrg(tx, ctx, value),
})

export function studioImproveHandlers(deps: AppDeps): Handlers<typeof STUDIO_IMPROVE_ROUTES & typeof STUDIO_FINDING_ROUTES> {
  const env = improveEnv(deps)
  return {
    'studio.findings.list': { authz: VIEW, rateLimit: LOOKS, audit: null, handle: (ctx, { query }) => findingsPage(env, orgScope(ctx).tx, actorOf(ctx).userId, query) },
    'studio.findings.get': { authz: VIEW, rateLimit: LOOKS, audit: null, handle: (ctx, { params }) => findingLook(env, orgScope(ctx).tx, params.projectId, params.findingId) },
    'studio.findings.state': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => sayOfFinding(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.findingId, body) },
    'studio.findings.give': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => giveFinding(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.findingId, body) },
    'studio.findings.people': { authz: VIEW, rateLimit: LOOKS, audit: null, handle: (ctx, { params, query }) => findPeople(orgScope(ctx).tx, params.projectId, query.q) },
    'studio.watches.list': { authz: VIEW, rateLimit: LOOKS, audit: null, handle: (ctx, { params }) => listWatches(env, orgScope(ctx).tx, params.projectId) },
    'studio.watches.set': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => setWatch(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, body) },
    'studio.improve.page': { authz: VIEW, rateLimit: LOOKS, audit: null, handle: (ctx, { params }) => improvePage(env, orgScope(ctx).tx, params.projectId) },
    'studio.improve.look': { authz: EDIT, rateLimit: STARTS, audit: ORDERED, handle: (ctx, { params, body }) => startLook(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, body) },
    'studio.improve.start': { authz: EDIT, rateLimit: STARTS, audit: ORDERED, handle: (ctx, { params, body }) => startChange(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, body) },
    'studio.improve.get': { authz: VIEW, rateLimit: LOOKS, audit: null, handle: (ctx, { params }) => lookAtChange(env, orgScope(ctx).tx, params.projectId, params.changeId) },
    'studio.improve.stop': {
      authz: EDIT, rateLimit: CHANGES, audit: { none: 'writes studio.runtime.order_stopped in the transaction of the change (none when it was over)' },
      async handle(ctx, { params }) {
        await stopImproving(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.orderId)
        return undefined
      },
    },
    'studio.improve.take': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => {
      if (body.into && !deps.flags.isEnabled('studio.gaps.lib', { orgId: params.orgId })) throw new ApiError('feature_disabled', undefined, { details: { flag: 'studio.gaps.lib' } })
      return takeChange(env, orgScope(ctx).tx, { ...actorOf(ctx), ...standingIn(ctx) }, params.projectId, params.changeId, body)
    } },
    'studio.improve.refuse': { authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => refuseChange(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.changeId, body.why) },
    'studio.improve.allow': {
      authz: EDIT, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params }) {
        await allowAgain(env, orgScope(ctx).tx, actorOf(ctx), params.projectId, params.decisionId)
        return undefined
      },
    },
  }
}
