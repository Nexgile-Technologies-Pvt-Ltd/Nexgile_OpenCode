/**
 * Recent sign-in checks for sensitive actions (PLT-03 step 8). `user_sessions.authenticated_at` is when the person
 * last proved who they are (the ID token's `auth_time`, or the callback time). A route that needs a recent sign-in
 * calls `requireRecentAuth(ctx, maxAgeSeconds)` first; when the sign-in is older it answers 401 `reauth_required`
 * with `details.signInUrl`, which signs the person in again the way they signed in to this session (a new session, the
 * old one revoked with `reauth`): at the account server with `prompt=login`, at their organisation's own provider
 * (PLT-18), or on our own page by a code sent to their email address (ADR 0013). Another way is no help: an account
 * made by email is refused at the account server (`account_exists`), and an organisation that requires single sign-on
 * refuses a session that came from anywhere else. Users: OPS-07 account deletion (5 minutes), PLT-04 organisation deletion and ownership transfer
 * (5 minutes), PLT-14 API token creation (15 minutes), PLT-18 single sign-on settings (5 minutes).
 */
import { SETTINGS_PROTECTED_SCOPE } from '@nexgile/platform-client'
import { protectedForToken } from '../../http/acting.ts'
import type { RequestContext } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import { safeReturnTo } from './return-to.ts'
import { sessionOf, type SessionInfo } from './sessions.ts'

/** The page to come back to: the Referer's path when it is one of our own origins, else `/`. */
function refererPath(ctx: RequestContext): string {
  const referer = ctx.headers.get('referer')
  if (!referer) return '/'
  try {
    const url = new URL(referer)
    if (url.origin !== ctx.config.publicOrigin && !ctx.config.allowedOrigins.includes(url.origin)) return '/'
    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    return '/'
  }
}

/** The sign-in URL that proves the person's identity again, the way they signed in, and returns to `returnTo`. */
export function reauthSignInUrl(returnTo: string, { signInWay, signInOrgSlug }: Pick<SessionInfo, 'signInWay' | 'signInOrgSlug'>): string {
  const back = `returnTo=${encodeURIComponent(safeReturnTo(returnTo))}`
  if (signInWay === 'email_code') return `/sign-in?${back}&again=1`
  return `${signInOrgSlug ? `/api/v1/auth/sso/${encodeURIComponent(signInOrgSlug)}` : '/api/v1/auth/sign-in'}?prompt=login&${back}`
}

/**
 * Throws 401 `reauth_required` (with `details.signInUrl`) when the person signed in more than `maxAgeSeconds` ago,
 * and 401 `unauthenticated` when the caller is not a signed-in person. A token of the settings API (CLI-10) has a scope of its own in place of the fresh
 * sign-in, for a day at most: without it 403 with the name of the scope.
 */
export function requireRecentAuth(ctx: RequestContext, maxAgeSeconds: number, options: { returnTo?: string } = {}): void {
  const isProtected = protectedForToken(ctx)
  if (isProtected === true) return
  if (isProtected === false) {
    throw new ApiError('forbidden', 'The page asks a person to sign in again for this, so a token needs the scope settings_protected:write besides, which lasts a day at most.', { details: { requiredScopes: [SETTINGS_PROTECTED_SCOPE] } })
  }
  const session = sessionOf(ctx.principal)
  if (!session) throw new ApiError('unauthenticated')
  const ageSeconds = (session.now() - session.authenticatedAt.getTime()) / 1000
  if (ageSeconds <= maxAgeSeconds) return
  throw new ApiError('reauth_required', undefined, { details: { signInUrl: reauthSignInUrl(options.returnTo ?? refererPath(ctx), session) } })
}
