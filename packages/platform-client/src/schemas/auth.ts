/**
 * Sign-in routes of apps/platform-api (PLT-03): an OpenID Connect client of the Nexgile account server.
 * docs/cloud/sign-in.md describes the flow, the cookies and the `/sign-in?error=<code>` codes.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'

/** Most characters of a `returnTo` path that is kept; a longer (or unsafe) one sends the person to `/`. */
export const RETURN_TO_MAX_LENGTH = 2048

/** The codes of `/sign-in?error=<code>` that the callback and the sign-in start redirect to (WEB-03 words them). */
export const SIGN_IN_ERRORS = [
  'state_invalid',
  'binding_mismatch',
  'token_invalid',
  'denied',
  'provider_error',
  'provider_unavailable',
  'account_exists',
  'user_disabled',
  'domain_not_allowed',
  // OPS-16: `cloud.beta_allowlist` is on and the email, its domain or an invitation is not on the allow-list (the
  // page shows the waitlist form), or `cloud.signup` is off (new accounts are not made; existing ones still sign in).
  'not_in_beta',
  'signup_closed',
  // OPS-13: the address made 10 new accounts in the last hour (existing accounts still sign in from it).
  'signup_limited',
  // OPS-13: an operator suspended the account (no session is made; the page names support).
  'account_suspended',
  // PLT-18: `GET /api/v1/auth/sso/<orgSlug>` for an organisation without an active provider (or no such slug), the
  // organisation's provider sent no email address, and just-in-time membership found no free seat.
  'sso_unavailable',
  'attribute_missing',
  'seats_full',
] as const
export type SignInError = (typeof SIGN_IN_ERRORS)[number]

export const SignInQuery = z.strictObject({
  /** A path of the web app to land on after sign-in (`/o/<orgSlug>/...`); anything that is not a local path means `/`. */
  returnTo: z.string().max(8192).optional(),
  /** `login` makes the person prove who they are again (recent sign-in checks); `select_account` shows the account choice. */
  prompt: z.enum(['login', 'select_account']).optional(),
  /** Passed to the provider as `login_hint` (an email address, or a verified domain for PLT-18). */
  loginHint: z.string().min(1).max(320).optional(),
})

/**
 * The provider's redirect back. Not a strict object: providers add parameters of their own (`iss` of RFC 9207,
 * `session_state`, `scope`), which are dropped instead of refusing the sign-in.
 */
export const CallbackQuery = z.object({
  code: z.string().min(1).max(2048).optional(),
  state: z.string().min(1).max(512).optional(),
  error: z.string().max(256).optional(),
  error_description: z.string().max(2048).optional(),
})

export const SignOutResponse = z.strictObject({
  /** The provider's logout page, when it has one (RP-initiated logout); null otherwise. */
  endSessionUrl: z.string().max(4096).nullable(),
})

export type SignOut = z.infer<typeof SignOutResponse>

export const AUTH_ROUTES = {
  'auth.signIn': defineRoute({
    id: 'auth.signIn',
    method: 'GET',
    path: '/api/v1/auth/sign-in',
    query: SignInQuery,
    response: { kind: 'redirect' },
    status: 302,
    auth: 'public',
    scope: 'user',
  }),
  'auth.callback': defineRoute({
    id: 'auth.callback',
    method: 'GET',
    path: '/api/v1/auth/callback',
    query: CallbackQuery,
    response: { kind: 'redirect' },
    status: 302,
    auth: 'public',
    scope: 'user',
  }),
  'auth.signOut': defineRoute({
    id: 'auth.signOut',
    method: 'POST',
    path: '/api/v1/auth/sign-out',
    response: SignOutResponse,
    auth: 'session',
    scope: 'user',
  }),
} as const
