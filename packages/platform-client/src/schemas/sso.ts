/**
 * Single sign-on for organisations (PLT-18, docs/cloud/single-sign-on.md), for owners (`org.sso.manage`) on a plan
 * with `features.sso`. Every write needs a sign-in within the last 5 minutes.
 *
 * Verified domains (M1):
 * GET    /api/v1/orgs/:orgId/domains                                  sso.domains.list
 * POST   /api/v1/orgs/:orgId/domains                                  sso.domains.create
 * POST   /api/v1/orgs/:orgId/domains/:domainId/verify                 sso.domains.verify
 * DELETE /api/v1/orgs/:orgId/domains/:domainId                        sso.domains.delete
 *
 * Identity providers (M2):
 * GET    /api/v1/orgs/:orgId/sso/providers                            sso.providers.list
 * POST   /api/v1/orgs/:orgId/sso/providers                            sso.providers.create
 * GET    /api/v1/orgs/:orgId/sso/providers/:providerId                sso.providers.get
 * PATCH  /api/v1/orgs/:orgId/sso/providers/:providerId                sso.providers.update
 * DELETE /api/v1/orgs/:orgId/sso/providers/:providerId                sso.providers.delete
 * POST   /api/v1/orgs/:orgId/sso/providers/:providerId/test           sso.providers.test       { url } to open
 * POST   /api/v1/orgs/:orgId/sso/providers/:providerId/activate       sso.providers.activate   only from `tested`
 * POST   /api/v1/orgs/:orgId/sso/providers/:providerId/disable        sso.providers.disable    revokes its sessions
 *
 * Sign-in through them (public):
 * GET    /api/v1/auth/sso/:orgSlug?returnTo                           sso.auth.start           302 to the provider
 * POST   /api/v1/auth/sso/discover { email }                          sso.auth.discover        { method }
 * GET    /api/v1/auth/sso/oidc/callback                               sso.auth.oidcCallback    302 to returnTo
 * PLT-03's `GET /api/v1/auth/sign-in?loginHint=<email>` goes to the provider of the organisation that verified the
 * email's domain, when that organisation has an active provider.
 *
 * An organisation proves it owns an email domain with a DNS TXT record (`record`), which Verify looks up. A domain
 * verified by one organisation is `domain_taken` (409) for every other, without naming it; a public email domain
 * (gmail.com and the like) is `domain_not_allowed` (400). A plan without `features.sso` answers 402 `quota_exceeded`
 * with `details.limitKey: 'features.sso'`. The daily re-check sets `lapsed` after 7 days without the record.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { CallbackQuery } from './auth.ts'
import { Email, Id, Timestamp } from './common.ts'

/** Domains one organisation may hold, in any state (409 `conflict` with `details.reason: 'domain_limit'` past it). */
export const SSO_DOMAINS_MAX = 20

/** Where the TXT record goes: this label in front of the domain. */
export const SSO_DOMAIN_RECORD_LABEL = '_nexgile-verification'
/** The record's value: this prefix, then the domain's token. */
export const SSO_DOMAIN_RECORD_PREFIX = 'nexgile-domain-verification='

export const SSO_DOMAIN_STATES = ['pending', 'verified', 'lapsed'] as const
export type SsoDomainState = (typeof SSO_DOMAIN_STATES)[number]

/**
 * What a Verify found: `found` (the record holds this domain's value), `missing` (no such record, or another value)
 * or `unavailable` (DNS did not answer; nothing changed, try again later).
 */
export const SSO_DOMAIN_CHECK_RESULTS = ['found', 'missing', 'unavailable'] as const
export type SsoDomainCheckResult = (typeof SSO_DOMAIN_CHECK_RESULTS)[number]

/** `details.reason` of a 409 `conflict` of the domain routes. */
export const SSO_DOMAIN_CONFLICTS = ['domain_limit', 'domain_exists'] as const

export const SsoDomainRecord = z.strictObject({
  type: z.literal('TXT'),
  /** `_nexgile-verification.<domain>` */
  name: z.string().max(300),
  /** `nexgile-domain-verification=<token>` */
  value: z.string().max(200),
})

export const SsoDomain = z.strictObject({
  id: Id,
  /** Lower case, international names in punycode (`xn--…`). */
  domain: z.string().max(253),
  state: z.enum(SSO_DOMAIN_STATES),
  record: SsoDomainRecord,
  createdAt: Timestamp,
  verifiedAt: Timestamp.nullable(),
  /** The last check that found the record or found it missing (DNS failures do not count). */
  lastCheckedAt: Timestamp.nullable(),
  /** Since when a verified domain's record has been missing (null while it is there). */
  missingSince: Timestamp.nullable(),
  /** When the record had been missing for 7 daily checks. */
  lapsedSince: Timestamp.nullable(),
})
export type SsoDomain = z.infer<typeof SsoDomain>

export const CreateSsoDomainBody = z.strictObject({
  /** `acme.com`, `eu.acme.com` or an international name; no IP address, no wildcard. */
  domain: z.string().trim().min(1).max(253),
})

export const SsoDomainParams = z.strictObject({ orgId: Id, domainId: Id })

