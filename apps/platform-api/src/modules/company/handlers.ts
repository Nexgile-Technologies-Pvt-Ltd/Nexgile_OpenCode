/**
 * The first page of a person who is in no organisation yet: which ones their address lets them join, and joining; and
 * the setting by which an organisation lets the people of its confirmed domains join by themselves
 * (docs/cloud/organisations-and-roles.md#joining-by-the-domain-of-an-address).
 */
import type { ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { notifyMemberJoined } from '../../notifications/producers.ts'
import { requireRecentAuth } from '../identity/recent-auth.ts'
import { cut } from '../identity/store.ts'
import { OrgStore, type Actor } from '../orgs/store.ts'
import { SSO_RECENT_AUTH_SECONDS } from '../sso/handlers.ts'
import { actorOf as specsActorOf, specsContext } from '../../specs/http.ts'
import { letIntoStart } from '../orgs/invitation-start.ts'
import { isPublicEmailDomain } from '../sso/public-email-domains.ts'
import { requireSsoFeature } from '../sso/service.ts'
import { emailDomainOf } from '../sso/sign-in.ts'
import { nameFromDomain } from './domain-name.ts'
import { joinableOrgs, openInvitations } from './store.ts'

type Routes = typeof ROUTES

const OWN_AUDIT = 'the organisations module writes its own audit rows in the same transaction as the change'
const READS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const SETTING_READS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const SETTING_WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const JOINS: RateLimitRule[] = [
  { key: 'user', limit: 20, windowSeconds: 600 },
  { key: 'ip', limit: 60, windowSeconds: 600 },
]

const signedIn = async (ctx: RequestContext) => (ctx.principal.kind === 'user' ? 'allow' : 'deny') as 'allow' | 'deny'

function actorOf(ctx: RequestContext): Actor & { sessionId: string } {
  if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
  const { userId, sessionId } = ctx.principal
  return { userId, sessionId, requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) }
}

export function companyHandlers(deps: AppDeps): {
  'me.company.get': HandlerDef<Routes['me.company.get']>
  'me.company.join': HandlerDef<Routes['me.company.join']>
  'orgs.domainJoin.get': HandlerDef<Routes['orgs.domainJoin.get']>
  'orgs.domainJoin.set': HandlerDef<Routes['orgs.domainJoin.set']>
} {
  const { config } = deps
  const orgs = new OrgStore(deps.db, deps.now, config.orgs, deps.auditSink)

  /** The person's confirmed address and its domain; the domain of a public mail provider says nothing about a company. */
  const addressOf = async (userId: string): Promise<{ email: string; domain: string | null } | null> => {
    const own = await orgs.ownEmail(userId)
    if (!own.verified || !own.email) return null
    const domain = emailDomainOf(own.email)
    return { email: own.email, domain: domain && !isPublicEmailDomain(domain) ? domain : null }
  }

  return {
    'me.company.get': {
      authz: signedIn,
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        const { userId } = actorOf(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const address = await addressOf(userId)
        if (!address) return { domain: null, suggestedName: null, isHere: false, organisations: [] }
        const found = await joinableOrgs({ db: deps.db, orgs, defaultMaxMembers: config.orgs.defaultMaxMembers, now: new Date(deps.now()) }, { userId, ...address })
        return {
          domain: address.domain,
          suggestedName: address.domain ? nameFromDomain(address.domain) : null,
          isHere: found.isHere,
          organisations: found.organisations.map((org) => ({
            ...org,
            products: { specs: deps.flags.isEnabled('specs.enabled', { orgId: org.orgId, userId }), studio: deps.flags.isEnabled('studio.enabled', { orgId: org.orgId, userId }) },
          })),
        }
      },
    },

    'me.company.join': {
      authz: signedIn,
      rateLimit: JOINS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        const actor = actorOf(ctx)
        const address = await addressOf(actor.userId)
        if (!address) throw new ApiError('not_found')
        const invitation = (await openInvitations(deps.db, address.email, new Date(deps.now()))).find((open) => open.orgId === body.orgId)
        if (!invitation && !address.domain) throw new ApiError('not_found')
        const joined = invitation
          ? await orgs.acceptInvitation(actor, invitation, async (tx, { start, ...m }) => {
              await letIntoStart(tx, specsContext(deps, ctx), specsActorOf(ctx), { ...m, start })
              await notifyMemberJoined(deps.notifier, tx, { ...m, invitationId: invitation.id })
            })
          : await orgs.joinByDomain(actor, body.orgId, address.domain!, (tx, m) => notifyMemberJoined(deps.notifier, tx, { ...m, invitationId: crypto.randomUUID() }).then(() => undefined))
        const org = (await orgs.meOrganisations(actor.userId, actor.sessionId)).memberships.find((m) => m.orgId === joined.orgId)
        // Removed between the two reads.
        if (!org) throw new ApiError('not_found')
        return { orgId: joined.orgId, slug: org.slug, role: joined.role }
      },
    },

    'orgs.domainJoin.get': {
      authz: { action: 'org.sso.manage', orgFrom: 'params.orgId' },
      rateLimit: SETTING_READS,
      audit: null,
      async handle(ctx) {
        const { tx } = orgScope(ctx)
        await requireSsoFeature(deps.usage.quotas, tx)
        return { role: await orgs.domainJoinRole(tx) }
      },
    },

    'orgs.domainJoin.set': {
      authz: { action: 'org.sso.manage', orgFrom: 'params.orgId' },
      rateLimit: SETTING_WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        const { tx } = orgScope(ctx)
        await requireSsoFeature(deps.usage.quotas, tx)
        requireRecentAuth(ctx, SSO_RECENT_AUTH_SECONDS)
        return { role: await orgs.setDomainJoinRole(tx, actorOf(ctx), body.role) }
      },
    },
  }
}
