/**
 * WEB-16's runner channels about sources, as platform-api's `source-oauth` service calls them (PLT-15's
 * `callRunner`, `PLATFORM_SERVICES`): `oauth:completeHosted` (the hosted callback hands a sign-in's code to the runner
 * that recorded it) and `cloud-workspace:list-sources` (the workspace's sources, never a URL, header or credential), and
 * the limit of `cloud-workspace:check-egress`.
 *
 * Kept apart from source-sign-ins.ts, whose record schemas the route table carries into every bundle of the main
 * entry; these are for the runner and platform-api only.
 *
 * Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import { SourceSlug, WORKSPACE_SOURCES_MAX, WorkspaceSource } from '../schemas/source-sign-ins.ts'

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

/**
 * One source of a cloud workspace, as `cloud-workspace:list-sources` answers it: never a URL, header or credential.
 * The same schema as the public `WorkspaceSource` that `sourceSignIns.listSources` passes on.
 */
export const CloudWorkspaceSource = WorkspaceSource
export type CloudWorkspaceSource = z.infer<typeof CloudWorkspaceSource>

export const CloudWorkspaceSources = z.strictObject({ sources: z.array(CloudWorkspaceSource).max(WORKSPACE_SOURCES_MAX) })
export type CloudWorkspaceSources = z.infer<typeof CloudWorkspaceSources>

/** `cloud-workspace:check-egress`: at most this many hosts a call. */
export const CHECK_EGRESS_MAX_HOSTS = 20