export const SsoDomainList = z.strictObject({ items: z.array(SsoDomain).max(SSO_DOMAINS_MAX) })

export const SsoDomainVerifyAnswer = z.strictObject({
  domain: SsoDomain,
  check: z.strictObject({ result: z.enum(SSO_DOMAIN_CHECK_RESULTS), at: Timestamp }),
})

export const SSO_PROVIDER_KINDS = ['oidc', 'saml'] as const
export type SsoProviderKind = (typeof SSO_PROVIDER_KINDS)[number]
export const SSO_PROVIDER_STATES = ['draft', 'tested', 'active', 'disabled'] as const
export type SsoProviderState = (typeof SSO_PROVIDER_STATES)[number]
/** The role a person gets when just-in-time membership adds them. */
export const SSO_DEFAULT_ROLES = ['editor', 'viewer'] as const
/**
 * `details.reason` of a 409 `conflict` of the provider routes: `provider_active` (the issuer, client id or secret of
 * the active provider cannot change; disable it first), `not_tested` (only a tested provider can be activated),
 * `active_provider_exists` (the organisation already has an active provider), `provider_disabled` (a disabled provider
 * cannot be tested), `provider_limit` (at most `SSO_PROVIDERS_MAX`).
 */
export const SSO_PROVIDER_CONFLICTS = ['provider_active', 'not_tested', 'active_provider_exists', 'provider_disabled', 'provider_limit'] as const
/** Providers of one organisation, in any state. */
export const SSO_PROVIDERS_MAX = 5
/** How long the attributes a test received are kept and shown. */
export const SSO_TEST_RESULT_MINUTES = 10

const AttributeName = z.string().min(1).max(128)

/** Which claim (OIDC) or attribute (SAML) holds the email address and the name; `email` and `name` when not set. */
export const SsoAttributeMap = z.strictObject({ email: AttributeName.optional(), name: AttributeName.optional() })
export type SsoAttributeMap = z.infer<typeof SsoAttributeMap>

export const SsoTestResult = z.strictObject({
  at: Timestamp,
  outcome: z.enum(['succeeded', 'failed']),
  /** Why it failed: a sign-in error code of the callback (`token_invalid`, `attribute_missing`, ...). */
  reason: z.string().max(64).nullable(),
  /** The claims the provider sent, as text (protocol claims left out), for 10 minutes. */
  attributes: z.record(z.string().max(128), z.string().max(512)),
})

export const SsoProvider = z.strictObject({
  id: Id,
  kind: z.enum(SSO_PROVIDER_KINDS),
  displayName: z.string().max(80),
  state: z.enum(SSO_PROVIDER_STATES),
  /** The client secret is never returned: `hasClientSecret` says whether one is stored. */
  oidc: z.strictObject({ issuer: z.string().max(2048), clientId: z.string().max(512), hasClientSecret: z.boolean(), redirectUri: z.string().max(2048) }).nullable(),
  attributeMap: SsoAttributeMap,
  jitEnabled: z.boolean(),
  defaultRole: z.enum(SSO_DEFAULT_ROLES),
  enforced: z.boolean(),
  sessionMaxHours: z.number().int().min(1).max(168),
  testedAt: Timestamp.nullable(),
  lastTest: SsoTestResult.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp.nullable(),
})
export type SsoProvider = z.infer<typeof SsoProvider>

const ProviderSettings = {
  displayName: z.string().trim().min(1).max(80),
  attributeMap: SsoAttributeMap,
  jitEnabled: z.boolean(),
  defaultRole: z.enum(SSO_DEFAULT_ROLES),
  sessionMaxHours: z.number().int().min(1).max(168),
}

/** An OpenID Connect provider: `https:` issuer outside development and test; the redirect URI is `oidc.redirectUri`. */
export const CreateSsoProviderBody = z.strictObject({
  kind: z.literal('oidc'),
  displayName: ProviderSettings.displayName,
  oidcIssuer: z.url().max(2048),
  oidcClientId: z.string().trim().min(1).max(512),
  oidcClientSecret: z.string().min(1).max(512),
  attributeMap: ProviderSettings.attributeMap.optional(),
  jitEnabled: ProviderSettings.jitEnabled.optional(),
  defaultRole: ProviderSettings.defaultRole.optional(),
  sessionMaxHours: ProviderSettings.sessionMaxHours.optional(),
})

/** Any of the fields; a new issuer, client id or secret makes a tested provider `draft` again. */
export const UpdateSsoProviderBody = z
  .strictObject({
    displayName: ProviderSettings.displayName.optional(),
    oidcIssuer: z.url().max(2048).optional(),
    oidcClientId: z.string().trim().min(1).max(512).optional(),
    oidcClientSecret: z.string().min(1).max(512).optional(),
    attributeMap: ProviderSettings.attributeMap.optional(),
    jitEnabled: ProviderSettings.jitEnabled.optional(),
    defaultRole: ProviderSettings.defaultRole.optional(),
    sessionMaxHours: ProviderSettings.sessionMaxHours.optional(),
  })
  .refine((b) => Object.keys(b).length > 0, { message: 'name at least one field' })

