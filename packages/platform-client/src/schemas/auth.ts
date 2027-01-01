/**
 * Sign-in routes of apps/platform-api (PLT-03): a code sent by email (ADR 0013, the built-in sign-in), and an OpenID
 * Connect client of the Nexgile account server where one is configured (ADR 0004).
 * docs/cloud/sign-in.md describes the flows, the cookies and the `/sign-in?error=<code>` codes.
 */
import { AppLanguageSchema } from './languages.ts'
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Email } from './common.ts'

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
  // OPS-13: the network address made 10 new accounts of people nobody waits for in the last hour (existing accounts still
  // sign in from it, and so do people whom an organisation invited or whose domain it confirmed).
  'signup_limited',
  // The network address began more sign-ins in a minute than one address may.
  'too_many',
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
  /** SGN-11, with `prompt=login`: the provider is asked to say when the person signed in (`max_age=0`), as a signature needs. */
  maxAge: z.literal('0').optional(),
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

/** The sign-in by email code (ADR 0013): 8 digits, good for 10 minutes and 5 tries, in the browser that asked. */
export const EMAIL_SIGN_IN_CODE_LENGTH = 8
export const EMAIL_SIGN_IN_CODE_MINUTES = 10
export const EMAIL_SIGN_IN_CODE_ATTEMPTS = 5
/** The code as the server takes it: exactly `EMAIL_SIGN_IN_CODE_LENGTH` digits (the page drops spaces and dashes). */
export const EMAIL_SIGN_IN_CODE_PATTERN = /^[0-9]{8}$/

/** Which sign-ins this deployment offers; the sign-in page shows only these. */
export const SignInMethodsResponse = z.strictObject({
  /** A code sent to the person's email address (`PLATFORM_EMAIL_SIGNIN`). */
  email: z.boolean(),
  /** The Nexgile account server (`PLATFORM_OIDC_CLIENT_ID` is set): `GET /api/v1/auth/sign-in`. */
  account: z.boolean(),
  /** EVR-5: the pages before the sign-in are in the browser's language too (`cloud.languages` is on for everybody). Absent: English. */
  languages: z.literal(true).optional(),
  /** CTL-10: an installation for one customer (`PLATFORM_SINGLE_ORG`): the account is the company's own, and nobody can sign up. Absent otherwise. */
  isSingleOrg: z.literal(true).optional(),
})
export type SignInMethods = z.infer<typeof SignInMethodsResponse>

export const EmailSignInStartBody = z.strictObject({
  email: Email,
  /** A path of the web app to land on after sign-in; anything that is not a local path means `/`. */
  returnTo: z.string().max(8192).optional(),
  /**
   * The token of the link the person came with: an invitation, a guest's, or a step of a setup. Everybody in an office has
   * one network address, and its limits do not count people whom an organisation waits for. It changes nothing else.
   */
  link: z.string().max(128).optional(),
  /** EVR-5: the language of the page, for the email with the code. Left out: English. */
  language: AppLanguageSchema.optional(),
})
/** The same answer for every address, with or without an account: the code was sent and is good this long. */
export const EmailSignInStartResponse = z.strictObject({
  expiresInSeconds: z.number().int().min(1).max(3600),
})

export const EmailSignInVerifyBody = z.strictObject({
  code: z.string().max(EMAIL_SIGN_IN_CODE_LENGTH).regex(EMAIL_SIGN_IN_CODE_PATTERN),
})
/** Signed in: the session cookie is set, and the page goes to `returnTo`. */
export const EmailSignInVerifyResponse = z.strictObject({
  returnTo: z.string().max(RETURN_TO_MAX_LENGTH),
})

/**
 * Why `auth.email.verify` answered 400 `sign_in_code_invalid` (`details.reason`): the code is not the one sent
 * (`details.attemptsLeft` tries remain), it expired or was used, the fifth wrong try ended it, or this browser asked
 * for no code (the request was made in another browser, or its cookie is gone).
 */
export const EMAIL_SIGN_IN_CODE_REASONS = ['wrong', 'expired', 'attempts', 'no_request'] as const
export type EmailSignInCodeReason = (typeof EMAIL_SIGN_IN_CODE_REASONS)[number]

/**
 * The sign-in errors `auth.email.start` and `auth.email.verify` answer as 403 `sign_in_refused` (`details.error`):
 * the same refusals as the callback's `/sign-in?error=<code>`, with the same words.
 */
export const EMAIL_SIGN_IN_REFUSALS = [
  'account_exists',
  'user_disabled',
  'account_suspended',
  'domain_not_allowed',
  'not_in_beta',
  'signup_closed',
  'signup_limited',
] as const satisfies readonly SignInError[]
export type EmailSignInRefusal = (typeof EMAIL_SIGN_IN_REFUSALS)[number]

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
  /** Which sign-ins the deployment offers (the sign-in page asks before it draws its buttons). */
  'auth.methods': defineRoute({
    id: 'auth.methods',
    method: 'GET',
    path: '/api/v1/auth/methods',
    response: SignInMethodsResponse,
    auth: 'public',
    scope: 'none',
  }),
  /**
   * Sends an 8-digit code to the address and sets the browser binding cookie. A first sign-in makes the account, so
   * signing up and signing in are the same two requests. 403 `sign_in_refused` for an address outside
   * `PLATFORM_SIGNIN_ALLOWED_EMAIL_DOMAINS`; 503 `unavailable` when the email could not be handed to the provider.
   */
  'auth.email.start': defineRoute({
    id: 'auth.email.start',
    method: 'POST',
    path: '/api/v1/auth/email/start',
    body: EmailSignInStartBody,
    response: EmailSignInStartResponse,
    auth: 'public',
    scope: 'user',
    idempotency: { refuse: 'a public route has no caller to keep a stored answer for; each request sends a new code' },
    maxBodyBytes: 16 * 1024,
  }),
  /**
   * Checks the code against the request of this browser (the binding cookie) and signs the person in: the session
   * cookie is set and `returnTo` answered. 400 `sign_in_code_invalid` (`details.reason`, `details.attemptsLeft`);
   * 403 `sign_in_refused` (`details.error`) when the person may not sign in.
   */
  'auth.email.verify': defineRoute({
    id: 'auth.email.verify',
    method: 'POST',
    path: '/api/v1/auth/email/verify',
    body: EmailSignInVerifyBody,
    response: EmailSignInVerifyResponse,
    auth: 'public',
    scope: 'user',
    idempotency: { refuse: 'the answer comes with a session cookie, which is never stored; a code is used once' },
    maxBodyBytes: 4 * 1024,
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
