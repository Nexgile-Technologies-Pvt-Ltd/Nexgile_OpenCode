/**
 * The identity provider routes of single sign-on (PLT-18 step 8; schemas in `@nexgile/platform-client`'s `sso.ts`),
 * for owners (`org.sso.manage`), session only:
 *
 * GET    /api/v1/orgs/:orgId/sso/providers                         sso.providers.list
 * POST   /api/v1/orgs/:orgId/sso/providers                         sso.providers.create     a `draft` (OIDC or SAML)
 * GET    /api/v1/orgs/:orgId/sso/providers/:providerId             sso.providers.get
 * PATCH  /api/v1/orgs/:orgId/sso/providers/:providerId             sso.providers.update
 * DELETE /api/v1/orgs/:orgId/sso/providers/:providerId             sso.providers.delete     revokes its sessions
 * POST   /api/v1/orgs/:orgId/sso/providers/:providerId/test        sso.providers.test       { url } for this browser
 * POST   /api/v1/orgs/:orgId/sso/providers/:providerId/activate    sso.providers.activate   only from `tested`
 * POST   /api/v1/orgs/:orgId/sso/providers/:providerId/disable     sso.providers.disable    revokes its sessions
 * PATCH  /api/v1/orgs/:orgId/sso/settings                           sso.settings.update      the active provider's (M4)
 *
 * The checks are those of the domain routes (handlers.ts): the provider of the path (404), the plan's `features.sso`
 * (402), a sign-in within 5 minutes for writes (401), then the organisation's single sign-on writes (30 an hour, shared
 * with the domains). The client secret is stored only encrypted and never answered (`hasClientSecret`). A new issuer,
 * client id or secret (OIDC), or a new entity id, SSO URL or certificate list (SAML), makes a tested provider a draft
 * again; for the active provider it is refused (409 `provider_active`: disable it first), except a certificate list
 * that keeps one of the current certificates (a rotation). Metadata of the same entity id and SSO URL that names only
 * new certificates adds them to those the active provider has: most identity providers name one certificate at a time,
 * and with both nobody is locked out while it changes over. Of two activations at once the partial unique index lets
 * one through (409 `active_provider_exists`); a SAML provider whose last certificate expires within 7 days is not
 * activated (409 `certificate_expiring`). A SAML provider comes from the identity provider's metadata XML or from its
 * entity id, SSO URL and certificates (saml.ts: no `DOCTYPE`, `https:` outside development and test, certificates
 * valid PEM and not expired, else 400 `validation_failed`). Test reads an OIDC issuer's discovery document and checks
 * the endpoints the server will call (400 `validation_failed` naming `oidcIssuer` when one is refused or
 * unreachable), then answers the provider's page for the owner's browser (for SAML, the SSO URL with the
 * AuthnRequest); the callback or the ACS marks the provider tested and keeps what it sent for 10 minutes.
 *
 * The settings route changes the active provider's enforcement, just-in-time membership and session lifetime under a
 * lock of its row (409 `no_active_provider` without one); `enforced: true` needs a verified domain (409
 * `no_verified_domain`). Disabling or removing the provider turns enforcement off with it (`setState`, the row's
 * deletion), so activating a provider again never enforces it by itself.
 */
