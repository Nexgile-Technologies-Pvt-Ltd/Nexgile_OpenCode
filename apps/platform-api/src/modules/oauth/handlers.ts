/**
 * The OAuth routes (HND-06): the three discovery documents, dynamic client registration, authorize, the token endpoint
 * and revocation, all public and cookie-free (every origin but authorize, which a browser navigates to: `cors: 'any'`
 * in packages/platform-client); and the consent page's two routes, which are the signed-in person's (session, CSRF).
 *
 * Registration (`POST /api/v1/oauth/register`, RFC 7591): 10 per hour from one address (the route's rule) and 1,000 per
 * day from everyone together (counted here, logged `oauth_registration_flood` and alerted by OPS-04 when reached). A
 * refusal is an OAuth error body with 400; a client is answered 201 without a secret, with `/mcp` as its only
 * resource. `oauth.client_registered` is written in the transaction that stores the client. While OPS-16's kill
 * switch `specs.oauth_registration` is off, registration answers 503 `temporarily_unavailable` and authorize refuses a
 * client ID metadata document it has not stored yet; stored clients keep working.
 *
 * DOR-3: `cowork:read` and `cowork:write` are named, asked for and granted only while `cloud.start_outside` is on: in the documents for
 * anybody, on the consent page and in a grant for a person with an organisation that has it.
 *
 * Connected apps (`/api/v1/me/oauth-grants`, grants.ts) lists the signed-in person's grants and revokes one.
 */
