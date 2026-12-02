/**
 * The OAuth routes of M1 (HND-06 steps 3 and 5): the three discovery documents and dynamic client registration. All
 * are public, read no cookie and answer every origin (`cors: 'any'` in packages/platform-client).
 *
 * Registration (`POST /api/v1/oauth/register`, RFC 7591): 10 per hour from one address (the route's rule) and 1,000 per
 * day from everyone together (counted here, logged `oauth_registration_flood` and alerted by OPS-04 when reached). A
 * refusal is an OAuth error body with 400; a client is answered 201 without a secret, with `/mcp` as its only
 * resource. `oauth.client_registered` is written in the transaction that stores the client.
 */
import { OAUTH_SCOPES, type Routes } from '@nexgile/platform-client'
import { WithStatus, type HandlerDef } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { registerClient } from './clients.ts'
import { authorizationServerMetadata, METADATA_CACHE_CONTROL, protectedResourceMetadata } from './metadata.ts'
import { checkRegistration } from './register.ts'
import { scopeString } from './resources.ts'

/** Registrations from one address per hour (the route's rule). */
export const REGISTRATIONS_PER_IP_HOUR = 10
/** Registrations from everyone together per day (counted by the handler). */
export const REGISTRATIONS_PER_DAY = 1000

const DOCUMENT_LIMIT = { key: 'ip', limit: 60, windowSeconds: 60 } as const
const PUBLIC_DOCUMENT = 'an OAuth discovery document (RFC 8414, RFC 9728): clients read it before anyone signs in'

type OAuthHandlers = {
  'oauth.serverMetadata': HandlerDef<Routes['oauth.serverMetadata']>
  'oauth.resourceMetadataMcp': HandlerDef<Routes['oauth.resourceMetadataMcp']>
  'oauth.resourceMetadataApi': HandlerDef<Routes['oauth.resourceMetadataApi']>
  'oauth.register': HandlerDef<Routes['oauth.register']>
}

const oauthError = (status: number, error: string, description: string) => new WithStatus(status, { error, error_description: description })

export function oauthHandlers(deps: AppDeps): OAuthHandlers {
  const { config } = deps
  const metrics = deps.oauth.metrics
  return {
    'oauth.serverMetadata': {
      authz: { public: PUBLIC_DOCUMENT },
      rateLimit: DOCUMENT_LIMIT,
      audit: null,
      async handle(ctx) {
        ctx.responseHeaders.set('Cache-Control', METADATA_CACHE_CONTROL)
        return authorizationServerMetadata(config.publicUrl)
      },
    },
    'oauth.resourceMetadataMcp': {
      authz: { public: PUBLIC_DOCUMENT },
      rateLimit: DOCUMENT_LIMIT,
      audit: null,
      async handle(ctx) {
        ctx.responseHeaders.set('Cache-Control', METADATA_CACHE_CONTROL)
        return protectedResourceMetadata(config.publicUrl, '/mcp')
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
    'oauth.register': {
      authz: { public: 'dynamic client registration (RFC 7591): an MCP client registers itself before anyone signs in' },
      rateLimit: { key: 'ip', limit: REGISTRATIONS_PER_IP_HOUR, windowSeconds: 3600 },
      audit: { none: 'oauth.client_registered is written in the transaction that stores the client, only when one is made' },
      async handle(ctx, { bodyStream }) {
        ctx.responseHeaders.set('Cache-Control', 'no-store')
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
          scope: scopeString(OAUTH_SCOPES),
          ...(client.clientUri ? { client_uri: client.clientUri } : {}),
          ...(client.softwareId ? { software_id: client.softwareId } : {}),
          ...(client.softwareVersion ? { software_version: client.softwareVersion } : {}),
        }
      },
    },
  }
}
