/**
 * The authorization request, `GET /api/v1/oauth/authorize` (HND-06 step 6), public and cookie-free:
 *
 * 1. The client (registered, first-party, or a client ID metadata document fetched now) and the redirect URI, which
 *    must match one of the client's exactly (a loopback URI's port aside). If either cannot be trusted the answer goes
 *    to the web app's error page (`/oauth/error?code=…`), never to the redirect URI (RFC 6749 §4.1.2.1).
 * 2. `response_type=code`, PKCE S256 (`code_challenge` of 43 characters, `code_challenge_method=S256`), `state` of at
 *    most 1,024 characters, the resources (RFC 8707: allowed for the client, several for a first-party client) and the
 *    scopes. A refusal here goes to the client's redirect URI with `error`, `state` and `iss` (RFC 9207).
 * 3. The request is stored for 10 minutes and the browser goes to the consent page, `/oauth/consent?request=<id>` on
 *    the same origin; the page sends a person without a session to sign in first.
 */
import { OAUTH_WEB_PATHS, type OAuthAuthorizeQuery, type OAuthErrorPageCode } from '@nexgile/platform-client'
import type { Db } from '@nexgile/db'
import type { RedirectOutput } from '../../http/bind-routes.ts'
import type { Logger } from '../../observability/logger.ts'
import { lookupClient } from './client-lookup.ts'
import { issuerOf } from './metadata.ts'
import type { OAuthMetrics } from './metrics.ts'
import { isCodeChallenge } from './pkce.ts'
import { checkRedirectUri, redirectMatches } from './redirects.ts'
import { resolveResources, resolveScopes } from './resources.ts'
import { createRequest, withQuery } from './store.ts'
import { isTurnedOn, type ToolScopes, turnedOffWords } from './tool-scopes.ts'

/** Longest `state` stored with a request (the column's limit). */
export const STATE_MAX_LENGTH = 1024

export interface AuthorizeDeps {
  db: Db
  publicUrl: string
  extraSchemes: readonly string[]
  /** False while new client ID metadata documents are not accepted (OPS-16's `specs.oauth_registration`). */
  registrationOpen: boolean
  /** The scopes of other AI tools that are there for anybody (DOR-3, `cloud.start_outside`; USE-8, `cloud.company_map`). */
  turnedOn: ToolScopes
  metrics: OAuthMetrics
  log: Logger
  now: Date
}

/** The web app's error page for `code`. */
export function errorPage(code: OAuthErrorPageCode): RedirectOutput {
  return { location: `${OAUTH_WEB_PATHS.error}?code=${code}` }
}

/** The values of a parameter that may repeat (RFC 8707 `resource`). */
function many(value: string | string[] | undefined): string[] {
  if (value === undefined) return []
  return Array.isArray(value) ? value : [value]
}

export async function authorizeRequest(deps: AuthorizeDeps, q: OAuthAuthorizeQuery): Promise<RedirectOutput> {
  const refused = (code: OAuthErrorPageCode, reason: string) => {
    deps.log.info('OAuth authorization request shown the error page', { event: 'oauth_authorize_refused', code, reason })
    return errorPage(code)
  }
  if (!q.client_id) return refused('invalid_request', 'client_id_missing')
  const found = await lookupClient(deps.db, q.client_id, { now: deps.now, extraSchemes: deps.extraSchemes, registrationOpen: deps.registrationOpen, log: deps.log })
  if (!found.ok) return refused(found.error, found.error)
  const client = found.client
  const redirectUri = q.redirect_uri
  if (!redirectUri || !checkRedirectUri(redirectUri, deps.extraSchemes).ok || !redirectMatches(client.redirectUris, redirectUri)) {
    return refused('invalid_redirect_uri', redirectUri ? 'redirect_uri_not_registered' : 'redirect_uri_missing')
  }

  // From here the redirect URI is the client's own: refusals go back to it.
  const issuer = issuerOf(deps.publicUrl)
  const toClient = (error: string, description: string): RedirectOutput => {
    deps.log.info('OAuth authorization request refused', { event: 'oauth_authorize_refused', error, client_id: client.id })
    return { location: withQuery(redirectUri, { error, error_description: description, state: q.state, iss: issuer }), allowTarget: redirectUri }
  }
  if (q.response_type !== 'code') return toClient('unsupported_response_type', 'Only response_type=code is supported.')
  if (q.code_challenge_method !== 'S256' || !isCodeChallenge(q.code_challenge)) {
    return toClient('invalid_request', 'PKCE is required: send code_challenge (43 characters) with code_challenge_method=S256.')
  }
  if (q.state !== undefined && q.state.length > STATE_MAX_LENGTH) return toClient('invalid_request', `state may be at most ${STATE_MAX_LENGTH} characters.`)
  const resources = resolveResources(deps.publicUrl, many(q.resource), client.allowedResources)
  if (!resources.ok) return toClient(resources.error, resources.description)
  const scopes = resolveScopes(q.scope, client.kind)
  if (!scopes.ok) return toClient(scopes.error, scopes.description)
  // a client that learned of them while they were on signs in without them now, rather than not at all (RFC 6749 §3.3: the token says what it has)
  const asked = scopes.scopes.filter((scope) => isTurnedOn(scope, deps.turnedOn))
  if (asked.length === 0) return toClient('invalid_scope', turnedOffWords(scopes.scopes))
  if (resources.defaulted) deps.metrics.resourceDefaulted.inc({})

  const id = await createRequest(deps.db, {
    clientId: client.id,
    redirectUri,
    scopes: asked,
    resources: resources.resources,
    state: q.state ?? null,
    codeChallenge: q.code_challenge,
    now: deps.now,
  })
  deps.log.info('OAuth authorization request stored', { event: 'oauth_authorize', client_id: client.id, client_kind: client.kind, oauth_request_id: id })
  return { location: `${OAUTH_WEB_PATHS.consent}?request=${id}` }
}