export const SsoProviderParams = z.strictObject({ orgId: Id, providerId: Id })
export const SsoProviderList = z.strictObject({ items: z.array(SsoProvider).max(SSO_PROVIDERS_MAX) })
/** The provider's sign-in page for the owner: open it in this browser (the test's binding cookie is set). */
export const SsoProviderTestAnswer = z.strictObject({ url: z.string().max(4096) })

export const SsoStartParams = z.strictObject({ orgSlug: z.string().min(1).max(64) })
export const SsoStartQuery = z.strictObject({ returnTo: z.string().max(8192).optional() })
export const SsoDiscoverBody = z.strictObject({ email: Email })
/** `sso`: the email's domain is verified by an organisation with an active provider. Never names the organisation. */
export const SsoDiscoverAnswer = z.strictObject({ method: z.enum(['sso', 'default']) })

const org = <I extends string, M extends 'GET' | 'POST' | 'PATCH' | 'DELETE', P extends string>(id: I, method: M, path: P) =>
  ({ id, method, path: `/api/v1/orgs/:orgId/sso/providers${path}` as `/api/v1/orgs/:orgId/sso/providers${P}`, auth: 'session', scope: 'org' }) as const

export const SSO_ROUTES = {
  'sso.domains.list': defineRoute({
    id: 'sso.domains.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/domains',
    params: z.strictObject({ orgId: Id }),
    response: SsoDomainList,
    auth: 'session',
    scope: 'org',
  }),
  'sso.domains.create': defineRoute({
    id: 'sso.domains.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/domains',
    params: z.strictObject({ orgId: Id }),
    body: CreateSsoDomainBody,
    response: SsoDomain,
    status: 201,
    idempotency: { refuse: 'the answer holds the verification token, which is stored only hashed and encrypted' },
    auth: 'session',
    scope: 'org',
  }),
  'sso.domains.verify': defineRoute({
    id: 'sso.domains.verify',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/domains/:domainId/verify',
    params: SsoDomainParams,
    response: SsoDomainVerifyAnswer,
    auth: 'session',
    scope: 'org',
  }),
  'sso.domains.delete': defineRoute({
    id: 'sso.domains.delete',
    method: 'DELETE',
    path: '/api/v1/orgs/:orgId/domains/:domainId',
    params: SsoDomainParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'sso.providers.list': defineRoute({ ...org('sso.providers.list', 'GET', ''), params: z.strictObject({ orgId: Id }), response: SsoProviderList }),
  'sso.providers.create': defineRoute({
    ...org('sso.providers.create', 'POST', ''),
    params: z.strictObject({ orgId: Id }),
    body: CreateSsoProviderBody,
    response: SsoProvider,
    status: 201,
    idempotency: { refuse: 'the request carries the client secret, which is kept only in its encrypted column; a repeated create makes a second draft the owner can remove' },
  }),
  'sso.providers.get': defineRoute({ ...org('sso.providers.get', 'GET', '/:providerId'), params: SsoProviderParams, response: SsoProvider }),
  'sso.providers.update': defineRoute({ ...org('sso.providers.update', 'PATCH', '/:providerId'), params: SsoProviderParams, body: UpdateSsoProviderBody, response: SsoProvider }),
  'sso.providers.delete': defineRoute({ ...org('sso.providers.delete', 'DELETE', '/:providerId'), params: SsoProviderParams, response: z.undefined(), status: 204 }),
  'sso.providers.test': defineRoute({
    ...org('sso.providers.test', 'POST', '/:providerId/test'),
    params: SsoProviderParams,
    response: SsoProviderTestAnswer,
    idempotency: { refuse: 'each test is a new sign-in attempt bound to this browser' },
  }),
  'sso.providers.activate': defineRoute({ ...org('sso.providers.activate', 'POST', '/:providerId/activate'), params: SsoProviderParams, response: SsoProvider }),
  'sso.providers.disable': defineRoute({ ...org('sso.providers.disable', 'POST', '/:providerId/disable'), params: SsoProviderParams, response: SsoProvider }),
  'sso.auth.start': defineRoute({
    id: 'sso.auth.start',
    method: 'GET',
    path: '/api/v1/auth/sso/:orgSlug',
    params: SsoStartParams,
    query: SsoStartQuery,
    response: { kind: 'redirect' },
    status: 302,
    auth: 'public',
    scope: 'user',
  }),
  'sso.auth.discover': defineRoute({
    id: 'sso.auth.discover',
    method: 'POST',
    path: '/api/v1/auth/sso/discover',
    body: SsoDiscoverBody,
    response: SsoDiscoverAnswer,
    auth: 'public',
    scope: 'none',
    idempotency: { refuse: 'a public route has no caller to keep a stored answer for; asking again gives the same answer' },
    maxBodyBytes: 4 * 1024,
  }),
  'sso.auth.oidcCallback': defineRoute({
    id: 'sso.auth.oidcCallback',
    method: 'GET',
    path: '/api/v1/auth/sso/oidc/callback',
    query: CallbackQuery,
    response: { kind: 'redirect' },
    status: 302,
    auth: 'public',
    scope: 'user',
  }),
} as const
