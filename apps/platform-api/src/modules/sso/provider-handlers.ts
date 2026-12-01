/**
 * The identity provider routes of single sign-on (PLT-18 step 8; schemas in `@nexgile/platform-client`'s `sso.ts`),
 * for owners (`org.sso.manage`), session only:
 *
 * GET    /api/v1/orgs/:orgId/sso/providers                         sso.providers.list
 * POST   /api/v1/orgs/:orgId/sso/providers                         sso.providers.create     a `draft` (OIDC in M2)
 * GET    /api/v1/orgs/:orgId/sso/providers/:providerId             sso.providers.get
 * PATCH  /api/v1/orgs/:orgId/sso/providers/:providerId             sso.providers.update
 * DELETE /api/v1/orgs/:orgId/sso/providers/:providerId             sso.providers.delete     revokes its sessions
 * POST   /api/v1/orgs/:orgId/sso/providers/:providerId/test        sso.providers.test       { url } for this browser
 * POST   /api/v1/orgs/:orgId/sso/providers/:providerId/activate    sso.providers.activate   only from `tested`
 * POST   /api/v1/orgs/:orgId/sso/providers/:providerId/disable     sso.providers.disable    revokes its sessions
 *
 * The checks are those of the domain routes (handlers.ts): the provider of the path (404), the plan's `features.sso`
 * (402), a sign-in within 5 minutes for writes (401), then the organisation's single sign-on writes (30 an hour, shared
 * with the domains). The client secret is stored only encrypted and never answered (`hasClientSecret`). A new issuer,
 * client id or secret makes a tested provider a draft again; for the active provider it is refused (409
 * `provider_active`: disable it first). Of two activations at once the partial unique index lets one through (409
 * `active_provider_exists`). Test reads the issuer's discovery document and checks the endpoints the server will call
 * (400 `validation_failed` naming `oidcIssuer` when one is refused or unreachable), then answers the provider's page
 * for the owner's browser; the callback marks the provider tested and keeps what it sent for 10 minutes.
 */
import { SSO_PROVIDERS_MAX, type ROUTES, type SsoProvider } from '@nexgile/platform-client'
import { normalizeIssuer } from '@nexgile/server-core/account/oidc'
import { sqlState, type OrgTx } from '@nexgile/db'
import { auditActor } from '../../audit/route-hook.ts'
import type { AuditAction } from '../../audit.ts'
import { orgScope } from '../../authz/authorize.ts'
import { betaSignupGate } from '../../beta/allowlist.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { ProviderUnavailableError } from '../identity/provider.ts'
import { requireRecentAuth } from '../identity/recent-auth.ts'
import { IdentityStore } from '../identity/store.ts'
import { READS, SSO_RECENT_AUTH_SECONDS, ssoCounters, userIdOf, WRITES } from './handlers.ts'
import { localProvidersAllowed } from './outbound.ts'
import { providerFailure } from './oidc-provider.ts'
import {
  deleteProvider,
  getProvider,
  insertProvider,
  listProviders,
  lockOrgProviders,
  setState,
  updateProvider,
  type ProviderChanges,
  type ProviderRow,
} from './providers-store.ts'
import { decryptClientSecret, encryptClientSecret, oidcClientFor, requireSsoFeature } from './service.ts'
import { ssoCallbackUrl, startOrgSignIn } from './sign-in.ts'

type Routes = typeof ROUTES
type ProviderAudit = Extract<AuditAction, `sso.provider.${string}`>

const OWN_AUDIT = 'the sso module writes its own audit rows (sso.provider.*) in the transaction of each change'
const conflict = (reason: 'provider_active' | 'not_tested' | 'active_provider_exists', message: string) => new ApiError('conflict', message, { details: { reason } })
const notFound = () => new ApiError('not_found', 'There is no such identity provider.')

