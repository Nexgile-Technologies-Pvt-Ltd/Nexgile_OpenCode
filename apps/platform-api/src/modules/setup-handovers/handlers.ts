/**
 * The routes of handed-over setup steps (docs/cloud/setup.md; the contract is `schemas/setup-handovers.ts`).
 *
 * Handing over, 7 more days and taking back need the right that the step itself needs, so nobody gives away what they do not
 * have. The two routes with the link's token answer 404 for anything that is not an open handover, whatever the reason.
 */
import { type ROUTES, type SetupHandoverStepName } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { AuthzRefusal, orgScope, type OrgScope } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { invitationEmailGoesOut } from '../../notifications/email/invitation-limit.ts'
import { notifyHandoverFinished, notifySetupHandover } from '../../notifications/producers.ts'
import { requireRecentAuth } from '../identity/recent-auth.ts'
import { LINK_USE_LIMITS } from '../identity/one-address.ts'
import { invitationTokenHash } from '../orgs/invitation-token.ts'
import { SSO_RECENT_AUTH_SECONDS } from '../sso/handlers.ts'
import { requireSsoFeature } from '../sso/service.ts'
import { decidersOf, HandoverStore, handoverUrl, STEP_ACTIONS, type HandoverActor, type HandoverRow } from './store.ts'

type Routes = typeof ROUTES

const OWN_AUDIT = 'the module writes its own audit rows in the same transaction as the change'
/** Handovers made, and given 7 more days, per organisation and day, counted after authorization: each may send an email. */
export const HANDOVERS_PER_ORG_DAY = 30

const HANDS_OVER: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 3600 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }

