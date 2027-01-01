/**
 * The session cookie on every request (PLT-03 step 7) and the CSRF token check (step 8).
 *
 * The authenticator reads the session cookie, finds the session by the SHA-256 of its token (through
 * the `identity.lookup` system task, see store.ts) and refuses it (401 `unauthenticated` with a `Set-Cookie` that clears it) when it is
 * malformed, unknown, revoked, idle or absolutely expired, or its person is disabled or deleted. Nothing is cached, so
 * a revocation takes effect on the very next request. A use moves `last_seen_at` and the idle limit at most once
 * every 5 minutes. Public and webhook routes never look at the cookie.
 *
 * What the CSRF check, `GET /api/v1/me` and `requireRecentAuth` need of the session is kept beside the principal
 * object of the request (a WeakMap), never in the principal itself, which is logged.
 */
import type { SignInWay } from '@nexgile/platform-client'
import { ANONYMOUS, type Principal } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import type { Authenticator } from '../../http/middleware/authenticate.ts'
import type { CsrfVerifier } from '../../http/middleware/csrf.ts'
import { clearSessionCookie, readCookie, type CookieNames } from './cookie.ts'
import { nextIdleExpiry, sessionState, shouldTouch, type SessionLimits } from './session-expiry.ts'
import type { IdentityStore } from './store.ts'
import { isTokenShape, sameHash, sha256 } from './tokens.ts'

export interface SessionInfo {
  sessionId: string
  userId: string
  /** The cookie token of this request (the CSRF token of `GET /api/v1/me` is derived from it). */
  token: string
  csrfTokenHash: Uint8Array
  createdAt: Date
  idleExpiresAt: Date
  absoluteExpiresAt: Date
  authenticatedAt: Date
  /** When and how they proved who they are for this session (`SessionRow`): what a signature stands on (SGN-11). */
  provedAt: Date | null
  signInWay: SignInWay | null
  /** Single sign-on: the URL name of the organisation whose active provider made the session (`SessionRow`). */
  signInOrgSlug: string | null
  /** The clock the session was checked with (fake in tests). */
  now: () => number
}

const SESSIONS = new WeakMap<object, SessionInfo>()

/** The session behind a `user` principal of this request, or undefined (another kind of caller). */
export function sessionOf(principal: Principal): SessionInfo | undefined {
  return SESSIONS.get(principal)
}

export interface SessionAuthenticatorOptions {
  store: IdentityStore
  names: CookieNames
  limits: SessionLimits
  now: () => number
}

export function createSessionAuthenticator(options: SessionAuthenticatorOptions): Authenticator {
  const { store, names, limits, now } = options
  return {
    async authenticate({ request, route, log }) {
      if (route.auth === 'public' || route.auth === 'webhook') return ANONYMOUS
      const token = readCookie(request.headers.get('cookie'), names.session)
      if (token === null || token === '') return ANONYMOUS
      const refuse = (reason: string, keepsCookie = false): never => {
        log.info('Session refused', { event: 'session_refused', reason })
        throw new ApiError('unauthenticated', undefined, keepsCookie ? undefined : { headers: { 'Set-Cookie': clearSessionCookie(names) } })
      }
      if (!isTokenShape(token)) return refuse('malformed')
      const session = await store.findSession(sha256(token))
      if (!session) return refuse('unknown')
      const nowMs = now()
      const state = sessionState(session, nowMs)
      // A request that was on its way while the same browser signed in again still brings the old session. The browser has the new cookie by now, and
      // clearing it here would sign the person out at once.
      if (state !== 'active') return refuse(state, state === 'revoked' && session.isReplaced)
      let idleExpiresAt = session.idleExpiresAt
      if (shouldTouch(session.lastSeenAt, nowMs)) {
        idleExpiresAt = nextIdleExpiry(limits, session.absoluteExpiresAt, nowMs)
        try {
          await store.touchSession(session.userId, session.id, idleExpiresAt)
        } catch (err) {
          // The request goes on: the next one tries again.
          log.warn('Session last-seen update failed', { event: 'session_touch_failed', err })
          idleExpiresAt = session.idleExpiresAt
        }
      }
      const principal: Principal = { kind: 'user', userId: session.userId, sessionId: session.id, identityProviderId: session.identityProviderId }
      SESSIONS.set(principal, {
        sessionId: session.id,
        userId: session.userId,
        token,
        csrfTokenHash: session.csrfTokenHash,
        createdAt: session.createdAt,
        idleExpiresAt,
        absoluteExpiresAt: session.absoluteExpiresAt,
        authenticatedAt: session.authenticatedAt,
        provedAt: session.provedAt,
        signInWay: session.signInWay,
        signInOrgSlug: session.signInOrgSlug,
        now,
      })
      return principal
    },
  }
}

/** PLT-01's CsrfVerifier: the SHA-256 of `X-CSRF-Token` against the session's `csrf_token_hash`, in constant time. */
export const sessionCsrfVerifier: CsrfVerifier = {
  async verify({ principal, token }) {
    const session = sessionOf(principal)
    if (!session) return false
    return sameHash(sha256(token), session.csrfTokenHash)
  },
}