/** A provider as the routes answer it; test attributes only within their 10 minutes. */
export function providerJson(row: ProviderRow, publicUrl: string, nowMs: number): SsoProvider {
  const lastTest = row.lastTest && row.lastTestExpiresAt && row.lastTestExpiresAt.getTime() > nowMs ? row.lastTest : null
  return {
    id: row.id,
    kind: row.kind,
    displayName: row.displayName,
    state: row.state,
    oidc:
      row.kind === 'oidc'
        ? { issuer: row.oidcIssuer ?? '', clientId: row.oidcClientId ?? '', hasClientSecret: row.oidcClientSecretEnc !== null, redirectUri: ssoCallbackUrl(publicUrl) }
        : null,
    attributeMap: row.attributeMap,
    jitEnabled: row.jitEnabled,
    defaultRole: row.defaultRole,
    enforced: row.enforced,
    sessionMaxHours: row.sessionMaxHours,
    testedAt: row.testedAt ? row.testedAt.toISOString() : null,
    lastTest,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null,
  }
}

/** The issuer as stored: no trailing slash; `https:` outside development and test, no user name or query. */
function issuerOf(value: string, env: AppDeps['config']['env']): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw invalidIssuer('is not a URL')
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && localProvidersAllowed(env))) throw invalidIssuer('must use https:')
  if (url.username || url.password || url.search || url.hash) throw invalidIssuer('must have no user name, query or fragment')
  return normalizeIssuer(url.toString())
}

function invalidIssuer(message: string): ApiError {
  return new ApiError('validation_failed', undefined, { details: [{ path: 'body.oidcIssuer', message }] })
}

