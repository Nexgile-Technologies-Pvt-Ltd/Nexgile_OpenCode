/**
 * The end of a sign-in through an organisation's provider (PLT-18 steps 5 and 6), shared by the OIDC callback
 * (auth-handlers.ts) and the SAML ACS (saml-handlers.ts). It is PLT-03's end (identity/handlers.ts) for an attempt
 * made for an organisation provider: the same failed-callback lockout per address, binding cookie, `auth.sign_in.*`
 * rows and session, plus:
 * - an owner's test changes no session: it records what the provider sent (10 minutes), makes the draft `tested` when
 *   it succeeded for the current configuration (a test of an older one fails with `config_changed`), writes
 *   `sso.provider.tested` and goes back to the settings page with `?test=succeeded` or `?test=failed&reason=<code>`;
 * - a sign-in links the identity to the person with the same email when the organisation verified the email's domain
 *   (the provider asserts it; outside the organisation's verified domains its email counts as unverified), applies
 *   just-in-time membership and the roles that groups give (jit.ts) before and after the session is made, caps the session at `session_max_hours`,
 *   and writes `auth.sso.sign_in.succeeded` or `.failed` in the organisation's log (for SAML with the reason of the
 *   check that refused it: `signature_invalid`, `audience_mismatch`, `expired`, `replayed`, `not_in_response_to`);
 * - each outcome is counted in `sso_sign_in_total{kind,outcome}`, and a failure is logged `sso_sign_in_failed`
 *   (organisation, provider, reason; never a token, an assertion or the secret); a failure beyond the 20th of the
 *   organisation within 10 minutes also counts `sso_sign_in_failures_excess_total` and logs `sso_sign_in_failures_high`
 *   (OPS-04's alert, docs/runbooks/sso.md).
 */
import type { SignInError, SsoProviderKind } from '@nexgile/platform-client'
import { SSO_TEST_GROUPS_MAX, SSO_TEST_RESULT_MINUTES } from '@nexgile/platform-client'
import { recentCount } from '../../audit/recorded.ts'
import { betaSignupGate } from '../../beta/allowlist.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { comesFrom, fromRequest } from '../address-lists/came-from.ts'
import { clearSignInCookie, cookieNames, readCookie, sessionCookie } from '../identity/cookie.ts'
import type { SignInFailureReason } from '../identity/handlers.ts'
import { FAILED_CALLBACK_LIMIT, FAILED_CALLBACK_WINDOW_SECONDS, looksLikeAttack, mayCreateAccount } from '../identity/one-address.ts'
import { cut, IdentityStore, type AttemptRow, type OrgAttempt } from '../identity/store.ts'
import { isTokenShape, sha256 } from '../identity/tokens.ts'
import { testAttributes } from './attribute-map.ts'
import { applyJit, type JitOutcome } from './jit.ts'
import type { OrgVerifiedIdentity } from './oidc-provider.ts'
import { numbersFrom, recordTest, type ProviderRow } from './providers-store.ts'
import { emailDomainOf } from './sign-in.ts'
import { networkOf } from '../../http/middleware/client-ip.ts'

export type OrgFailureReason = SignInFailureReason | 'seats_full'

export interface FailExtra {
  userId?: string | null
  details?: Record<string, unknown>
  /** The organisation's audit reason when it is not the sign-in error code (a SAML check). */
  orgReason?: string
}

type Redirect = { location: string }

/** Failed sign-ins of one organisation within `SIGN_IN_FAILURE_WINDOW_SECONDS` above which each one is a signal. */
export const SIGN_IN_FAILURE_THRESHOLD = 20
export const SIGN_IN_FAILURE_WINDOW_SECONDS = 600

