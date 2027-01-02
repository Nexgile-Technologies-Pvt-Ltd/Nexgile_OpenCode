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
 * anybody, on the consent page and in a grant for a person with an organisation that has it. USE-8: `company_map:read`, `company_map:write` and `data:read`
 * in the same way while `cloud.company_map` is on (and for `data:read` `cloud.data_agent`) and the organisation lets other AI tools in.
 *
 * CLI-1: signing in with a code (RFC 8628) is device.ts, behind `cloud.terminal_program`.
 *
 * Connected apps (`/api/v1/me/oauth-grants`, grants.ts) lists the signed-in person's grants and revokes one.
 */
import { COWORK_OAUTH_SCOPES, deviceUserCode, isCoworkOAuthScope, isMapOAuthScope, MAP_OAUTH_SCOPES, type OAuthClientKind, TERMINAL_PROGRAM_FLAG, type Routes } from '@nexgile/platform-client'
import { WithStatus, type HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { START_OUTSIDE_FLAG } from '../../cowork/threads/service.ts'
import { organisationsWithMap } from '../../mcp/company-map/access.ts'
import { mapScopesOf, mapScopesOpen } from '../../mcp/company-map/scopes.ts'
import { organisationsWithThreads } from '../../mcp/cowork/access.ts'
import { dbMcpStore } from '../../mcp/store.ts'
import { trustedAddress, whereFrom } from '../address-lists/came-from.ts'
import { authorizeRequest } from './authorize.ts'
import { registerClient } from './clients.ts'
import { consentView, type ToolPlaces } from './consent.ts'
import { beginDevice, DEVICE_CODES_PER_IP, DEVICE_CODES_TYPED, deviceOf, isDeviceRequest, maySignInWithACode, requestOfUserCode } from './device.ts'
import { authorizationServerMetadata, issuerOf, METADATA_CACHE_CONTROL, protectedResourceMetadata, scopesOf } from './metadata.ts'
import { checkRegistration } from './register.ts'
import { scopeString } from './resources.ts'
import { listGrants, revokeOwnGrant } from './grants.ts'
import { decideRequest, deviceDecision, devicePageAfter, openRequest, touchClient } from './store.ts'
import { readForm, revokeRequest, TOKEN_REQUESTS_PER_CLIENT_MINUTE, tokenError, tokenRequest } from './token.ts'
import { networkOf } from '../../http/middleware/client-ip.ts'
import { ownRoom } from '../../http/middleware/rate-limit.ts'

/** Registrations from one address per hour (the route's rule): each coding agent on each computer of an office registers itself once. */
export const REGISTRATIONS_PER_IP_HOUR = 200
/** Registrations from everyone together per day (counted by the handler). */
export const REGISTRATIONS_PER_DAY = 5_000
/** So many of them a day each address has for itself: whoever registers thousands does not keep the apps of everybody else out. */
export const REGISTRATIONS_OF_EACH_ADDRESS = 20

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
  'oauth.deviceAuthorization': HandlerDef<Routes['oauth.deviceAuthorization']>
  'oauth.device.open': HandlerDef<Routes['oauth.device.open']>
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
  /** USE-8: the same for those of the company map. */
  const mapOpen = () => mapScopesOpen(deps.flags)
  /** The names of the person's organisations in which the scopes of `asked` count. */
  const placesOf = async (userId: string, asked: readonly string[], kind: OAuthClientKind): Promise<ToolPlaces> => {
    const threads = asked.some(isCoworkOAuthScope) ? (await organisationsWithThreads(deps, mcpStore, userId)).organisations : []
    const maps = asked.some(isMapOAuthScope) ? (await organisationsWithMap(deps, mcpStore, { userId, isOurs: kind === 'first_party' })).organisations : []
    return { cowork: threads.map(({ name }) => name), map: maps.map(({ name }) => name), mapScopes: mapScopesOf(maps) }
  }
  /** CLI-1: nobody is told of signing in with a code while no organisation has the terminal program. */
  const deviceOpen = () => deps.flags.isOpenForAnybody(TERMINAL_PROGRAM_FLAG)
  return {
    'oauth.serverMetadata': {
      authz: { public: PUBLIC_DOCUMENT },
      rateLimit: DOCUMENT_LIMIT,
      audit: null,
      async handle(ctx) {
        ctx.responseHeaders.set('Cache-Control', METADATA_CACHE_CONTROL)
        return authorizationServerMetadata(config.publicUrl, coworkOpen(), deviceOpen(), mapOpen())
      },
    },
    'oauth.resourceMetadataMcp': {
      authz: { public: PUBLIC_DOCUMENT },
      rateLimit: DOCUMENT_LIMIT,
      audit: null,
      async handle(ctx) {
        ctx.responseHeaders.set('Cache-Control', METADATA_CACHE_CONTROL)
        return protectedResourceMetadata(config.publicUrl, '/mcp', coworkOpen(), false, mapOpen())
      },
    },
    'oauth.resourceMetadataApi': {
      authz: { public: PUBLIC_DOCUMENT },
      rateLimit: DOCUMENT_LIMIT,
      audit: null,
      async handle(ctx) {
        ctx.responseHeaders.set('Cache-Control', METADATA_CACHE_CONTROL)
        return protectedResourceMetadata(config.publicUrl, '/api', coworkOpen(), deviceOpen(), mapOpen())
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
        const ofAll = { limit: REGISTRATIONS_PER_DAY, windowSeconds: 86_400, eachAddress: REGISTRATIONS_OF_EACH_ADDRESS }
        const overall = (await ownRoom(deps.rateLimitStore, 'oauth.register', ofAll, ctx.clientIp)) ?? (await deps.rateLimitStore.hit('oauth.register|global', ofAll.limit, ofAll.windowSeconds))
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
          scope: scopeString(scopesOf(coworkOpen(), mapOpen())),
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
          { db: deps.db, publicUrl: config.publicUrl, extraSchemes: config.oauth.extraRedirectSchemes, registrationOpen: registrationOpen(), turnedOn: { cowork: coworkOpen(), map: mapOpen() }, metrics, log: ctx.log, now: new Date(deps.now()) },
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
          const own = await deps.rateLimitStore.hit(`oauth.token|client:${clientId.slice(0, 200)}|ip:${networkOf(ctx.clientIp)}`, TOKEN_REQUESTS_PER_CLIENT_MINUTE, 60)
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
            deviceOpen: deviceOpen(),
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
    'oauth.deviceAuthorization': {
      authz: { public: 'the first step of signing in with a code (RFC 8628 §3.1): a program without a browser asks for its codes before anyone signs in' },
      rateLimit: { key: 'ip', limit: DEVICE_CODES_PER_IP, windowSeconds: 600 },
      audit: { none: 'nobody is signed in yet and nothing changes for anybody; the decision of the person is written down (oauth.requests.decide)' },
      async handle(ctx, { bodyStream }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const form = readForm(await new Response(bodyStream ?? null).text(), ['resource'])
        if (!form.ok) return tokenError(400, 'invalid_request', form.description)
        const answer = await beginDevice(
          {
            db: deps.db,
            publicUrl: config.publicUrl,
            isOpen: deviceOpen(),
            turnedOn: { cowork: coworkOpen(), map: mapOpen() },
            log: ctx.log,
            now: new Date(deps.now()),
            askedFrom: trustedAddress(ctx.clientIp, ctx.headers.get('x-forwarded-for'), config.trustProxyHops),
            userAgent: ctx.headers.get('user-agent'),
          },
          form,
        )
        return answer.ok ? answer.body : tokenError(400, answer.error, answer.description)
      },
    },
    'oauth.device.open': {
      authz: async (ctx) => (ctx.principal.kind === 'user' ? 'allow' : 'deny'),
      rateLimit: { key: 'user', limit: DEVICE_CODES_TYPED, windowSeconds: 600 },
      audit: { none: 'typing a code only shows what a program asks for; the decision writes the audit log (oauth.requests.decide)' },
      async handle(ctx, { body }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const userId = signedIn(ctx)
        if (!(await maySignInWithACode(deps, mcpStore, userId))) throw new ApiError('feature_disabled', undefined, { details: { flag: TERMINAL_PROGRAM_FLAG } })
        const now = new Date(deps.now())
        const userCode = deviceUserCode(body.userCode)
        const requestId = userCode && (await requestOfUserCode(deps.db, userCode, now))
        // opening it makes it theirs: nobody else can answer it now
        if (!requestId || !(await openRequest(deps.db, userId, requestId, now))) throw new ApiError('not_found')
        return { requestId }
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
        const device = isDeviceRequest(request) ? await deviceOf(deps.db, request.id, whereFrom(ctx.principal)?.address ?? null) : null
        return consentView(request, await placesOf(signedIn(ctx), request.scopes, request.clientKind), device)
      },
    },
    'oauth.requests.decide': {
      authz: async (ctx) => (ctx.principal.kind === 'user' ? 'allow' : 'deny'),
      rateLimit: { key: 'user', limit: 30, windowSeconds: 60 },
      audit: { none: 'oauth.grant_created, oauth.grant_extended and oauth.consent_denied are written in the transaction of the decision' },
      async handle(ctx, { params, body }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const now = new Date(deps.now())
        const request = await openRequest(deps.db, signedIn(ctx), params.requestId, now)
        if (!request) {
          const decision = body.allow ? 'allow' : 'deny'
          if ((await deviceDecision(deps.db, signedIn(ctx), params.requestId, now)) === decision) return { redirectTo: devicePageAfter(decision) }
          throw new ApiError('not_found')
        }
        const places = await placesOf(signedIn(ctx), [...COWORK_OAUTH_SCOPES, ...MAP_OAUTH_SCOPES], request.clientKind)
        const result = await decideRequest(deps.db, deps.auditSink, signedIn(ctx), params.requestId, {
          allow: body.allow,
          scopes: body.scopes,
          turnedOn: { cowork: places.cowork.length > 0, map: places.mapScopes },
          hasDevice: await maySignInWithACode(deps, mcpStore, signedIn(ctx)),
          issuer: issuerOf(config.publicUrl),
          sessionId: sessionOf(ctx).sessionId,
          now,
          ip: ctx.clientIp,
          userAgent: ctx.headers.get('user-agent'),
          requestId: ctx.requestId,
        })
        if (result.kind === 'not_found') throw new ApiError('not_found')
        if (result.kind === 'device_off') throw new ApiError('feature_disabled', undefined, { details: { flag: TERMINAL_PROGRAM_FLAG } })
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
