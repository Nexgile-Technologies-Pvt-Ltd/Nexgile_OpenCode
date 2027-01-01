/**
 * Sources of a cloud workspace and their hosted OAuth sign-in (WEB-16).
 *
 * GET /api/v1/oauth/source-callback                              sourceSignIns.callback      the signed-in person who started the sign-in
 * GET /api/v1/orgs/:orgId/workspaces/:workspaceId/sources        sourceSignIns.listSources   workspace.connect (the owner, editors, viewers)
 *
 * A browser tab asks its workspace's runner for a sign-in (`oauth:start` with `callbackUrl` set to this origin's
 * `SOURCE_CALLBACK_PATH`); the runner records it with platform-api (`runner.sourceSignIns.create`, in
 * `@nexgile/platform-client/internal`) before the tab opens the provider's page. The provider sends the person back
 * to the callback, which checks the record against the signed-in person and hands the code to that runner
 * (`oauth:completeHosted`), then sends the person on (303) to the web app's `OAUTH_DONE_PATH` with `result` (one of
 * `OAUTH_DONE_RESULTS`) and, once the person is known to be allowed to see it, `source` (the source's slug). The
 * callback never shows or logs the code or the state.
 *
 * The list route answers the workspace's sources (slug, name, type, enabled, connection state; never a URL, a header
 * or a credential) from its runner, or `{ sources: null, reason: 'workspace_stopped' }` when the workspace is not
 * running: it never starts one (SAG-04's picker offers "Start the workspace to list its sources").
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id } from './common.ts'

/** The hosted callback every source sign-in of the cloud returns to (a provider app registers `<origin>` + this). */
export const SOURCE_CALLBACK_PATH = '/api/v1/oauth/source-callback'

/** The web app's page the callback sends the person to (WEB-16's `OAuthDonePage`). */
export const OAUTH_DONE_PATH = '/oauth/done'

/**
 * `result` of `/oauth/done`:
 * - `ok`: the source is signed in; `denied`: the provider, or the person on its page, refused; `error`: the code could
 *   not be used (the token exchange failed, or the runner could not finish);
 * - `expired`: no live sign-in for that link (used already, older than 10 minutes, or the runner restarted);
 * - `wrong_account`: the sign-in was started by another person than the one signed in to Nexgile in this browser;
 * - `forbidden`: the person may no longer change the workspace's sources (not its owner or an editor);
 * - `signed_out`: nobody is signed in to Nexgile in this browser;
 * - `workspace_unavailable`: the workspace could not be started within a minute.
 */
export const OAUTH_DONE_RESULTS = ['ok', 'denied', 'error', 'expired', 'wrong_account', 'forbidden', 'signed_out', 'workspace_unavailable'] as const
export type OAuthDoneResult = (typeof OAUTH_DONE_RESULTS)[number]

/** A source's slug, as the engine names its folder (`sources/<slug>`). */
export const SourceSlug = z.string().min(1).max(100).regex(/^[a-z0-9-]+$/)

/**
 * The provider's redirect back (RFC 6749 §4.1.2): `code` and `state`, or `error` (with `error_description`).
 * Not strict: providers add their own parameters (`scope`, `session_state`, `iss`, `authuser`, …), which are dropped
 * instead of refusing the sign-in.
 */
export const SourceCallbackQuery = z.object({
  code: z.string().min(1).max(4096).optional(),
  state: z.string().min(1).max(2048).optional(),
  error: z.string().max(256).optional(),
  error_description: z.string().max(2048).optional(),
  /** Who answers (RFC 9207), for the sign-in of a person with their own account (CTL-7). */
  iss: z.string().max(2048).optional(),
})
export type SourceCallbackQuery = z.infer<typeof SourceCallbackQuery>

/** How a source of a workspace stands: signed in, waiting for a sign-in, failing, never checked, or a local source turned off. */
export const SOURCE_CONNECTION_STATUSES = ['connected', 'needs_auth', 'failed', 'untested', 'local_disabled'] as const
export type SourceConnectionStatus = (typeof SOURCE_CONNECTION_STATUSES)[number]

/** A source name is cut to this many characters in a list. */
export const SOURCE_NAME_MAX = 200
/** At most this many sources are listed for a workspace. */
export const WORKSPACE_SOURCES_MAX = 500

/** One source of a cloud workspace: never a URL, header or credential. */
export const WorkspaceSource = z.strictObject({
  slug: SourceSlug,
  name: z.string().max(SOURCE_NAME_MAX),
  type: z.enum(['mcp', 'api', 'local']),
  enabled: z.boolean(),
  connectionStatus: z.enum(SOURCE_CONNECTION_STATUSES).optional(),
})
export type WorkspaceSource = z.infer<typeof WorkspaceSource>

export const WorkspaceSourcesResponse = z.union([
  z.strictObject({ sources: z.array(WorkspaceSource).max(WORKSPACE_SOURCES_MAX) }),
  /** The workspace is not running; it was not started to list them. */
  z.strictObject({ sources: z.null(), reason: z.literal('workspace_stopped') }),
])
export type WorkspaceSourcesResponse = z.infer<typeof WorkspaceSourcesResponse>

const WorkspaceParams = z.strictObject({ orgId: Id, workspaceId: Id })

export const SOURCE_SIGN_IN_ROUTES = {
  'sourceSignIns.callback': defineRoute({
    id: 'sourceSignIns.callback',
    method: 'GET',
    path: SOURCE_CALLBACK_PATH,
    query: SourceCallbackQuery,
    response: { kind: 'redirect' },
    status: 303,
    // Without a usable session the answer is still a redirect (`result=signed_out`), not a 401: platform-api's
    // handler takes that caller (its `signedOut` option).
    auth: 'session',
    scope: 'user',
  }),
  'sourceSignIns.listSources': defineRoute({
    id: 'sourceSignIns.listSources',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/sources',
    params: WorkspaceParams,
    response: WorkspaceSourcesResponse,
    auth: 'session',
    scope: 'org',
  }),
} as const
