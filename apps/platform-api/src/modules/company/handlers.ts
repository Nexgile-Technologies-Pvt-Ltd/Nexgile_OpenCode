/**
 * The first page of a person who is in no organisation yet: which ones their address lets them join, and joining; and
 * the settings by which an organisation lets the people of its confirmed domains join by themselves and keeps them in it
 * (docs/cloud/organisations-and-roles.md#joining-by-the-domain-of-an-address), with who of them is not in it.
 */
import type { ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import { actingPerson } from '../../http/acting.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { notifyJoinRequested, notifyMemberJoined } from '../../notifications/producers.ts'
import { requireRecentAuth } from '../identity/recent-auth.ts'
import { LINK_USE_LIMITS } from '../identity/one-address.ts'
import { cut } from '../identity/store.ts'
import { JoinRequestStore } from '../join-requests/store.ts'
import { OrgStore, type Actor } from '../orgs/store.ts'
import { SSO_RECENT_AUTH_SECONDS } from '../sso/handlers.ts'
import { actorOf as specsActorOf, specsContext } from '../../specs/http.ts'
import { letIntoStart } from '../orgs/invitation-start.ts'
import { isPublicEmailDomain } from '../sso/public-email-domains.ts'
import { requireSsoFeature } from '../sso/service.ts'
import { emailDomainOf } from '../sso/sign-in.ts'
import { nameFromDomain } from './domain-name.ts'
import { domainPeople, joinableOrgs, mayStart, openInvitations, orgOfDomain } from './store.ts'

type Routes = typeof ROUTES

const OWN_AUDIT = 'the organisations module writes its own audit rows in the same transaction as the change'
const READS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const SETTING_READS: RateLimitRule = { key: 'user', limit: 300, windowSeconds: 60 }
const ASKS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 3600 }
const SETTING_WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }

const signedIn = async (ctx: RequestContext) => (ctx.principal.kind === 'user' ? 'allow' : 'deny') as 'allow' | 'deny'

/** Who changes the setting: the signed-in person, or the one of a token that keeps the settings in code. */
const changerOf = (ctx: RequestContext): Actor => ({ userId: actingPerson(ctx), requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) })

function actorOf(ctx: RequestContext): Actor & { sessionId: string } {
  if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
  const { userId, sessionId } = ctx.principal
  return { userId, sessionId, requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) }
}

export function companyHandlers(deps: AppDeps): {
  'me.company.get': HandlerDef<Routes['me.company.get']>
  'me.company.join': HandlerDef<Routes['me.company.join']>
  'me.company.ask': HandlerDef<Routes['me.company.ask']>
  'orgs.domainJoin.get': HandlerDef<Routes['orgs.domainJoin.get']>
  'orgs.domainJoin.set': HandlerDef<Routes['orgs.domainJoin.set']>
  'orgs.domainPeople.list': HandlerDef<Routes['orgs.domainPeople.list']>
} {
  const { config } = deps
  const orgs = new OrgStore(deps.db, deps.now, config.orgs, deps.auditSink)
  const requests = new JoinRequestStore(deps.now, deps.auditSink, orgs)
  const find = (userId: string, address: { email: string; domain: string | null }) => joinableOrgs({ db: deps.db, orgs, defaultMaxMembers: config.orgs.defaultMaxMembers, now: new Date(deps.now()) }, { userId, ...address })

  /** The person's confirmed address and its domain; the domain of a public mail provider says nothing about a company. */
  const addressOf = async (userId: string, known?: { email: string | null; verified: boolean }): Promise<{ email: string; domain: string | null } | null> => {
    const own = known ?? (await orgs.ownEmail(userId))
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
        const own = await orgs.ownEmail(userId)
        // CTL-10: an installation for one organisation has no second one and no personal space
        const starts = !deps.config.singleOrg && (await mayStart(deps.db, userId, own.email))
        const address = await addressOf(userId, own)
        if (!address) return { domain: null, suggestedName: null, isHere: false, ask: null, mayStart: starts, organisations: [] }
        const found = await find(userId, address)
        return {
          domain: address.domain,
          suggestedName: address.domain ? nameFromDomain(address.domain) : null,
          isHere: found.isHere,
          ask: found.ask,
          mayStart: starts,
          organisations: found.organisations.map((org) => ({
            ...org,
            products: { specs: deps.flags.isEnabled('specs.enabled', { orgId: org.orgId, userId }), studio: deps.flags.isEnabled('studio.enabled', { orgId: org.orgId, userId }) },
          })),
        }
      },
    },

    'me.company.join': {
      authz: signedIn,
      rateLimit: LINK_USE_LIMITS,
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
          : await orgs.joinByDomain(actor, body.orgId, { email: address.email, domain: address.domain! }, (tx, m) => notifyMemberJoined(deps.notifier, tx, { ...m, invitationId: crypto.randomUUID() }).then(() => undefined))
        const org = (await orgs.meOrganisations(actor.userId, actor.sessionId)).memberships.find((m) => m.orgId === joined.orgId)
        // Removed between the two reads.
        if (!org) throw new ApiError('not_found')
        return { orgId: joined.orgId, slug: org.slug, role: joined.role }
      },
    },

    'me.company.ask': {
      authz: signedIn,
      rateLimit: ASKS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        const actor = actorOf(ctx)
        const address = await addressOf(actor.userId)
        const holder = address?.domain ? await orgOfDomain(deps.db, address.domain) : null
        if (!address || !holder || !(await find(actor.userId, address)).ask) throw new ApiError('not_found')
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return deps.db.withOrg(
          holder,
          async (tx) => {
            const [me] = await tx.named('company.own_name')<{ name: string | null }>`select nullif(btrim(display_name), '') as name from users where id = ${actor.userId}`
            const name = me?.name?.slice(0, 200) ?? null
            const { ask, made } = await requests.ask(tx, actor, { email: address.email, name, note: body.note ?? null })
            if (made) await notifyJoinRequested(deps.notifier, tx, { requestId: made.id, userId: actor.userId, name, domain: address.domain! })
            return ask
          },
          { userId: actor.userId, name: 'join_requests.ask' },
        )
      },
    },

    'orgs.domainJoin.get': {
      authz: { action: 'org.sso.manage', orgFrom: 'params.orgId' },
      rateLimit: SETTING_READS,
      audit: null,
      async handle(ctx) {
        const { tx } = orgScope(ctx)
        await requireSsoFeature(deps.usage.quotas, tx)
        return { role: await orgs.domainJoinRole(tx), onlyHere: await orgs.onlyHere(tx) }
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
        const role = await orgs.setDomainJoinRole(tx, changerOf(ctx), body.role)
        return { role, onlyHere: body.onlyHere === undefined ? await orgs.onlyHere(tx) : await orgs.setOnlyHere(tx, changerOf(ctx), body.onlyHere) }
      },
    },

    'orgs.domainPeople.list': {
      authz: { action: 'org.sso.manage', orgFrom: 'params.orgId' },
      rateLimit: SETTING_READS,
      audit: null,
      async handle(ctx, { query }) {
        const { tx } = orgScope(ctx)
        await requireSsoFeature(deps.usage.quotas, tx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return domainPeople(deps.db, tx.orgId, query, new Date(deps.now()))
      },
    },
  }
}
