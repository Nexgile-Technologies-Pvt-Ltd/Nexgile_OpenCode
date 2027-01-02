/**
 * PRQ-6: how people sign in at the Git servers of an organisation that are not GitHub (packages/platform-client/src/schemas/git-sign-ins.ts):
 *
 * GET    /api/v1/orgs/:orgId/git/sign-ins             git.signIns.list     git.installation.manage (owners, admins)
 * PUT    /api/v1/orgs/:orgId/git/sign-ins             git.signIns.save     git.installation.manage; asks the server first
 * DELETE /api/v1/orgs/:orgId/git/sign-ins/:signInId   git.signIns.remove   git.installation.manage
 * GET    /api/v1/git/people/callback                  git.peopleCallback   the person who started the link
 *
 * GitHub sends people back to its App's own callback (`git.callback`), which hands over to the same `PersonGit.finish`.
 */
import type { ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../../authz/authorize.ts'
import { actingPerson } from '../../../http/acting.ts'
import type { HandlerDef } from '../../../http/bind-routes.ts'
import type { RequestContext } from '../../../http/context.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { ApiError } from '../../../http/errors.ts'
import { cut } from '../../identity/store.ts'
import { repositoryRightsOn } from '../../repository-rights/rule.ts'
import { linkEndLocation } from './places.ts'
import { PERSON_COMMITS_FLAG, type Meta, type PersonGit, type Who } from './service.ts'
import { removeSignIn, saveSignIn, signInsShown } from './sign-ins.ts'

type Routes = typeof ROUTES
const OWN_AUDIT = 'the git module writes its own audit rows (git.sign_in_*) in the transaction of the change'
/** Each asks a server that an Owner or Admin named whether it knows an application: nobody tries secrets with it. */
export const SIGN_INS_SAVED_PER_ORG_HOUR = 20

export const metaOf = (ctx: RequestContext): Meta => ({ requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) })

/** Who reads or changes this for the organisation (`git.installation.manage` was asked for before), while the feature is there for them; null: whatever is switched off. */
export function managerHere(people: PersonGit | null, ctx: RequestContext, orgId: string): Who {
  const who = { orgId, userId: actingPerson(ctx) }
  if (people && !people.isOn(who)) throw new ApiError('feature_disabled', 'Commits in the name of a person are turned off for now.', { details: { flag: PERSON_COMMITS_FLAG } })
  ctx.responseHeaders.set('Cache-Control', 'no-store')
  return who
}

export function gitSignInHandlers(deps: AppDeps): {
  'git.signIns.list': HandlerDef<Routes['git.signIns.list']>
  'git.signIns.save': HandlerDef<Routes['git.signIns.save']>
  'git.signIns.remove': HandlerDef<Routes['git.signIns.remove']>
  'git.peopleCallback': HandlerDef<Routes['git.peopleCallback']>
} {
  const people = deps.personGit
  // people sign in for their name on commits, or for what they may read (CTL-5)
  const manager = (ctx: RequestContext, orgId: string): Who => managerHere(repositoryRightsOn(orgId) ? null : people, ctx, orgId)
  return {
    'git.signIns.list': {
      authz: { action: 'git.installation.manage', orgFrom: 'params.orgId' },
      rateLimit: { key: 'user', limit: 120, windowSeconds: 60 },
      audit: null,
      async handle(ctx, { params }) {
        manager(ctx, params.orgId)
        return signInsShown(orgScope(ctx).tx, people)
      },
    },
    'git.signIns.save': {
      authz: { action: 'git.installation.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: { key: 'user', limit: 30, windowSeconds: 60 },
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const who = manager(ctx, params.orgId)
        const hit = await deps.rateLimitStore.hit(`git.signIns.save:${who.orgId}`, SIGN_INS_SAVED_PER_ORG_HOUR, 3600)
        if (!hit.allowed) {
          const retryAfterSeconds = Math.max(1, Math.ceil((hit.resetAt - deps.now()) / 1000))
          deps.metrics.rateLimitRefusals.inc({ route: 'git.signIns.save' })
          throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfterSeconds) }, details: { retryAfterSeconds } })
        }
        return saveSignIn(deps, who, body, metaOf(ctx))
      },
    },
    'git.signIns.remove': {
      authz: { action: 'git.installation.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: { key: 'user', limit: 30, windowSeconds: 60 },
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        if (!(await removeSignIn(deps, manager(ctx, params.orgId), params.signInId, metaOf(ctx)))) throw new ApiError('not_found')
        return undefined
      },
    },
    'git.peopleCallback': {
      // The binder checks the session; `finish` checks that this person started it.
      authz: async (ctx) => (ctx.principal.kind === 'user' ? 'allow' : 'deny'),
      rateLimit: { key: 'user', limit: 20, windowSeconds: 600 },
      audit: null,
      async handle(ctx, { query }) {
        if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const end = await people.finish(ctx.principal.userId, query, metaOf(ctx))
        if ('error' in end) ctx.log.warn('Git account link refused', { event: 'git.person_link_refused', result: end.error, reason: end.reason })
        return { location: linkEndLocation(end) }
      },
    },
  }
}