/** The store and request details every flow of one app shares. */
export function signInFlows(deps: AppDeps) {
  const { config, metrics } = deps
  const names = cookieNames(config)
  const store = new IdentityStore(deps.db, config.identity, deps.now, deps.logger, deps.auditSink, betaSignupGate(deps.flags))
  const requestInfo = (ctx: RequestContext) => ({ ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512), requestId: ctx.requestId })

  /** The organisation's own record of a refused sign-in (its owners read why their people could not sign in). */
  const orgFailure = async (ctx: RequestContext, org: Pick<OrgAttempt, 'orgId' | 'providerId'>, reason: string, userId: string | null) => {
    await deps.auditSink
      .record({
        action: 'auth.sso.sign_in.failed',
        orgId: org.orgId,
        actor: { type: userId ? 'user' : 'anonymous', id: userId },
        ...(userId ? { target: { type: 'user', id: userId } } : {}),
        outcome: 'failure',
        details: { provider_id: org.providerId, reason },
        requestId: ctx.requestId,
        ip: ctx.clientIp,
        userAgent: ctx.headers.get('user-agent'),
      })
      .catch((err) => ctx.log.error('Audit event could not be written', { event: 'audit_failed', err }))
    await failureBurst(ctx, org).catch((err) => ctx.log.error('Failed sign-ins could not be counted', { event: 'sso_sign_in_failures_count_failed', err }))
  }

  /**
   * OPS-04's signal for one organisation's failed sign-ins (a metric cannot name it): each failure beyond the 20th of
   * the organisation within 10 minutes, by its `auth.sso.sign_in.failed` rows, counts
   * `sso_sign_in_failures_excess_total` and logs `sso_sign_in_failures_high` with the organisation.
   */
  const failureBurst = async (ctx: RequestContext, org: Pick<OrgAttempt, 'orgId' | 'providerId'>) => {
    const recent = await deps.db.withOrg(org.orgId, (tx) => recentCount(tx, 'auth.sso.sign_in.failed', SIGN_IN_FAILURE_WINDOW_SECONDS, SIGN_IN_FAILURE_THRESHOLD + 1), {
      name: 'sso.sign_in_failures',
    })
    if (recent <= SIGN_IN_FAILURE_THRESHOLD) return
    deps.sso.metrics.signInFailuresExcess.inc()
    ctx.log.warn("Many sign-ins through an organisation's identity provider fail", {
      event: 'sso_sign_in_failures_high',
      org_id: org.orgId,
      provider_id: org.providerId,
      window_minutes: SIGN_IN_FAILURE_WINDOW_SECONDS / 60,
    })
  }

  /** An owner's test ends here: its result is kept 10 minutes and audited; the browser goes back to the settings page. */
  const finishTest = async (ctx: RequestContext, org: OrgAttempt, returnTo: string, identity: OrgVerifiedIdentity | null, reason: string | null): Promise<Redirect> => {
    const at = new Date(deps.now())
    const result = { at: at.toISOString(), outcome: reason ? ('failed' as const) : ('succeeded' as const), reason, attributes: identity ? testAttributes(identity.claims) : {}, ...(identity && !reason ? { groups: identity.groups?.slice(0, SSO_TEST_GROUPS_MAX) ?? null } : {}) }
    await deps.db.withOrg(
      org.orgId,
      async (tx) => {
        const row = await recordTest(tx, org.providerId, org.providerConfigVersion ?? 0, result, new Date(at.getTime() + SSO_TEST_RESULT_MINUTES * 60_000))
        if (!row) return
        await deps.auditSink.record(
          {
            action: 'sso.provider.tested',
            orgId: org.orgId,
            actor: { type: 'user', id: org.testUserId },
            target: { type: 'org_identity_provider', id: org.providerId },
            outcome: reason ? 'failure' : 'success',
            details: { reason },
            requestId: ctx.requestId,
            ip: ctx.clientIp,
            userAgent: ctx.headers.get('user-agent'),
          },
          tx,
        )
      },
      { ...(org.testUserId ? { userId: org.testUserId } : {}), name: 'sso.provider_tested' },
    )
    ctx.responseHeaders.append('Set-Cookie', clearSignInCookie(names))
    ctx.log.info('Identity provider tested', { event: 'sso_provider_tested', provider_id: org.providerId, outcome: result.outcome, reason })
    return { location: `${returnTo}?test=${result.outcome}${reason ? `&reason=${reason}` : ''}` }
  }

  /** One request's flow: the lockout, then a failure or a session (see the file comment). */
  const begin = (ctx: RequestContext, kind: SsoProviderKind) => {
    const started = performance.now()
    const state = { providerMs: 0, bindingChecked: false, org: null as Pick<OrgAttempt, 'orgId' | 'providerId'> | null }
    // the same lockout as PLT-03's callback
    const lockKey = `auth.callback.failed:${networkOf(ctx.clientIp)}`

    const checkLock = async () => {
      const lock = await deps.rateLimitStore.peek(lockKey, FAILED_CALLBACK_LIMIT, FAILED_CALLBACK_WINDOW_SECONDS)
      if (lock.allowed) return
      const retryAfter = Math.max(1, Math.ceil((lock.resetAt - deps.now()) / 1000))
      metrics.rateLimitRefusals.inc({ route: ctx.route.id })
      ctx.log.warn('Sign-in callbacks locked out after failures', { event: 'rate_limited', reason: 'auth.callback.failed', retry_after_s: retryAfter })
      throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
    }

    const fail = async (reason: OrgFailureReason | string, error: SignInError, extra: FailExtra = {}): Promise<Redirect> => {
      if (looksLikeAttack(error)) await deps.rateLimitStore.hit(lockKey, FAILED_CALLBACK_LIMIT, FAILED_CALLBACK_WINDOW_SECONDS)
      metrics.authSignIns.inc({ outcome: error })
      const org = state.org
      if (org) {
        deps.sso.metrics.signIns.inc({ kind, outcome: error })
        ctx.log.warn("Sign-in through an organisation's identity provider failed", { event: 'sso_sign_in_failed', kind, reason, outcome: error, org_id: org.orgId, provider_id: org.providerId })
      } else {
        ctx.log.warn('Sign-in callback failed', { event: 'auth_callback_failed', kind, reason, outcome: error })
      }
      await store
        .recordFailure(reason, { ...requestInfo(ctx), userId: extra.userId ?? null, details: { provider: org ? `org:${org.providerId}` : 'org', ...extra.details } })
        .catch((err) => ctx.log.error('Audit event could not be written', { event: 'audit_failed', err }))
      if (org) await orgFailure(ctx, org, extra.orgReason ?? error, extra.userId ?? null)
      if (state.bindingChecked) ctx.responseHeaders.append('Set-Cookie', clearSignInCookie(names))
      metrics.authCallbackDuration.observe(undefined, Math.max(0, performance.now() - started - state.providerMs) / 1000)
      return { location: `/sign-in?error=${error}` }
    }

    /** The person of a verified identity signs in (step 6); a refusal goes through `fail`. */
    const succeed = async (attempt: AttemptRow, org: OrgAttempt, row: ProviderRow, identity: OrgVerifiedIdentity): Promise<Redirect> => {
      const info = requestInfo(ctx)
      // Step 6: the organisation verified the email's domain, so its provider speaks for that mailbox. Outside its
      // verified domains the provider's word is not enough: the email is kept unverified (never linked, PLT-03).
      const domain = emailDomainOf(identity.email)
      const domainVerified = domain
        ? await deps.db.withOrg(org.orgId, async (tx) => (await tx.named('sso.domain_verified')`select 1 from org_domains where org_id = ${tx.orgId} and domain = ${domain}::citext and state = 'verified'`).length > 0, {
            name: 'sso.domain_verified',
          })
        : false
      const person = { ...identity, emailVerified: domainVerified }
      const jitDeps = { db: deps.db, auditSink: deps.auditSink, notifier: deps.notifier, defaultMaxMembers: config.orgs.defaultMaxMembers, now: deps.now }
      const jitProvider = { id: row.id, jitEnabled: row.jitEnabled, defaultRole: row.defaultRole, groupRoles: row.groupRoles }
      const through = { orgId: org.orgId, providerId: row.id, issuedBy: numbersFrom(row), linkByEmail: domainVerified, sessionMaxHours: row.sessionMaxHours }
      const known = await store.personFor(person, through)
      const who = { email: identity.email, subject: identity.subject }
      if ((await applyJit(jitDeps, org.orgId, jitProvider, known, { dryRun: true, groups: identity.groups, person: who })) === 'seats_full') return fail('seats_full', 'seats_full', { userId: known })

      const previous = readCookie(ctx.headers.get('cookie'), names.session)
      const result = await store.finishSignIn({
        identity: person,
        org: through,
        ...info,
        previousTokenHash: isTokenShape(previous) ? sha256(previous) : null,
        mayCreateAccount: mayCreateAccount(deps, ctx, 'byCompany'),
      })
      if (result.kind !== 'ok') return fail(result.kind, result.kind, { userId: result.userId })

      const jit: JitOutcome = await applyJit(jitDeps, org.orgId, jitProvider, result.userId, { dryRun: false, groups: identity.groups, person: who, request: info })
      if (jit === 'seats_full') {
        // a seat was taken between the check and now: the new session ends at once
        await store.revokeSession(result.userId, result.sessionId, 'seats_full', info)
        return fail('seats_full', 'seats_full', { userId: result.userId })
      }
      await deps.auditSink.record({
        action: 'auth.sso.sign_in.succeeded',
        orgId: org.orgId,
        actor: { type: 'user', id: result.userId },
        target: { type: 'session', id: result.sessionId },
        outcome: 'success',
        details: {
          provider_id: org.providerId,
          user_id: result.userId,
          created: result.created,
          linked: result.linked,
          jit: jit === 'added' ? 'added' : jit === 'member' ? 'member' : jit === 'off' ? 'off' : 'skipped',
          ...(jit === 'removed' ? { jit_skipped: 'removed' as const } : {}),
          ...(result.addressFrom ? { address_from: result.addressFrom } : {}),
        },
        ...info,
      })

      const nowMs = deps.now()
      ctx.responseHeaders.append('Set-Cookie', sessionCookie(names, result.token, nowMs, result.absoluteExpiresAt.getTime()))
      ctx.responseHeaders.append('Set-Cookie', clearSignInCookie(names))
      metrics.authSignIns.inc({ outcome: 'succeeded' })
      deps.sso.metrics.signIns.inc({ kind, outcome: 'succeeded' })
      const ownMs = Math.max(0, performance.now() - started - state.providerMs)
      metrics.authCallbackDuration.observe(undefined, ownMs / 1000)
      ctx.log.info('Signed in', {
        event: 'auth_sign_in',
        outcome: 'succeeded',
        provider: identity.provider,
        user_id: result.userId,
        created: result.created,
        linked: result.linked,
        jit,
        duration_ms: Math.round(ownMs * 100) / 100,
        provider_ms: Math.round(state.providerMs * 100) / 100,
      })
      if (jit === 'off' || jit === 'removed') return { location: await landingWithout(org.orgId, result.userId, attempt.returnTo) }
      return { location: await landingOutside(ctx, org.orgId, { userId: result.userId, sessionId: result.sessionId, identityProviderId: row.id }, attempt.returnTo) }
    }

    /**
     * Where somebody lands whom the provider let in and nobody has added to the organisation. The start page would offer
     * them an organisation of their own, and the organisation's home is not found for them, both without a word: they go
     * to `/welcome?sso=not_added`, which says so. A page of their own (an invitation, a document shared with a guest) and
     * the start page of somebody who has another organisation stay.
     */
    const landingWithout = async (orgId: string, userId: string, returnTo: string): Promise<string> => {
      const [row] = await deps.db.withOrg(
        orgId,
        (tx) => tx.named('sso.not_added')<{ slug: string; elsewhere: boolean }>`
          select o.slug, exists (select 1 from memberships m where m.user_id = ${userId}) as elsewhere from organizations o where o.id = ${orgId}`,
        { userId, name: 'sso.not_added' },
      )
      const home = row ? [`/o/${row.slug}`, `/o/${row.slug}/agents`] : []
      return home.includes(returnTo) || (returnTo === '/' && !row?.elsewhere) ? '/welcome?sso=not_added' : returnTo
    }

    /**
     * Where somebody lands who signs in from an address that the organisation did not list (CTL-4). They are who they say, so they are signed in; but nothing of the organisation
     * opens, and its own page says so, from where they came and whom to ask. The start page could show them another space without a word.
     */
    const landingOutside = async (ctx: RequestContext, orgId: string, who: { userId: string; sessionId: string; identityProviderId: string }, returnTo: string): Promise<string> => {
      const principal = comesFrom({ kind: 'user', ...who } as const, fromRequest(ctx, ctx.clientIp, config.trustProxyHops))
      if (returnTo !== '/' || !deps.addressLists.outside(principal, orgId)) return returnTo
      const [row] = await deps.db.withOrg(orgId, (tx) => tx.named('sso.outside')<{ slug: string }>`select slug from organizations where id = ${orgId}`, { userId: who.userId, name: 'sso.outside' })
      return row ? `/o/${row.slug}` : returnTo
    }

    return { state, checkLock, fail, succeed }
  }

  return { names, store, begin, finishTest }
}