import { isViewOnly, type ROUTES, SSO_PROVIDERS_MAX, SSO_SAML_CERTIFICATE_MIN_DAYS, SSO_SAML_CERTIFICATES_MAX, type SsoGroupRole, type SsoProvider, type SsoSettings } from '@nexgile/platform-client'
import { normalizeIssuer } from '@nexgile/server-core/account/oidc'
import { sqlState, type OrgTx } from '@nexgile/db'
import { auditActor } from '../../audit/route-hook.ts'
import type { AuditAction } from '../../audit.ts'
import { AuthzRefusal, orgScope } from '../../authz/authorize.ts'
import { betaSignupGate } from '../../beta/allowlist.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { requireUnchanged } from '../../http/unchanged.ts'
import { ProviderUnavailableError } from '../identity/provider.ts'
import { requireRecentAuth } from '../identity/recent-auth.ts'
import { IdentityStore } from '../identity/store.ts'
import { followDirectory } from '../directory/service.ts'
import { forgetGroups } from './group-roles.ts'
import { READS, SSO_RECENT_AUTH_SECONDS, ssoCounters, userIdOf, WRITES } from './handlers.ts'
import { localProvidersAllowed } from './outbound.ts'
import { providerFailure } from './oidc-provider.ts'
import {
  activeProvider,
  deleteProvider,
  getProvider,
  hasVerifiedDomain,
  insertProvider,
  putNextSecret,
  listProviders,
  lockOrgProviders,
  setState,
  tellPeopleOfTheDomains,
  updateProvider,
  updateSettings,
  type ProviderChanges,
  type ProviderRow,
  type SettingsChanges,
} from './providers-store.ts'
import { lastCertificate, readCertificates, readIdpMetadata, readMetadataCertificates, SamlConfigError, samlEndpoints, type StoredCertificate } from './saml.ts'
import { decryptClientSecrets, encryptClientSecret, oidcClientFor, requireSsoFeature, samlClientFor, type OrgProviderClient } from './service.ts'
import { ssoCallbackUrl, startOrgSignIn } from './sign-in.ts'

type Routes = typeof ROUTES
type ProviderAudit = Extract<AuditAction, `sso.provider.${string}` | 'sso.settings.changed'>

const OWN_AUDIT = 'the sso module writes its own audit rows (sso.provider.*) in the transaction of each change'
const conflict = (reason: 'provider_active' | 'not_tested' | 'active_provider_exists' | 'certificate_expiring', message: string) => new ApiError('conflict', message, { details: { reason } })
const DAY_MS = 86_400_000
const notFound = () => new ApiError('not_found', 'There is no such identity provider.')
const settingsConflict = (reason: 'no_active_provider' | 'no_verified_domain', message: string) => new ApiError('conflict', message, { details: { reason } })

const sameGroupRoles = (a: readonly SsoGroupRole[], b: readonly SsoGroupRole[]) => a.length === b.length && a.every((row, i) => row.group === b[i]!.group && row.role === b[i]!.role)

/** The active provider's settings as the settings route answers them. */
export function settingsJson(row: ProviderRow): SsoSettings {
  return { providerId: row.id, enforced: row.enforced, jitEnabled: row.jitEnabled, defaultRole: row.defaultRole, groupRoles: row.groupRoles, groupsAttribute: row.attributeMap.groups ?? null, sessionMaxHours: row.sessionMaxHours }
}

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
        ? { issuer: row.oidcIssuer ?? '', clientId: row.oidcClientId ?? '', hasClientSecret: row.oidcClientSecretEnc !== null, clientSecretEndsOn: row.oidcClientSecretEndsOn, nextClientSecret: row.nextClientSecret && { since: row.nextClientSecret.since.toISOString(), endsOn: row.nextClientSecret.endsOn, refusedAt: row.nextClientSecret.refusedAt?.toISOString() ?? null }, redirectUri: ssoCallbackUrl(publicUrl) }
        : null,
    saml:
      row.kind === 'saml'
        ? {
            idpEntityId: row.samlIdpEntityId ?? '',
            ssoUrl: row.samlSsoUrl ?? '',
            certificates: (row.samlCertificates ?? []).map((c) => ({ fingerprint: c.fingerprint, subject: c.subject, notAfter: c.notAfter })),
            ...samlEndpoints(publicUrl, row.id),
          }
        : null,
    attributeMap: row.attributeMap,
    jitEnabled: row.jitEnabled,
    defaultRole: row.defaultRole,
    groupRoles: row.groupRoles,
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
  return invalid('oidcIssuer', message)
}

function invalid(field: string, message: string): ApiError {
  return new ApiError('validation_failed', undefined, { details: [{ path: `body.${field}`, message }] })
}

