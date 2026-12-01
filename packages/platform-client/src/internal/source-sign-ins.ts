/**
 * WEB-16's hosted source sign-in, the runner's side: before `oauth:start` answers a tab, the runner records the sign-in
 * with platform-api, which the hosted callback (`GET /api/v1/oauth/source-callback`) checks before it hands the code to
 * that runner (`oauth:completeHosted`).
 *
 * POST /internal/v1/runner/source-sign-ins   runner.sourceSignIns.create   the session token (PLT-15)
 *
 * The workspace and organisation come from the credential. The state itself never leaves the runner: only its SHA-256
 * (base64url, no padding) is recorded, which the callback compares with the hash of the state it receives.
 *
 * Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'

/** The internal route, under `/internal/v1/runner/`. */
export const SOURCE_SIGN_INS_ROUTE = 'source-sign-ins'

/** A recorded sign-in expires at most this long after it is recorded (WEB-16 step 4). */
export const SOURCE_SIGN_IN_MAX_LIFETIME_SECONDS = 10 * 60

/** Pending (not consumed, not expired) sign-ins a workspace may have at once; one more answers 429. */
export const SOURCE_SIGN_INS_PENDING_PER_WORKSPACE = 20

/** A source's slug, as the engine names its folder (`sources/<slug>`). */
export const SourceSlug = z.string().min(1).max(100).regex(/^[a-z0-9-]+$/)

/** base64url (no padding) of a SHA-256: 43 characters. */
export const StateHash = z.string().regex(/^[A-Za-z0-9_-]{43}$/)

export const SourceSignInRecordRequest = z.strictObject({
  stateHash: StateHash,
  /** The engine's flow id (`oauth:start`'s answer). */
  flowId: z.string().min(1).max(100).regex(/^[A-Za-z0-9-]+$/),
  sourceSlug: SourceSlug,
  /** The person who started it (their token's `sub`), who must hold a role on the workspace. */
  userId: z.string().uuid(),
  /** When the engine forgets the flow: at most `SOURCE_SIGN_IN_MAX_LIFETIME_SECONDS` from now. */
  expiresAt: z.string().datetime({ offset: true }),
})
export type SourceSignInRecordRequest = z.infer<typeof SourceSignInRecordRequest>

export const SourceSignInRecordResponse = z.object({ recorded: z.literal(true) })
export type SourceSignInRecordResponse = z.infer<typeof SourceSignInRecordResponse>

/**
 * What the runner's `oauth:completeHosted` answers platform-api: the source signed in, or why not. `expired`: no live
 * flow for that state (expired, ended, or the runner restarted since); `state_mismatch`: the state belongs to another
 * flow or workspace; `wrong_account`: the flow was started by someone else; `denied`: the provider (or the person on
 * its page) refused; `token_exchange_failed`: the provider refused the code, with its OAuth error code when it gave a
 * known one (never its body).
 */
export const SOURCE_OAUTH_FAILURES = ['expired', 'state_mismatch', 'wrong_account', 'denied', 'token_exchange_failed'] as const
export type SourceOAuthFailure = (typeof SOURCE_OAUTH_FAILURES)[number]

export const CompleteHostedArgs = z.strictObject({
  flowId: z.string().min(1).max(100),
  state: z.string().min(1).max(2048),
  code: z.string().min(1).max(4096).optional(),
  error: z.string().min(1).max(200).optional(),
})
export type CompleteHostedArgs = z.infer<typeof CompleteHostedArgs>

export const CompleteHostedResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), sourceSlug: SourceSlug }),
  z.object({
    ok: z.literal(false),
    reason: z.enum(SOURCE_OAUTH_FAILURES),
    sourceSlug: SourceSlug.optional(),
    /** The provider's OAuth error code (`invalid_grant`, `access_denied`, …), when it is a standard one. */
    providerError: z.string().regex(/^[a-z_]{1,64}$/).optional(),
  }),
])
export type CompleteHostedResult = z.infer<typeof CompleteHostedResult>

/** The standard OAuth 2.0 error codes (RFC 6749 §4.1.2.1 and §5.2): the only provider words passed on. */
export const OAUTH_ERROR_CODES = [
  'invalid_request', 'unauthorized_client', 'access_denied', 'unsupported_response_type', 'invalid_scope', 'server_error',
  'temporarily_unavailable', 'invalid_client', 'invalid_grant', 'unsupported_grant_type',
] as const

/** The first standard OAuth error code named in `text`, or undefined. */
export function oauthErrorCodeIn(text: string | undefined): string | undefined {
  if (!text) return undefined
  return OAUTH_ERROR_CODES.find(code => new RegExp(`(^|[^a-z_])${code}([^a-z_]|$)`).test(text))
}

/** One source of a cloud workspace, as `cloud-workspace:list-sources` answers it: never a URL, header or credential. */
export const CloudWorkspaceSource = z.object({
  slug: SourceSlug,
  name: z.string(),
  type: z.enum(['mcp', 'api', 'local']),
  enabled: z.boolean(),
  connectionStatus: z.enum(['connected', 'needs_auth', 'failed', 'untested', 'local_disabled']).optional(),
})
export type CloudWorkspaceSource = z.infer<typeof CloudWorkspaceSource>

export const CloudWorkspaceSources = z.object({ sources: z.array(CloudWorkspaceSource) })
export type CloudWorkspaceSources = z.infer<typeof CloudWorkspaceSources>

/** `cloud-workspace:check-egress`: at most this many hosts a call. */
export const CHECK_EGRESS_MAX_HOSTS = 20
