/** The first page of an organisation, and what its administrators set up (docs/cloud/home.md). */
import type { OrgHomeRecentEntry, OrgHomeWelcomeEntry, ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { isAskReady } from '../../company-map/ask/offered.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { welcomeFor } from '../orgs/invitation-start.ts'
import { factsFor, setupOf } from './setup.ts'
import { waitingFor } from './waiting.ts'
import { recentFor, runningFor, todayFor } from './work.ts'

type Routes = typeof ROUTES

const READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }

function userOf(ctx: RequestContext): string {
  if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
  return ctx.principal.userId
}

function isSame(start: OrgHomeWelcomeEntry['start'], one: OrgHomeRecentEntry): boolean {
  if (start?.kind === 'spec') return one.kind === 'spec' && one.projectKey === start.projectKey && one.specSlug === start.specSlug
  return start?.kind === 'agent' && one.kind === 'agent' && one.studioProjectId === start.studioProjectId
}

export function homeHandlers(deps: AppDeps): { 'orgs.home.get': HandlerDef<Routes['orgs.home.get']>; 'orgs.setup.get': HandlerDef<Routes['orgs.setup.get']> } {
  return {
    'orgs.home.get': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        const { tx, standing } = orgScope(ctx)
        const person = { ...standing, userId: userOf(ctx) }
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const { items, total } = await waitingFor(tx, deps, person)
        const recent = await recentFor(tx, deps, person)
        const welcome = await welcomeFor(tx, deps, person)
        return {
          // over when they have worked on what they were invited to see or, without that, on anything
          welcome: welcome && !recent.some((one) => isSame(welcome.start, one)) && (welcome.start || recent.length === 0) ? welcome : null,
          waiting: items,
          waitingTotal: total,
          running: await runningFor(tx, deps, person),
          recent,
          today: await todayFor(tx, deps, person),
          facts: await factsFor(tx, deps, person.userId),
          ...(await isAskReady(tx, deps, ctx.org!.orgId, { userId: person.userId, standing }) && { asks: true as const }),
        }
      },
    },
    'orgs.setup.get': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return setupOf(orgScope(ctx).tx, deps, userOf(ctx), new Date(deps.now()))
      },
    },
  }
}