import { COWORK_OAUTH_SCOPES, DEFAULT_OAUTH_SCOPES, isCoworkOAuthScope, type Routes } from '@nexgile/platform-client'
import { WithStatus, type HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { START_OUTSIDE_FLAG } from '../../cowork/threads/service.ts'
import { organisationsWithThreads } from '../../mcp/cowork/access.ts'
import { dbMcpStore } from '../../mcp/store.ts'
import { authorizeRequest } from './authorize.ts'
import { registerClient } from './clients.ts'
import { consentView } from './consent.ts'
import { authorizationServerMetadata, issuerOf, METADATA_CACHE_CONTROL, protectedResourceMetadata } from './metadata.ts'
import { checkRegistration } from './register.ts'
import { scopeString } from './resources.ts'
import { listGrants, revokeOwnGrant } from './grants.ts'
import { decideRequest, openRequest, touchClient } from './store.ts'
import { readForm, revokeRequest, TOKEN_REQUESTS_PER_CLIENT_MINUTE, tokenError, tokenRequest } from './token.ts'

/** Registrations from one address per hour (the route's rule): each coding agent on each computer of an office registers itself once. */
export const REGISTRATIONS_PER_IP_HOUR = 200
/** Registrations from everyone together per day (counted by the handler). */
export const REGISTRATIONS_PER_DAY = 5_000

const DOCUMENT_LIMIT = { key: 'ip', limit: 60, windowSeconds: 60 } as const
const PUBLIC_DOCUMENT = 'an OAuth discovery document (RFC 8414, RFC 9728): clients read it before anyone signs in'

type OAuthHandlers = {
  'oauth.serverMetadata': HandlerDef<Routes['oauth.serverMetadata']>
  'oauth.resourceMetadataMcp': HandlerDef<Routes['oauth.resourceMetadataMcp']>
  'oauth.resourceMetadataApi': HandlerDef<Routes['oauth.resourceMetadataApi']>
  'oauth.resourceMetadataGateway': HandlerDef<Routes['oauth.resourceMetadataGateway']>
  'oauth.register': HandlerDef<Routes['oauth.register']>
  'oauth.authorize': HandlerDef<Routes['oauth.authorize']>
  'oauth.token': HandlerDef<Routes['oauth.token']>
  'oauth.revoke': HandlerDef<Routes['oauth.revoke']>
  'oauth.requests.get': HandlerDef<Routes['oauth.requests.get']>
  'oauth.requests.decide': HandlerDef<Routes['oauth.requests.decide']>
  'me.oauthGrants.list': HandlerDef<Routes['me.oauthGrants.list']>
  'me.oauthGrants.revoke': HandlerDef<Routes['me.oauthGrants.revoke']>
}

/** Authorization requests from one address per minute. */
export const AUTHORIZE_PER_IP_MINUTE = 300

/** Token requests from one address per minute: the desktop app and each coding agent of an office ask once an hour. */
export const TOKEN_REQUESTS_PER_IP_MINUTE = 300

const sessionOf = (ctx: RequestContext) => {
  if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
  return ctx.principal
}
const signedIn = (ctx: RequestContext): string => sessionOf(ctx).userId

async function formOf(bodyStream: ReadableStream<Uint8Array> | undefined) {
  return readForm(await new Response(bodyStream ?? null).text())
}

const oauthError = (status: number, error: string, description: string) => new WithStatus(status, { error, error_description: description })

export function oauthHandlers(deps: AppDeps): OAuthHandlers {
  const { config } = deps
  const metrics = deps.oauth.metrics
  const mcpStore = dbMcpStore(deps.db)
  /** OPS-16's kill switch for new clients (registration, and metadata documents not stored yet). */
  const registrationOpen = () => deps.flags.isEnabled('specs.oauth_registration')
  /** DOR-3: the scopes of Cowork's threads are named to nobody while no organisation has them. */
  const coworkOpen = () => deps.flags.isOpenForAnybody(START_OUTSIDE_FLAG)
  /** The names of the person's organisations in which these scopes count. */
  const coworkOf = async (userId: string) => (await organisationsWithThreads(deps, mcpStore, userId)).map(({ name }) => name)
  return {
    'oauth.serverMetadata': {
      authz: { public: PUBLIC_DOCUMENT },
      rateLimit: DOCUMENT_LIMIT,
      audit: null,
      async handle(ctx) {
        ctx.responseHeaders.set('Cache-Control', METADATA_CACHE_CONTROL)
        return authorizationServerMetadata(config.publicUrl, coworkOpen())
      },
    },
    'oauth.resourceMetadataMcp': {
      authz: { public: PUBLIC_DOCUMENT },
      rateLimit: DOCUMENT_LIMIT,
      audit: null,
      async handle(ctx) {
        ctx.responseHeaders.set('Cache-Control', METADATA_CACHE_CONTROL)
        return protectedResourceMetadata(config.publicUrl, '/mcp', coworkOpen())
      },
    },
    'oauth.resourceMetadataApi': {
      authz: { public: PUBLIC_DOCUMENT },
      rateLimit: DOCUMENT_LIMIT,
      audit: null,
      async handle(ctx) {
        ctx.responseHeaders.set('Cache-Control', METADATA_CACHE_CONTROL)
        return protectedResourceMetadata(config.publicUrl, '/api')
      },
    },
    'oauth.resourceMetadataGateway': {
      authz: { public: PUBLIC_DOCUMENT },
      rateLimit: DOCUMENT_LIMIT,
      audit: null,
      async handle(ctx) {
        ctx.responseHeaders.set('Cache-Control', METADATA_CACHE_CONTROL)
        return protectedResourceMetadata(config.publicUrl, '/gateway')
      },
    },
    'oauth.register': {
      authz: { public: 'dynamic client registration (RFC 7591): an MCP client registers itself before anyone signs in' },
      rateLimit: { key: 'ip', limit: REGISTRATIONS_PER_IP_HOUR, windowSeconds: 3600 },
      audit: { none: 'oauth.client_registered is written in the transaction that stores the client, only when one is made' },
      async handle(ctx, { bodyStream }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        if (!registrationOpen()) {
          metrics.registrations.inc({ result: 'disabled' })
          ctx.log.info('Client registration refused: specs.oauth_registration is off', { event: 'oauth_registration_disabled' })
          return oauthError(503, 'temporarily_unavailable', 'Client registration is turned off for now')
        }
        const overall = await deps.rateLimitStore.hit('oauth.register|global', REGISTRATIONS_PER_DAY, 86_400)
        if (!overall.allowed) {
          metrics.registrations.inc({ result: 'rate_limited' })
          const retryAfter = Math.max(1, Math.ceil((overall.resetAt - deps.now()) / 1000))
          ctx.log.warn('Client registrations reached the daily limit of everyone together', { event: 'oauth_registration_flood', limit: REGISTRATIONS_PER_DAY })
          throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
        }
        const text = await new Response(bodyStream ?? null).text()
        let body: unknown
        try {
          body = JSON.parse(text)
        } catch {
          metrics.registrations.inc({ result: 'refused' })
          return oauthError(400, 'invalid_client_metadata', 'The body must be a JSON object of client metadata.')
        }
        const check = checkRegistration(body, config.oauth.extraRedirectSchemes)
        if (!check.ok) {
          metrics.registrations.inc({ result: 'refused' })
          ctx.log.info('Client registration refused', { event: 'oauth_registration_refused', error: check.error })
          return oauthError(400, check.error, check.description)
        }
        const client = await registerClient(deps.db, deps.auditSink, check.client, {
          ip: ctx.clientIp,
          userAgent: ctx.headers.get('user-agent'),
          requestId: ctx.requestId,
          now: new Date(deps.now()),
        })
        metrics.registrations.inc({ result: 'created' })
        ctx.log.info('OAuth client registered', { event: 'oauth_client_registered', client_id: client.id })
        return {
          client_id: client.id,
          client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
          client_name: client.clientName,
          redirect_uris: client.redirectUris,
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          token_endpoint_auth_method: 'none',
          scope: scopeString([...DEFAULT_OAUTH_SCOPES, ...(coworkOpen() ? COWORK_OAUTH_SCOPES : [])]),
          ...(client.clientUri ? { client_uri: client.clientUri } : {}),
          ...(client.softwareId ? { software_id: client.softwareId } : {}),
          ...(client.softwareVersion ? { software_version: client.softwareVersion } : {}),
        }
      },
    },
    'oauth.authorize': {
      authz: { public: 'the OAuth authorization request (RFC 6749 §4.1.1): a browser arrives from a client before anyone signs in; the consent page asks for the session' },
      rateLimit: { key: 'ip', limit: AUTHORIZE_PER_IP_MINUTE, windowSeconds: 60 },
      audit: null,
      registeredRedirect: { reason: "an OAuth error goes back to the client's redirect URI after authorize checked it against the client's registered ones (RFC 6749 §4.1.2.1), which may be a loopback http or private-use URI" },
      async handle(ctx, { query }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return authorizeRequest(
          { db: deps.db, publicUrl: config.publicUrl, extraSchemes: config.oauth.extraRedirectSchemes, registrationOpen: registrationOpen(), coworkOpen: coworkOpen(), metrics, log: ctx.log, now: new Date(deps.now()) },
          query,
        )
      },
    },
    'oauth.token': {
      authz: { public: 'the OAuth token endpoint (RFC 6749 §3.2): public clients authenticate with PKCE and their code or refresh token, never a cookie' },
      rateLimit: { key: 'ip', limit: TOKEN_REQUESTS_PER_IP_MINUTE, windowSeconds: 60 },
      audit: { none: "issuing tokens changes nothing a person sees: the grant's rows are audited at consent, and a refresh token reuse writes oauth.refresh_reuse in its own transaction" },
      async handle(ctx, { bodyStream }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        ctx.responseHeaders.set('Pragma', 'no-cache')
        const form = await formOf(bodyStream)
        if (!form.ok) return tokenError(400, 'invalid_request', form.description)
        const clientId = form.get('client_id')
        if (clientId) {
          // With the address: every desktop app has the same client id, and no one place may use up what all of them share.
          const own = await deps.rateLimitStore.hit(`oauth.token|client:${clientId.slice(0, 200)}|ip:${ctx.clientIp}`, TOKEN_REQUESTS_PER_CLIENT_MINUTE, 60)
          if (!own.allowed) {
            const retryAfter = Math.max(1, Math.ceil((own.resetAt - deps.now()) / 1000))
            throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(retryAfter) }, details: { retryAfterSeconds: retryAfter } })
          }
        }
        const answer = await tokenRequest(
          {
            db: deps.db,
            audit: deps.auditSink,
            publicUrl: config.publicUrl,
            lifetimes: config.oauth,
            metrics,
            log: ctx.log,
            now: new Date(deps.now()),
            meta: { ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent'), requestId: ctx.requestId },
          },
          form,
        )
        if (answer.ok) return answer.body
        if (answer.status === 503) ctx.responseHeaders.set('Retry-After', '5')
        return tokenError(answer.status, answer.error, answer.description)
      },
    },
    'oauth.revoke': {
      authz: { public: 'OAuth token revocation (RFC 7009): whoever holds a token may revoke it, with no cookie' },
      rateLimit: { key: 'ip', limit: 60, windowSeconds: 60 },
      audit: { none: 'a client revoking its own token ends only that token or its family, as signing out of that client does' },
      async handle(ctx, { bodyStream }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const form = await formOf(bodyStream)
        if (!form.ok) return tokenError(400, 'invalid_request', form.description)
        const done = await revokeRequest({ db: deps.db, log: ctx.log, now: new Date(deps.now()) }, form)
        return done ? {} : tokenError(400, 'invalid_request', 'token is required.')
      },
    },
    'oauth.requests.get': {
      authz: async (ctx) => (ctx.principal.kind === 'user' ? 'allow' : 'deny'),
      rateLimit: { key: 'user', limit: 60, windowSeconds: 60 },
      audit: null,
      async handle(ctx, { params }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const request = await openRequest(deps.db, signedIn(ctx), params.requestId, new Date(deps.now()))
        if (!request) throw new ApiError('not_found')
        return consentView(request, request.scopes.some(isCoworkOAuthScope) ? await coworkOf(signedIn(ctx)) : [])
      },
    },
    'oauth.requests.decide': {
      authz: async (ctx) => (ctx.principal.kind === 'user' ? 'allow' : 'deny'),
      rateLimit: { key: 'user', limit: 30, windowSeconds: 60 },
      audit: { none: 'oauth.grant_created, oauth.grant_extended and oauth.consent_denied are written in the transaction of the decision' },
      async handle(ctx, { params, body }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const now = new Date(deps.now())
        const result = await decideRequest(deps.db, deps.auditSink, signedIn(ctx), params.requestId, {
          allow: body.allow,
          scopes: body.scopes,
          hasCowork: coworkOpen() && (await coworkOf(signedIn(ctx))).length > 0,
          issuer: issuerOf(config.publicUrl),
          sessionId: sessionOf(ctx).sessionId,
          now,
          ip: ctx.clientIp,
          userAgent: ctx.headers.get('user-agent'),
          requestId: ctx.requestId,
        })
        if (result.kind === 'not_found') throw new ApiError('not_found')
        if (result.kind === 'scope_not_requested') throw new ApiError('scope_not_requested')
        ctx.log.info('OAuth consent decided', { event: 'oauth_consent', client_id: result.clientId, decision: body.allow ? 'allow' : 'deny', grant_id: result.grantId })
        await touchClient(deps.db, result.clientId, now).catch((err) => ctx.log.warn('OAuth client last-use update failed', { event: 'oauth_client_touch_failed', client_id: result.clientId, err }))
        return { redirectTo: result.redirectTo }
      },
    },
    'me.oauthGrants.list': {
      authz: async (ctx) => (ctx.principal.kind === 'user' ? 'allow' : 'deny'),
      rateLimit: { key: 'user', limit: 60, windowSeconds: 60 },
      audit: null,
      async handle(ctx) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return listGrants(deps.db, signedIn(ctx), new Date(deps.now()))
      },
    },
    'me.oauthGrants.revoke': {
      authz: async (ctx) => (ctx.principal.kind === 'user' ? 'allow' : 'deny'),
      rateLimit: { key: 'user', limit: 30, windowSeconds: 60 },
      audit: { none: 'oauth.grant_revoked is written in the transaction that revokes the grant' },
      async handle(ctx, { params }) {
        const userId = signedIn(ctx)
        const meta = { ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent'), requestId: ctx.requestId }
        const revoked = await revokeOwnGrant(deps.db, deps.auditSink, userId, params.grantId, new Date(deps.now()), meta)
        if (!revoked) throw new ApiError('not_found')
        ctx.log.info('OAuth grant revoked on Connected apps', { event: 'oauth_grant_revoked', grant_id: params.grantId, reason: 'person' })
        return undefined
      },
    },
  }
}
