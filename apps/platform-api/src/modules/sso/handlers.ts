/**
 * The verified domain routes of single sign-on (PLT-18 step 3; schemas in `@nexgile/platform-client`'s `sso.ts`), for
 * owners (`org.sso.manage`), session only:
 *
 * GET    /api/v1/orgs/:orgId/domains                      sso.domains.list
 * POST   /api/v1/orgs/:orgId/domains                      sso.domains.create
 * POST   /api/v1/orgs/:orgId/domains/:domainId/verify     sso.domains.verify
 * DELETE /api/v1/orgs/:orgId/domains/:domainId            sso.domains.delete
 *
 * Order of the checks after authorization: the domain of the path (404), the plan's `features.sso` (402), a sign-in
 * within 5 minutes for the writes (401 `reauth_required`), then the organisation's write count (30 an hour, counted
 * once those passed) and, for Verify, the domain's (10 an hour). Verify looks the record up outside any transaction
 * (`authz-only`), so a slow DNS server holds no connection; the result is then written under a row lock, and of two
 * organisations verifying one domain the partial unique index lets one through (the other gets 409 `domain_taken`,
 * which never names the first). Every change writes its audit row (`sso.domain.*`) in its transaction.
 */
import { SSO_DOMAINS_MAX, type ROUTES } from '@nexgile/platform-client'
import { sqlState, type OrgTx } from '@nexgile/db'
import { auditActor } from '../../audit/route-hook.ts'
import type { AuditAction } from '../../audit.ts'
import { orgScope } from '../../authz/authorize.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { requireRecentAuth } from '../identity/recent-auth.ts'
import { newDomainToken, normaliseDomain } from './domains.ts'
import { checkDomain, decryptDomainToken, domainJson, encryptDomainToken, requireSsoFeature } from './service.ts'
import { tellPeopleOfTheDomains } from './providers-store.ts'
import { deleteDomain, domainCounts, getDomain, insertDomain, listDomains, lockOrgDomains, markVerified, recordFound, type DomainRow } from './store.ts'

type Routes = typeof ROUTES

/** Single sign-on settings need a sign-in within the last 5 minutes (step 8). */
export const SSO_RECENT_AUTH_SECONDS = 300
/** Writes of the single sign-on settings per organisation and hour (step 8), counted after the checks above. */
export const SSO_WRITES_PER_ORG_HOUR = 30
/** Verifications of one domain per hour (step 8). */
export const SSO_VERIFIES_PER_DOMAIN_HOUR = 10

export const READS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
export const WRITES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
const OWN_AUDIT = 'the sso module writes its own audit rows (sso.domain.*) in the transaction of each change'

type DomainAudit = Extract<AuditAction, `sso.domain.${string}`>

const notFound = () => new ApiError('not_found', 'There is no such domain.')

export function userIdOf(ctx: RequestContext): string {
  if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
  return ctx.principal.userId
}

/** The hand-counted hourly limits: `counted(route, key, limit)`, and the organisation's writes (domains and providers). */
export function ssoCounters(deps: Pick<AppDeps, 'rateLimitStore' | 'now' | 'metrics'>) {
  const counted = async (route: string, key: string, limit: number) => {
    const hit = await deps.rateLimitStore.hit(`${route}:${key}`, limit, 3600)
    if (hit.allowed) return
    const retryAfter = Math.max(1, Math.ceil((hit.resetAt - deps.now()) / 1000))
    deps.metrics.rateLimitRefusals.inc({ route })
    throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
  }
  return { counted, orgWrite: (orgId: string) => counted('sso.writes', orgId, SSO_WRITES_PER_ORG_HOUR) }
}