function actorOf(ctx: RequestContext): HandoverActor {
  if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
  return { userId: ctx.principal.userId, requestId: ctx.requestId, ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent') }
}

/** `notArrived`: those whose email did not, of a list. */
export function handoverJson(row: HandoverRow, notArrived?: ReadonlySet<string>) {
  return { id: row.id, step: row.step, email: row.email, createdAt: row.createdAt.toISOString(), expiresAt: row.expiresAt.toISOString(), acceptedAt: row.acceptedAt?.toISOString() ?? null, finishedAt: row.finishedAt?.toISOString() ?? null, note: row.note, ...(row.acceptedAt === null && notArrived?.has(row.id) && { notArrived: true as const }) }
}

export function setupHandoverHandlers(deps: AppDeps): {
  'orgs.setup.handovers.create': HandlerDef<Routes['orgs.setup.handovers.create']>
  'orgs.setup.handovers.extend': HandlerDef<Routes['orgs.setup.handovers.extend']>
  'orgs.setup.handovers.revoke': HandlerDef<Routes['orgs.setup.handovers.revoke']>
  'setupHandovers.lookup': HandlerDef<Routes['setupHandovers.lookup']>
  'setupHandovers.accept': HandlerDef<Routes['setupHandovers.accept']>
  'setupHandovers.mine': HandlerDef<Routes['setupHandovers.mine']>
  'setupHandovers.finish': HandlerDef<Routes['setupHandovers.finish']>
} {
  const store = new HandoverStore(deps.db, deps.now, deps.auditSink)
  const signedIn = async (ctx: RequestContext) => (ctx.principal.kind === 'user' ? 'allow' : 'deny') as 'allow' | 'deny'

  /** `org.update` let them in; the step may need more (the company sign-in is the owners'). */
  const requireStep = ({ standing }: Pick<OrgScope, 'standing'>, step: SetupHandoverStepName) => {
    if (!memberAllows(standing, STEP_ACTIONS[step])) throw new AuthzRefusal(STEP_ACTIONS[step], 'role')
  }

  /** What giving the step to somebody takes, for 7 days or for 7 more. */
  const requireGiving = async (ctx: RequestContext, scope: ReturnType<typeof orgScope>, step: SetupHandoverStepName) => {
    requireStep(scope, step)
    if (step !== 'sign_in') return
    await requireSsoFeature(deps.usage.quotas, scope.tx)
    // as every change of the company sign-in
    requireRecentAuth(ctx, SSO_RECENT_AUTH_SECONDS)
  }

  /** The email to the colleague, and the link for whoever sends it themselves. */
  const sent = async (ctx: RequestContext, tx: OrgTx, { row, token, tokenHash }: Awaited<ReturnType<HandoverStore['create']>>) => {
    const url = handoverUrl(deps.config.publicUrl, token)
    await notifySetupHandover(deps.notifier, tx, { handoverId: row.id, step: row.step, email: row.email, url, expiresAt: row.expiresAt, handedBy: actorOf(ctx).userId, sendKey: Buffer.from(tokenHash).toString('hex').slice(0, 32) })
    ctx.responseHeaders.set('Cache-Control', 'no-store')
    return { handover: handoverJson(row), url, emailed: await invitationEmailGoesOut(deps.db, row.email, deps.now()) }
  }

  const quota = async (orgId: string, route: string) => {
    const result = await deps.rateLimitStore.hit(`setup.handovers.day:${orgId}`, HANDOVERS_PER_ORG_DAY, 86_400)
    if (result.allowed) return
    const retryAfter = Math.max(1, Math.ceil((result.resetAt - deps.now()) / 1000))
    deps.metrics.rateLimitRefusals.inc({ route })
    throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
  }

  const opened = async (token: string) => {
    const hash = invitationTokenHash(token)
    const found = hash ? await store.byToken(hash) : null
    if (!found) throw new ApiError('not_found')
    return found
  }

  const personalSpace = async (tx: OrgTx): Promise<boolean> => {
    const [org] = await tx.named('setup.handover_space')<{ personal: boolean }>`select personal from organizations where id = ${tx.orgId}`
    return org?.personal !== false
  }

  return {
    'orgs.setup.handovers.create': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: HANDS_OVER,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const scope = orgScope(ctx)
        const { tx } = scope
        // a space of one person has no colleagues (ADR 0014)
        if (await personalSpace(tx)) throw new AuthzRefusal('org.update', 'personal_space', 'forbidden', { message: 'A personal space is yours alone.', details: { reason: 'personal_space' } })
        await requireGiving(ctx, scope, body.step)
        await quota(params.orgId, 'orgs.setup.handovers.create')
        return sent(ctx, tx, await store.create(tx, actorOf(ctx), body))
      },
    },

    'orgs.setup.handovers.extend': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: HANDS_OVER,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const scope = orgScope(ctx)
        await requireGiving(ctx, scope, await store.stepOf(scope.tx, params.handoverId))
        await quota(params.orgId, 'orgs.setup.handovers.extend')
        return sent(ctx, scope.tx, await store.extend(scope.tx, actorOf(ctx), params.handoverId))
      },
    },

    'orgs.setup.handovers.revoke': {
      authz: { action: 'org.update', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const scope = orgScope(ctx)
        requireStep(scope, await store.stepOf(scope.tx, params.handoverId))
        await store.revoke(scope.tx, actorOf(ctx), params.handoverId)
        return undefined
      },
    },

    'setupHandovers.lookup': {
      authz: signedIn,
      rateLimit: LINK_USE_LIMITS,
      audit: { none: 'read-only lookup by token' },
      async handle(ctx, { body }) {
        const { userId } = actorOf(ctx)
        const found = await opened(body.token)
        const [me] = await deps.db.withUser(userId, (tx) => tx.named('setup.handover_own_email')<{ email: string | null; verified: boolean }>`
          select primary_email::text as email, email_verified as verified from users where id = ${userId} and deleted_at is null`, { name: 'setup.handover_own_email' })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return {
          orgName: found.orgName.slice(0, 200),
          step: found.step,
          askedBy: found.askedBy?.slice(0, 200) ?? null,
          expiresAt: found.expiresAt.toISOString(),
          emailMatches: me?.verified === true && me.email?.toLowerCase() === found.email.toLowerCase(),
        }
      },
    },

    'setupHandovers.accept': {
      authz: signedIn,
      rateLimit: LINK_USE_LIMITS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { body }) {
        const actor = actorOf(ctx)
        const found = await opened(body.token)
        await store.accept(actor, found)
        const mine = (await store.mine(actor.userId)).find((h) => h.id === found.id)
        // taken back at this very moment
        if (!mine) throw new ApiError('not_found')
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { ...mine, orgName: mine.orgName.slice(0, 200), expiresAt: mine.expiresAt.toISOString() }
      },
    },

    'setupHandovers.mine': {
      authz: signedIn,
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { items: (await store.mine(actorOf(ctx).userId)).map((h) => ({ ...h, orgName: h.orgName.slice(0, 200), expiresAt: h.expiresAt.toISOString() })) }
      },
    },

    'setupHandovers.finish': {
      authz: signedIn,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = actorOf(ctx)
        await store.finish(actor, params.handoverId, body.note || null, async (tx, h) => {
          deps.addressLists.require(ctx.principal, tx.orgId)
          await notifyHandoverFinished(deps.notifier, tx, { handoverId: h.id, step: h.step, hasNote: h.note !== null, doneBy: actor.userId, at: h.at, recipients: await decidersOf(tx, h.step, h.handedBy) })
        })
        return undefined
      },
    },
  }
}