/** A SAML SSO URL as stored: `https:` outside development and test, no user name or fragment. */
function ssoUrlOf(value: string, env: AppDeps['config']['env']): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw invalid('samlSsoUrl', 'is not a URL')
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && localProvidersAllowed(env))) throw invalid('samlSsoUrl', 'must use https:')
  if (url.username || url.password || url.hash) throw invalid('samlSsoUrl', 'must have no user name or fragment')
  return url.toString()
}

interface SamlInput {
  samlMetadataXml?: string | undefined
  samlIdpEntityId?: string | undefined
  samlSsoUrl?: string | undefined
  samlCertificates?: string[] | undefined
}

/**
 * The SAML connection fields a create or update gives, read from the metadata XML or taken as they are; certificates
 * parsed and refused when invalid or expired. Only the fields given are returned.
 */
async function samlConnectionOf(
  body: SamlInput,
  env: AppDeps['config']['env'],
  nowMs: number,
): Promise<{ samlIdpEntityId?: string; samlSsoUrl?: string; samlCertificates?: StoredCertificate[] }> {
  try {
    if (body.samlMetadataXml !== undefined) {
      if (body.samlIdpEntityId !== undefined || body.samlSsoUrl !== undefined || body.samlCertificates !== undefined) {
        throw invalid('samlMetadataXml', 'give the metadata, or the entity id, SSO URL and certificates, not both')
      }
      const meta = await readIdpMetadata(body.samlMetadataXml)
      return { samlIdpEntityId: meta.entityId, samlSsoUrl: ssoUrlOf(meta.ssoUrl, env), samlCertificates: readMetadataCertificates(meta.certificates, nowMs) }
    }
    return {
      ...(body.samlIdpEntityId !== undefined ? { samlIdpEntityId: body.samlIdpEntityId } : {}),
      ...(body.samlSsoUrl !== undefined ? { samlSsoUrl: ssoUrlOf(body.samlSsoUrl, env) } : {}),
      ...(body.samlCertificates !== undefined ? { samlCertificates: readCertificates(body.samlCertificates, nowMs) } : {}),
    }
  } catch (err) {
    if (err instanceof SamlConfigError) throw invalid(err.field, err.message)
    throw err
  }
}

const OIDC_FIELDS = ['oidcIssuer', 'oidcClientId', 'oidcClientSecret', 'oidcClientSecretEndsOn'] as const
const SAML_FIELDS = ['samlMetadataXml', 'samlIdpEntityId', 'samlSsoUrl', 'samlCertificates'] as const
const sameCertificates = (a: readonly StoredCertificate[] | null, b: readonly StoredCertificate[]) =>
  a !== null && a.length === b.length && a.every((c) => b.some((d) => d.fingerprint === c.fingerprint))

/**
 * New certificates beside the current ones, unless one of the current is among the new: then the new list is the whole
 * one. An expired one stays too (a sign-in is checked against the key, whatever its date), unless there are too many.
 */