export function ssoHandlers(deps: AppDeps): {
  'sso.domains.list': HandlerDef<Routes['sso.domains.list']>
  'sso.domains.create': HandlerDef<Routes['sso.domains.create']>
  'sso.domains.verify': HandlerDef<Routes['sso.domains.verify']>
  'sso.domains.delete': HandlerDef<Routes['sso.domains.delete']>
} {
  const { counted, orgWrite } = ssoCounters(deps)

  const audit = <A extends DomainAudit>(ctx: RequestContext, tx: OrgTx, action: A, row: Pick<DomainRow, 'id'>, details: Record<string, unknown>) => {
    const a = auditActor(ctx.principal)
    return deps.auditSink.record(
      {
        action,
        orgId: tx.orgId,
        actor: { type: a.actorType, id: a.actorId },
        target: { type: 'org_domain', id: row.id },
        outcome: 'success',
        details: details as never,
        requestId: ctx.requestId,
        ip: ctx.clientIp,
        userAgent: ctx.headers.get('user-agent'),
      },
      tx,
    )
  }

  return {
    'sso.domains.list': {
      authz: { action: 'org.sso.manage', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        const { tx } = orgScope(ctx)
        await requireSsoFeature(deps.usage.quotas, tx)
        const rows = await listDomains(tx)
        const items = []
        for (const row of rows) items.push(domainJson(row, await decryptDomainToken(deps.keys, tx, row)))
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { items }
      },
    },

    'sso.domains.create': {
      authz: { action: 'org.sso.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await requireSsoFeature(deps.usage.quotas, tx)
        requireRecentAuth(ctx, SSO_RECENT_AUTH_SECONDS)
        const userId = userIdOf(ctx)
        await orgWrite(params.orgId)
        const named = normaliseDomain(body.domain)
        if ('problem' in named) {
          const { code, message } = named.problem
          throw code === 'domain_not_allowed'
            ? new ApiError('domain_not_allowed', `The domain ${message}.`, { details: { path: 'body.domain' } })
            : new ApiError('validation_failed', undefined, { details: [{ path: 'body.domain', message }] })
        }
        await lockOrgDomains(tx)
        const counts = await domainCounts(tx, named.domain)
        if (counts.same > 0) throw new ApiError('conflict', 'This organisation already has this domain.', { details: { reason: 'domain_exists' } })
        if (counts.n >= SSO_DOMAINS_MAX) {
          throw new ApiError('conflict', `An organisation can have ${SSO_DOMAINS_MAX} domains; remove one first.`, { details: { reason: 'domain_limit', limit: SSO_DOMAINS_MAX } })
        }
        const id = Bun.randomUUIDv7()
        const { token, hash } = newDomainToken()
        const row = await insertDomain(tx, {
          id,
          domain: named.domain,
          tokenHash: hash,
          tokenEnc: await encryptDomainToken(deps.keys, tx, id, token),
          createdBy: userId,
          createdAt: new Date(deps.now()),
        })
        await audit(ctx, tx, 'sso.domain.added', row, { domain: row.domain })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return domainJson(row, token)
      },
    },

    'sso.domains.verify': {
      authz: { action: 'org.sso.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const read = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const row = await getDomain(tx, params.domainId)
            if (!row) throw notFound()
            await requireSsoFeature(deps.usage.quotas, tx)
            return { row, token: await decryptDomainToken(deps.keys, tx, row) }
          },
          { name: 'sso.domains.verify_read' },
        )
        requireRecentAuth(ctx, SSO_RECENT_AUTH_SECONDS)
        await orgWrite(params.orgId)
        await counted('sso.domains.verify', params.domainId, SSO_VERIFIES_PER_DOMAIN_HOUR)

        const result = await checkDomain(deps, read.row, read.token, 'verify')
        const at = new Date(deps.now())
        try {
          const row = await deps.db.withOrg(
            params.orgId,
            async (tx) => {
              const current = await getDomain(tx, params.domainId, { lock: true })
              if (!current) throw notFound()
              if (result !== 'found') return current
              if (current.state === 'verified') return (await recordFound(tx, current.id, at)) ?? current
              const verified = await markVerified(tx, current.id, at)
              if (!verified) throw notFound()
              await audit(ctx, tx, 'sso.domain.verified', verified, { domain: verified.domain, previous_state: current.state })
              // where the company's own sign-in is a must, it is one for the people of this domain from now on
              await tellPeopleOfTheDomains(tx)
              return verified
            },
            { name: 'sso.domains.verify_write' },
          )
          ctx.responseHeaders.set('Cache-Control', 'no-store')
          return { domain: domainJson(row, read.token), check: { result, at: at.toISOString() } }
        } catch (err) {
          // another organisation verified this domain first (org_domains_verified_domain_key)
          if (sqlState(err) === '23505') {
            deps.logger.info('Domain already verified by another organisation', { event: 'sso_domain_taken', org_id: params.orgId, domain_id: params.domainId })
            throw new ApiError('domain_taken', 'Another organisation has verified this domain.')
          }
          throw err
        }
      },
    },

    'sso.domains.delete': {
      authz: { action: 'org.sso.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const row = await getDomain(tx, params.domainId, { lock: true })
        if (!row) throw notFound()
        await requireSsoFeature(deps.usage.quotas, tx)
        requireRecentAuth(ctx, SSO_RECENT_AUTH_SECONDS)
        await orgWrite(params.orgId)
        await deleteDomain(tx, row.id)
        await audit(ctx, tx, 'sso.domain.removed', row, { domain: row.domain, state: row.state, reason: 'removed' })
        return undefined
      },
    },
  }
}
