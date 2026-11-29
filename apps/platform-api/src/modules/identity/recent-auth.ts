/**
 * Recent sign-in checks for sensitive actions (PLT-03 step 8). `user_sessions.authenticated_at` is when the person
 * last proved who they are (the ID token's `auth_time`, or the callback time). A route that needs a recent sign-in
 * calls `requireRecentAuth(ctx, maxAgeSeconds)` first; when the sign-in is older it answers 401 `reauth_required`
 * with `details.signInUrl`, which signs the person in again with `prompt=login` (a new session, the old one revoked
 * with `reauth`). Users: OPS-07 account deletion (5 minutes), PLT-04 organisation deletion and ownership transfer
 * (5 minutes), PLT-14 API token creation (15 minutes), PLT-18 single sign-on settings (5 minutes).
 */
import type { RequestContext } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import { safeReturnTo } from './return-to.ts'
import { sessionOf } from './sessions.ts'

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

/** The sign-in URL that proves the person's identity again and returns to `returnTo`. */
export function reauthSignInUrl(returnTo: string): string {
  return `/api/v1/auth/sign-in?prompt=login&returnTo=${encodeURIComponent(safeReturnTo(returnTo))}`
}

/**
 * Throws 401 `reauth_required` (with `details.signInUrl`) when the person signed in more than `maxAgeSeconds` ago,
 * and 401 `unauthenticated` when the caller is not a signed-in person.
 */
export function requireRecentAuth(ctx: RequestContext, maxAgeSeconds: number, options: { returnTo?: string } = {}): void {
  const session = sessionOf(ctx.principal)
  if (!session) throw new ApiError('unauthenticated')
  const ageSeconds = (session.now() - session.authenticatedAt.getTime()) / 1000
  if (ageSeconds <= maxAgeSeconds) return
  throw new ApiError('reauth_required', undefined, { details: { signInUrl: reauthSignInUrl(options.returnTo ?? refererPath(ctx)) } })
}