function besideCurrent(current: readonly StoredCertificate[], next: StoredCertificate[]): StoredCertificate[] {
  if (next.some((c) => current.some((d) => d.fingerprint === c.fingerprint))) return next
  const newestFirst = [...current].sort((a, b) => Date.parse(b.notAfter) - Date.parse(a.notAfter))
  return [...newestFirst.slice(0, Math.max(1, SSO_SAML_CERTIFICATES_MAX - next.length)), ...next]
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
  'sso.settings.update': HandlerDef<Routes['sso.settings.update']>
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
        // whoever was handed the company sign-in connects it; who comes in through it, and as what, an owner decides
        if (orgScope(ctx).handover && (body.jitEnabled || !isViewOnly(body.defaultRole ?? 'viewer') || body.groupRoles?.length)) {
          throw new AuthzRefusal('org.sso.manage', 'handover', 'forbidden', { message: 'Who may join through the provider is for an owner to decide.', details: { reason: 'handover' } })
        }
        const userId = userIdOf(ctx)
        await orgWrite(params.orgId)
        const issuer = body.kind === 'oidc' ? issuerOf(body.oidcIssuer, config.env) : null
        const saml = body.kind === 'saml' ? await samlConnectionOf(body, config.env, deps.now()) : null
        if ((await lockOrgProviders(tx)) >= SSO_PROVIDERS_MAX) {
          throw new ApiError('conflict', `An organisation has at most ${SSO_PROVIDERS_MAX} identity providers.`, { details: { reason: 'provider_limit', limit: SSO_PROVIDERS_MAX } })
        }
        const id = Bun.randomUUIDv7()
        const settings = {
          id,
          displayName: body.displayName,
          attributeMap: body.attributeMap ?? {},
          jitEnabled: body.jitEnabled ?? false,
          defaultRole: body.defaultRole ?? 'viewer',
          groupRoles: body.groupRoles ?? [],
          sessionMaxHours: body.sessionMaxHours ?? 24,
          createdBy: userId,
          createdAt: new Date(deps.now()),
        }
        let row: ProviderRow
        let host: string
        if (body.kind === 'oidc' && issuer !== null) {
          if (body.oidcClientSecretEndsOn && body.oidcClientSecretEndsOn < new Date(deps.now()).toISOString().slice(0, 10)) throw invalid('oidcClientSecretEndsOn', 'is over')
          row = await insertProvider(tx, {
            ...settings,
            kind: 'oidc',
            oidcIssuer: issuer,
            oidcClientId: body.oidcClientId,
            oidcClientSecretEnc: await encryptClientSecret(deps.keys, tx, id, body.oidcClientSecret),
            oidcClientSecretEndsOn: body.oidcClientSecretEndsOn ?? null,
          })
          host = new URL(issuer).hostname
        } else {
          const { samlIdpEntityId, samlSsoUrl, samlCertificates } = saml ?? {}
          if (!samlIdpEntityId || !samlSsoUrl || !samlCertificates) throw invalid('samlMetadataXml', 'give the metadata, or the entity id, SSO URL and certificates')
          row = await insertProvider(tx, { ...settings, kind: 'saml', samlIdpEntityId, samlSsoUrl, samlCertificates })
          host = new URL(samlSsoUrl).hostname
        }
        await audit(ctx, tx, 'sso.provider.created', id, { kind: body.kind, host })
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
        const foreign = row.kind === 'oidc' ? SAML_FIELDS.find((f) => body[f] !== undefined) : OIDC_FIELDS.find((f) => body[f] !== undefined)
        if (foreign) throw invalid(foreign, `is not a field of ${row.kind === 'oidc' ? 'an OpenID Connect' : 'a SAML'} provider`)
        const changes: ProviderChanges = {}
        const fields: string[] = []
        if (body.displayName !== undefined) (changes.displayName = body.displayName), fields.push('display_name')
        if (body.oidcIssuer !== undefined) (changes.oidcIssuer = issuerOf(body.oidcIssuer, config.env)), fields.push('oidc_issuer')
        if (body.oidcClientId !== undefined) (changes.oidcClientId = body.oidcClientId), fields.push('oidc_client_id')
        if (body.oidcClientSecretEndsOn && body.oidcClientSecretEndsOn < new Date(deps.now()).toISOString().slice(0, 10)) throw invalid('oidcClientSecretEndsOn', 'is over')
        if (body.oidcClientSecret === null && row.nextClientSecret === null) throw invalid('oidcClientSecret', 'there is none that waits for its first use')
        if (body.oidcClientSecret) changes.oidcClientSecretEnc = await encryptClientSecret(deps.keys, tx, row.id, body.oidcClientSecret)
        if (body.oidcClientSecret !== undefined) fields.push('oidc_client_secret')
        if (body.oidcClientSecretEndsOn !== undefined) (changes.oidcClientSecretEndsOn = body.oidcClientSecretEndsOn), fields.push('oidc_client_secret_ends_on')
        const saml = row.kind === 'saml' ? await samlConnectionOf(body, config.env, deps.now()) : {}
        if (row.state === 'active' && body.samlMetadataXml !== undefined && saml.samlCertificates) saml.samlCertificates = besideCurrent(row.samlCertificates ?? [], saml.samlCertificates)
        if (saml.samlIdpEntityId !== undefined && saml.samlIdpEntityId !== row.samlIdpEntityId) (changes.samlIdpEntityId = saml.samlIdpEntityId), fields.push('saml_idp_entity_id')
        if (saml.samlSsoUrl !== undefined && saml.samlSsoUrl !== row.samlSsoUrl) (changes.samlSsoUrl = saml.samlSsoUrl), fields.push('saml_sso_url')
        if (saml.samlCertificates !== undefined && !sameCertificates(row.samlCertificates, saml.samlCertificates)) (changes.samlCertificates = saml.samlCertificates), fields.push('saml_certificates')
        if (body.attributeMap !== undefined) (changes.attributeMap = body.attributeMap), fields.push('attribute_map')
        if (body.jitEnabled !== undefined) (changes.jitEnabled = body.jitEnabled), fields.push('jit_enabled')
        if (body.defaultRole !== undefined) (changes.defaultRole = body.defaultRole), fields.push('default_role')
        if (body.groupRoles !== undefined) (changes.groupRoles = body.groupRoles), fields.push('group_roles')
        if (body.sessionMaxHours !== undefined) (changes.sessionMaxHours = body.sessionMaxHours), fields.push('session_max_hours')
        const isOtherClient = (changes.oidcIssuer !== undefined && changes.oidcIssuer !== row.oidcIssuer) || (changes.oidcClientId !== undefined && changes.oidcClientId !== row.oidcClientId)
        // the provider that is on gets its next secret beside the one before, so sign-in never stops (client-secret.ts)
        const next = row.state === 'active' && !isOtherClient ? changes.oidcClientSecretEnc : undefined
        if (next !== undefined || body.oidcClientSecret === null) {
          await putNextSecret(tx, row.id, next ? { enc: next, endsOn: changes.oidcClientSecretEndsOn ?? null } : null, new Date(deps.now()))
          delete changes.oidcClientSecretEnc
          delete changes.oidcClientSecretEndsOn
        }
        const connection =
          isOtherClient ||
          changes.oidcClientSecretEnc !== undefined ||
          changes.samlIdpEntityId !== undefined ||
          changes.samlSsoUrl !== undefined ||
          changes.samlCertificates !== undefined
        // a rotation of the active provider's certificates keeps one of the current ones, so sign-in never stops
        const rotation =
          changes.samlCertificates !== undefined &&
          changes.samlIdpEntityId === undefined &&
          changes.samlSsoUrl === undefined &&
          changes.samlCertificates.some((c) => (row.samlCertificates ?? []).some((d) => d.fingerprint === c.fingerprint))
        if (connection && row.state === 'active' && !rotation) {
          throw conflict(
            'provider_active',
            row.kind === 'oidc'
              ? 'The active provider’s issuer and client id cannot change; disable it first.'
              : 'The active provider’s entity id and SSO URL cannot change, nor all its certificates at once; disable it first.',
          )
        }
        const updated = await updateProvider(tx, row.id, changes, connection, new Date(deps.now()))
        if (row.state === 'active' && row.groupRoles.length > 0 && updated.groupRoles.length === 0) await forgetGroups(tx)
        else if (row.state === 'active' && changes.groupRoles) await followDirectory(deps, tx, null)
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
            if (row.state === 'active') await forgetGroups(tx)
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
            return { row, slug: org?.slug ?? '', email: me?.email ?? null, secrets: row.kind === 'oidc' ? await decryptClientSecrets(deps.keys, tx, row) : null }
          },
          { userId, name: 'sso.providers.test_read' },
        )
        if (loaded.row.state === 'disabled') throw new ApiError('conflict', 'A disabled provider cannot be tested; add it again.', { details: { reason: 'provider_disabled' } })
        const client: OrgProviderClient = loaded.secrets === null ? samlClientFor(deps.sso, config.publicUrl, loaded.row) : oidcClientFor(deps.sso, config.env, loaded.row, loaded.secrets, deps.now, true)
        try {
          if (client.kind === 'oidc') await client.checkEndpoints()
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
              // pressed again after an answer that got lost: it is on, and nobody has to test it first
              if (current.state === 'active') return current
              if (current.state !== 'tested') throw conflict('not_tested', 'Only a tested provider can be activated: test it first.')
              const soon = deps.now() + SSO_SAML_CERTIFICATE_MIN_DAYS * DAY_MS
              const last = lastCertificate(current.samlCertificates)
              if (last && Date.parse(last.notAfter) <= soon) {
                throw conflict('certificate_expiring', `The provider's certificate expires on ${last.notAfter}, within ${SSO_SAML_CERTIFICATE_MIN_DAYS} days: update the certificates first.`)
              }
              const updated = await setState(tx, current.id, 'active', new Date(deps.now()))
              await audit(ctx, tx, 'sso.provider.activated', current.id, {})
              await followDirectory(deps, tx, null)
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
            if (current.state === 'active') await forgetGroups(tx)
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

    'sso.settings.update': {
      authz: { action: 'org.sso.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: 'the sso module writes sso.settings.changed in the transaction of the change' },
      async handle(ctx, { body }) {
        const { tx } = orgScope(ctx)
        await requireSsoFeature(deps.usage.quotas, tx)
        requireRecentAuth(ctx, SSO_RECENT_AUTH_SECONDS)
        await orgWrite(tx.orgId)
        const active = await activeProvider(tx, { lock: true })
        if (!active) throw settingsConflict('no_active_provider', 'The organisation has no active identity provider: activate one first.')
        if (body.enforced === true && !active.enforced && !(await hasVerifiedDomain(tx))) {
          throw settingsConflict('no_verified_domain', 'Enforcement needs at least one verified domain: verify your email domain first.')
        }
        if (body.groupRoles) requireUnchanged(body.expected, { groupRoles: active.groupRoles })
        const changes: SettingsChanges = {}
        const fields: string[] = []
        if (body.enforced !== undefined && body.enforced !== active.enforced) (changes.enforced = body.enforced), fields.push('enforced')
        if (body.jitEnabled !== undefined && body.jitEnabled !== active.jitEnabled) (changes.jitEnabled = body.jitEnabled), fields.push('jit_enabled')
        if (body.defaultRole !== undefined && body.defaultRole !== active.defaultRole) (changes.defaultRole = body.defaultRole), fields.push('default_role')
        if (body.groupRoles !== undefined && !sameGroupRoles(body.groupRoles, active.groupRoles)) (changes.groupRoles = body.groupRoles), fields.push('group_roles')
        if (body.groupsAttribute !== undefined && body.groupsAttribute !== (active.attributeMap.groups ?? null)) {
          const { groups: _was, ...map } = active.attributeMap
          changes.attributeMap = body.groupsAttribute === null ? map : { ...map, groups: body.groupsAttribute }
          fields.push('groups_attribute')
        }
        if (body.sessionMaxHours !== undefined && body.sessionMaxHours !== active.sessionMaxHours) (changes.sessionMaxHours = body.sessionMaxHours), fields.push('session_max_hours')
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        if (fields.length === 0) return settingsJson(active)
        const updated = (await updateSettings(tx, active.id, changes, new Date(deps.now()))) ?? active
        if (changes.groupRoles?.length === 0) await forgetGroups(tx)
        // whom the directory put into a group has the new role now, not only at their next sign-in
        else if (changes.groupRoles) await followDirectory(deps, tx, null)
        await audit(ctx, tx, 'sso.settings.changed', active.id, { fields, enforced: updated.enforced })
        // whoever signed in elsewhere: their open lines to workspaces are looked at now, not only with the next check of the gateway
        if (changes.enforced) await tellPeopleOfTheDomains(tx)
        if (changes.enforced !== undefined) {
          ctx.log.info(changes.enforced ? 'Single sign-on enforcement turned on' : 'Single sign-on enforcement turned off', {
            event: 'sso_enforcement_changed',
            provider_id: active.id,
            enforced: changes.enforced,
          })
        }
        return settingsJson(updated)
      },
    },
  }
}