export function ssoProviderHandlers(deps: AppDeps): {
  'sso.providers.list': HandlerDef<Routes['sso.providers.list']>
  'sso.providers.create': HandlerDef<Routes['sso.providers.create']>
  'sso.providers.get': HandlerDef<Routes['sso.providers.get']>
  'sso.providers.update': HandlerDef<Routes['sso.providers.update']>
  'sso.providers.delete': HandlerDef<Routes['sso.providers.delete']>
  'sso.providers.test': HandlerDef<Routes['sso.providers.test']>
  'sso.providers.activate': HandlerDef<Routes['sso.providers.activate']>
  'sso.providers.disable': HandlerDef<Routes['sso.providers.disable']>
} {
  const { orgWrite } = ssoCounters(deps)
  const { config } = deps
  const store = new IdentityStore(deps.db, config.identity, deps.now, deps.logger, deps.auditSink, betaSignupGate(deps.flags))
  const json = (row: ProviderRow) => providerJson(row, config.publicUrl, deps.now())

  const audit = <A extends ProviderAudit>(ctx: RequestContext, tx: OrgTx, action: A, id: string, details: Record<string, unknown>, outcome: 'success' | 'failure' = 'success') => {
    const a = auditActor(ctx.principal)
    return deps.auditSink.record(
      {
        action,
        orgId: tx.orgId,
        actor: { type: a.actorType, id: a.actorId },
        target: { type: 'org_identity_provider', id },
        outcome,
        details: details as never,
        requestId: ctx.requestId,
        ip: ctx.clientIp,
        userAgent: ctx.headers.get('user-agent'),
      },
      tx,
    )
  }

  /** The provider of the path, after the plan check; and for writes the recent sign-in and the write count. */
  const found = async (ctx: RequestContext, tx: OrgTx, providerId: string, write: boolean, lock = false): Promise<ProviderRow> => {
    const row = await getProvider(tx, providerId, { lock })
    if (!row) throw notFound()
    await requireSsoFeature(deps.usage.quotas, tx)
    if (write) {
      requireRecentAuth(ctx, SSO_RECENT_AUTH_SECONDS)
      await orgWrite(tx.orgId)
    }
    return row
  }

  /** Revokes the sessions a provider made (after its change committed), logging how many. */
  const revokeSessions = async (ctx: RequestContext, providerId: string) => {
    const n = await store.revokeProviderSessions(providerId, 'sso_provider_disabled', {
      userId: userIdOf(ctx),
      ip: ctx.clientIp,
      userAgent: ctx.headers.get('user-agent'),
      requestId: ctx.requestId,
    })
    ctx.log.info('Sessions of an identity provider revoked', { event: 'sso_provider_sessions_revoked', provider_id: providerId, revoked: n })
  }

  return {
    'sso.providers.list': {
      authz: { action: 'org.sso.manage', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        const { tx } = orgScope(ctx)
        await requireSsoFeature(deps.usage.quotas, tx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return { items: (await listProviders(tx)).map(json) }
      },
    },

    'sso.providers.create': {
      authz: { action: 'org.sso.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await requireSsoFeature(deps.usage.quotas, tx)
        requireRecentAuth(ctx, SSO_RECENT_AUTH_SECONDS)
        const userId = userIdOf(ctx)
        await orgWrite(params.orgId)
        const issuer = issuerOf(body.oidcIssuer, config.env)
        if ((await lockOrgProviders(tx)) >= SSO_PROVIDERS_MAX) {
          throw new ApiError('conflict', `An organisation has at most ${SSO_PROVIDERS_MAX} identity providers.`, { details: { reason: 'provider_limit', limit: SSO_PROVIDERS_MAX } })
        }
        const id = Bun.randomUUIDv7()
        const row = await insertProvider(tx, {
          id,
          displayName: body.displayName,
          oidcIssuer: issuer,
          oidcClientId: body.oidcClientId,
          oidcClientSecretEnc: await encryptClientSecret(deps.keys, tx, id, body.oidcClientSecret),
          attributeMap: body.attributeMap ?? {},
          jitEnabled: body.jitEnabled ?? false,
          defaultRole: body.defaultRole ?? 'viewer',
          sessionMaxHours: body.sessionMaxHours ?? 24,
          createdBy: userId,
          createdAt: new Date(deps.now()),
        })
        await audit(ctx, tx, 'sso.provider.created', id, { kind: 'oidc', host: new URL(issuer).hostname })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return json(row)
      },
    },

    'sso.providers.get': {
      authz: { action: 'org.sso.manage', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const row = await found(ctx, tx, params.providerId, false)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return json(row)
      },
    },

    'sso.providers.update': {
      authz: { action: 'org.sso.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const row = await found(ctx, tx, params.providerId, true, true)
        const changes: ProviderChanges = {}
        const fields: string[] = []
        if (body.displayName !== undefined) (changes.displayName = body.displayName), fields.push('display_name')
        if (body.oidcIssuer !== undefined) (changes.oidcIssuer = issuerOf(body.oidcIssuer, config.env)), fields.push('oidc_issuer')
        if (body.oidcClientId !== undefined) (changes.oidcClientId = body.oidcClientId), fields.push('oidc_client_id')
        if (body.oidcClientSecret !== undefined) (changes.oidcClientSecretEnc = await encryptClientSecret(deps.keys, tx, row.id, body.oidcClientSecret)), fields.push('oidc_client_secret')
        if (body.attributeMap !== undefined) (changes.attributeMap = body.attributeMap), fields.push('attribute_map')
        if (body.jitEnabled !== undefined) (changes.jitEnabled = body.jitEnabled), fields.push('jit_enabled')
        if (body.defaultRole !== undefined) (changes.defaultRole = body.defaultRole), fields.push('default_role')
        if (body.sessionMaxHours !== undefined) (changes.sessionMaxHours = body.sessionMaxHours), fields.push('session_max_hours')
        const connection =
          (changes.oidcIssuer !== undefined && changes.oidcIssuer !== row.oidcIssuer) ||
          (changes.oidcClientId !== undefined && changes.oidcClientId !== row.oidcClientId) ||
          changes.oidcClientSecretEnc !== undefined
        if (connection && row.state === 'active') throw conflict('provider_active', 'The active provider’s issuer, client id and secret cannot change; disable it first.')
        const updated = await updateProvider(tx, row.id, changes, connection, new Date(deps.now()))
        await audit(ctx, tx, 'sso.provider.updated', row.id, { fields, reset: connection && row.state === 'tested' })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return json(updated)
      },
    },

    'sso.providers.delete': {
      authz: { action: 'org.sso.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const row = await found(ctx, tx, params.providerId, true, true)
            await deleteProvider(tx, row.id)
            await audit(ctx, tx, 'sso.provider.removed', row.id, { kind: row.kind, state: row.state, reason: 'removed' })
          },
          { userId: userIdOf(ctx), name: 'sso.providers.delete' },
        )
        await revokeSessions(ctx, params.providerId)
        return undefined
      },
    },

    'sso.providers.test': {
      authz: { action: 'org.sso.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: 'a test changes nothing until its callback, which writes sso.provider.tested' },
      async handle(ctx, { params }) {
        const userId = userIdOf(ctx)
        const loaded = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const row = await found(ctx, tx, params.providerId, true)
            const [org] = await tx.named('sso.test_org')<{ slug: string }>`select slug from organizations where id = ${tx.orgId}`
            const [me] = await tx.named('sso.test_me')<{ email: string | null }>`select primary_email::text as email from users where id = ${userId}`
            return { row, slug: org?.slug ?? '', email: me?.email ?? null, secret: await decryptClientSecret(deps.keys, tx, row) }
          },
          { userId, name: 'sso.providers.test_read' },
        )
        if (loaded.row.state === 'disabled') throw new ApiError('conflict', 'A disabled provider cannot be tested; add it again.', { details: { reason: 'provider_disabled' } })
        const client = oidcClientFor(deps.sso, config.env, loaded.row, loaded.secret, deps.now)
        try {
          await client.checkEndpoints()
          return await startOrgSignIn(deps, store, ctx, {
            orgId: params.orgId,
            row: loaded.row,
            client,
            returnTo: `/o/${loaded.slug}/settings/sso`,
            ...(loaded.email ? { loginHint: loaded.email } : {}),
            test: { userId },
          }).then((started) => ({ url: started.location }))
        } catch (err) {
          if (!(err instanceof ProviderUnavailableError)) throw err
          ctx.log.warn('An identity provider could not be tested', { event: 'sso_provider_test_refused', provider_id: loaded.row.id, reason: providerFailure(err) })
          throw new ApiError('validation_failed', undefined, {
            details: [{ path: 'oidcIssuer', message: `The issuer ${loaded.row.oidcIssuer ?? ''} could not be used: ${providerFailure(err)}` }],
          })
        }
      },
    },

    'sso.providers.activate': {
      authz: { action: 'org.sso.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        try {
          const row = await deps.db.withOrg(
            params.orgId,
            async (tx) => {
              const current = await found(ctx, tx, params.providerId, true, true)
              if (current.state !== 'tested') throw conflict('not_tested', 'Only a tested provider can be activated: test it first.')
              const updated = await setState(tx, current.id, 'active', new Date(deps.now()))
              await audit(ctx, tx, 'sso.provider.activated', current.id, {})
              return updated
            },
            { userId: userIdOf(ctx), name: 'sso.providers.activate' },
          )
          ctx.responseHeaders.set('Cache-Control', 'no-store')
          return json(row)
        } catch (err) {
          if (sqlState(err) === '23505') throw conflict('active_provider_exists', 'The organisation already has an active identity provider; disable it first.')
          throw err
        }
      },
    },

    'sso.providers.disable': {
      authz: { action: 'org.sso.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const row = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const current = await found(ctx, tx, params.providerId, true, true)
            if (current.state === 'disabled') return current
            const updated = await setState(tx, current.id, 'disabled', new Date(deps.now()))
            await audit(ctx, tx, 'sso.provider.disabled', current.id, { previous_state: current.state })
            return updated
          },
          { userId: userIdOf(ctx), name: 'sso.providers.disable' },
        )
        await revokeSessions(ctx, row.id)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return json(row)
      },
    },
  }
}

