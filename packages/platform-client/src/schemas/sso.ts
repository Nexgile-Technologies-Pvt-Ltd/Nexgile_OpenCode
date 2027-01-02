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
 * Enforcement (M4):
 * PATCH  /api/v1/orgs/:orgId/sso/settings                             sso.settings.update      of the active provider
 * With `enforced` on, a member whose email is in a verified domain and whose session did not come from the active
 * provider gets 403 `sso_required` with `details.signInUrl` on every organisation route and the gateway; owners are
 * let in (break-glass, audited `sso.break_glass_used` once per session) and members of other domains are not affected.
 *
 * Sign-in through them (public):
 * GET    /api/v1/auth/sso/:orgSlug?returnTo                           sso.auth.start           302 to the provider
 * POST   /api/v1/auth/sso/discover { email }                          sso.auth.discover        { method }
 * GET    /api/v1/auth/sso/oidc/callback                               sso.auth.oidcCallback    302 to returnTo
 * POST   /api/v1/auth/sso/saml/acs                                    sso.auth.samlAcs         a page that posts on at once
 * POST   /api/v1/auth/sso/saml/acs/continue                           sso.auth.samlContinue    303 to returnTo
 * GET    /api/v1/auth/sso/saml/metadata/:providerId                   sso.auth.samlMetadata    this service's SAML metadata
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
import { BIDI_CONTROLS_MESSAGE, Email, Id, noBidiControls, Timestamp } from './common.ts'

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
 * `details.reason` of a 409 `conflict` of the provider routes: `provider_active` (the issuer, client id or secret, or
 * the SAML entity id or SSO URL, of the active provider cannot change, nor can all its certificates at once; disable it
 * first), `not_tested` (only a tested provider can be activated), `active_provider_exists` (the organisation already
 * has an active provider), `provider_disabled` (a disabled provider cannot be tested), `provider_limit` (at most
 * `SSO_PROVIDERS_MAX`), `certificate_expiring` (a SAML certificate expires within `SSO_SAML_CERTIFICATE_MIN_DAYS`).
 */
export const SSO_PROVIDER_CONFLICTS = ['provider_active', 'not_tested', 'active_provider_exists', 'provider_disabled', 'provider_limit', 'certificate_expiring'] as const
/** Providers of one organisation, in any state. */
export const SSO_PROVIDERS_MAX = 5
/** How long the attributes a test received are kept and shown. */
export const SSO_TEST_RESULT_MINUTES = 10

const AttributeName = z.string().min(1).max(128)

/** Largest SAML message (the `SAMLResponse` form post) and provider metadata document accepted, in bytes. */
export const SSO_SAML_MAX_BYTES = 262_144
/** Signing certificates one SAML provider may list (several while the identity provider rotates its key). */
export const SSO_SAML_CERTIFICATES_MAX = 5
/** Activation is refused while a certificate of the provider expires within this many days. */
export const SSO_SAML_CERTIFICATE_MIN_DAYS = 7

/**
 * Which claim (OIDC) or attribute (SAML) holds the email address, the name and the groups; `email`, `name` and `groups` when not set.
 */
export const SsoAttributeMap = z.strictObject({ email: AttributeName.optional(), name: AttributeName.optional(), groups: AttributeName.optional() })
export type SsoAttributeMap = z.infer<typeof SsoAttributeMap>

/** Where the groups are when the attribute map does not say. */
export const SSO_GROUPS_ATTRIBUTE = 'groups'
/** The roles a group of the identity provider can give (#1147); never owner. */
export const SSO_GROUP_ROLES = ['admin', 'editor', 'viewer'] as const
/** Groups with a role, for one provider. */
export const SSO_GROUP_ROLES_MAX = 50
/** Longest name of a group. */
export const SSO_GROUP_NAME_MAX = 256
/** Groups a test shows. */
export const SSO_TEST_GROUPS_MAX = 100

/** One line of the table: whoever is in `group` (the name exactly as the provider sends it) has `role` here. */
export const SsoGroupRole = z.strictObject({
  group: z.string().trim().min(1).max(SSO_GROUP_NAME_MAX).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }),
  role: z.enum(SSO_GROUP_ROLES),
})
export type SsoGroupRole = z.infer<typeof SsoGroupRole>

const SsoGroupRoles = z
  .array(SsoGroupRole)
  .max(SSO_GROUP_ROLES_MAX)
  .superRefine((rows, ctx) => {
    const seen = new Set<string>()
    rows.forEach((row, i) => {
      if (seen.has(row.group)) ctx.addIssue({ code: 'custom', path: [i, 'group'], message: 'is in the table twice' })
      seen.add(row.group)
    })
  })

export const SsoTestResult = z.strictObject({
  at: Timestamp,
  outcome: z.enum(['succeeded', 'failed']),
  /** Why it failed: a sign-in error code of the callback (`token_invalid`, `attribute_missing`, ...). */
  reason: z.string().max(64).nullable(),
  /** The claims the provider sent, as text (protocol claims left out), for 10 minutes. */
  attributes: z.record(z.string().max(128), z.string().max(512)),
  /**
   * The groups the provider sent for the person who tested it (at most `SSO_TEST_GROUPS_MAX`), empty when none; null when it left them out
   * because they are too many for a token. Absent for a test that failed.
   */
  groups: z.array(z.string().max(SSO_GROUP_NAME_MAX)).max(SSO_TEST_GROUPS_MAX).nullable().optional(),
})

/** A signing certificate of a SAML provider, as stored from its PEM. */
export const SsoSamlCertificate = z.strictObject({
  /** SHA-256 of the DER, upper-case hex pairs joined by `:`. */
  fingerprint: z.string().max(128),
  subject: z.string().max(1024),
  notAfter: Timestamp,
})
export type SsoSamlCertificate = z.infer<typeof SsoSamlCertificate>

export const SsoProvider = z.strictObject({
  id: Id,
  kind: z.enum(SSO_PROVIDER_KINDS),
  displayName: z.string().max(80),
  state: z.enum(SSO_PROVIDER_STATES),
  /**
   * The client secret is never returned: `hasClientSecret` says whether one is stored. `nextClientSecret`: an owner has given another one to the provider
   * that is on, and no sign-in has worked with it yet; `refusedAt`: the identity provider did not know it, and people sign in with the one before.
   */
  oidc: z
    .strictObject({
      issuer: z.string().max(2048),
      clientId: z.string().max(512),
      hasClientSecret: z.boolean(),
      clientSecretEndsOn: z.iso.date().nullable(),
      nextClientSecret: z.strictObject({ since: z.iso.datetime(), endsOn: z.iso.date().nullable(), refusedAt: z.iso.datetime().nullable() }).nullable(),
      redirectUri: z.string().max(2048),
    })
    .nullable(),
  /**
   * The identity provider (entity id, single sign-on URL of the HTTP-Redirect binding, signing certificates) and this
   * service as the identity provider must be told: its entity id (which is also its metadata URL) and its assertion
   * consumer service URL (HTTP-POST binding).
   */
  saml: z
    .strictObject({
      idpEntityId: z.string().max(1024),
      ssoUrl: z.string().max(2048),
      certificates: z.array(SsoSamlCertificate).max(SSO_SAML_CERTIFICATES_MAX),
      spEntityId: z.string().max(2048),
      acsUrl: z.string().max(2048),
      metadataUrl: z.string().max(2048),
    })
    .nullable(),
  attributeMap: SsoAttributeMap,
  jitEnabled: z.boolean(),
  defaultRole: z.enum(SSO_DEFAULT_ROLES),
  /** The groups that give a role at each sign-in; empty: groups give none. */
  groupRoles: z.array(SsoGroupRole).max(SSO_GROUP_ROLES_MAX),
  enforced: z.boolean(),
  sessionMaxHours: z.number().int().min(1).max(168),
  testedAt: Timestamp.nullable(),
  lastTest: SsoTestResult.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp.nullable(),
})
export type SsoProvider = z.infer<typeof SsoProvider>

const ProviderSettings = {
  displayName: z.string().trim().min(1).max(80).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }),
  attributeMap: SsoAttributeMap,
  jitEnabled: z.boolean(),
  defaultRole: z.enum(SSO_DEFAULT_ROLES),
  groupRoles: SsoGroupRoles,
  sessionMaxHours: z.number().int().min(1).max(168),
}

/** A certificate in PEM (`-----BEGIN CERTIFICATE-----`), or its base64 body as metadata documents carry it. */
const SamlCertificatePem = z.string().trim().min(1).max(16_384)

const SamlConnection = {
  /** The identity provider's metadata XML (at most 256 KiB, no `DOCTYPE`): fills the entity id, SSO URL and certificates. */
  samlMetadataXml: z.string().min(1).max(SSO_SAML_MAX_BYTES),
  samlIdpEntityId: z.string().trim().min(1).max(1024),
  /** The identity provider's single sign-on URL (HTTP-Redirect binding): `https:` outside development and test. */
  samlSsoUrl: z.url().max(2048),
  samlCertificates: z.array(SamlCertificatePem).min(1).max(SSO_SAML_CERTIFICATES_MAX),
}

/** An OpenID Connect provider: `https:` issuer outside development and test; the redirect URI is `oidc.redirectUri`. */
const CreateOidcProviderBody = z.strictObject({
  kind: z.literal('oidc'),
  displayName: ProviderSettings.displayName,
  oidcIssuer: z.url().max(2048),
  oidcClientId: z.string().trim().min(1).max(512),
  oidcClientSecret: z.string().min(1).max(512),
  /** The last day of the secret, as the identity provider says it where it is made. The owners hear of it 30, 7 and 1 days before. */
  oidcClientSecretEndsOn: z.iso.date().nullable().optional(),
  attributeMap: ProviderSettings.attributeMap.optional(),
  jitEnabled: ProviderSettings.jitEnabled.optional(),
  defaultRole: ProviderSettings.defaultRole.optional(),
  groupRoles: ProviderSettings.groupRoles.optional(),
  sessionMaxHours: ProviderSettings.sessionMaxHours.optional(),
})

/**
 * A SAML 2.0 provider: its metadata XML, or its entity id, SSO URL and signing certificates (not both). A certificate
 * that is not valid, or has expired, answers 400 `validation_failed`.
 */
const CreateSamlProviderBody = z
  .strictObject({
    kind: z.literal('saml'),
    displayName: ProviderSettings.displayName,
    samlMetadataXml: SamlConnection.samlMetadataXml.optional(),
    samlIdpEntityId: SamlConnection.samlIdpEntityId.optional(),
    samlSsoUrl: SamlConnection.samlSsoUrl.optional(),
    samlCertificates: SamlConnection.samlCertificates.optional(),
    attributeMap: ProviderSettings.attributeMap.optional(),
    jitEnabled: ProviderSettings.jitEnabled.optional(),
    defaultRole: ProviderSettings.defaultRole.optional(),
    groupRoles: ProviderSettings.groupRoles.optional(),
    sessionMaxHours: ProviderSettings.sessionMaxHours.optional(),
  })
  .refine(
    (b) =>
      b.samlMetadataXml !== undefined
        ? b.samlIdpEntityId === undefined && b.samlSsoUrl === undefined && b.samlCertificates === undefined
        : b.samlIdpEntityId !== undefined && b.samlSsoUrl !== undefined && b.samlCertificates !== undefined,
    { message: 'give samlMetadataXml, or samlIdpEntityId, samlSsoUrl and samlCertificates' },
  )

export const CreateSsoProviderBody = z.discriminatedUnion('kind', [CreateOidcProviderBody, CreateSamlProviderBody])

/**
 * Any of the fields of the provider's kind; a new issuer, client id or secret (OIDC), or new metadata, entity id, SSO
 * URL or certificates (SAML), makes a tested provider `draft` again.
 */
export const UpdateSsoProviderBody = z
  .strictObject({
    displayName: ProviderSettings.displayName.optional(),
    oidcIssuer: z.url().max(2048).optional(),
    oidcClientId: z.string().trim().min(1).max(512).optional(),
    /** For the provider that is on, with the same issuer and client id: it is tried first from the next sign-in on, and takes the place of the one before as soon as it works. Null: the one that waits for that is taken away. */
    oidcClientSecret: z.string().min(1).max(512).nullable().optional(),
    /** The last day of the secret that comes with it, or of the newest one that is there. Null: nobody knows it. */
    oidcClientSecretEndsOn: z.iso.date().nullable().optional(),
    samlMetadataXml: SamlConnection.samlMetadataXml.optional(),
    samlIdpEntityId: SamlConnection.samlIdpEntityId.optional(),
    samlSsoUrl: SamlConnection.samlSsoUrl.optional(),
    samlCertificates: SamlConnection.samlCertificates.optional(),
    attributeMap: ProviderSettings.attributeMap.optional(),
    jitEnabled: ProviderSettings.jitEnabled.optional(),
    defaultRole: ProviderSettings.defaultRole.optional(),
    groupRoles: ProviderSettings.groupRoles.optional(),
    sessionMaxHours: ProviderSettings.sessionMaxHours.optional(),
  })
  .refine((b) => Object.keys(b).length > 0, { message: 'name at least one field' })

/**
 * `details.reason` of a 409 `conflict` of `PATCH …/sso/settings`: `no_active_provider` (the settings are those of the
 * active provider: activate one first), `no_verified_domain` (`enforced: true` needs at least one verified domain).
 */
export const SSO_SETTINGS_CONFLICTS = ['no_active_provider', 'no_verified_domain'] as const

/** The settings of the organisation's active provider: enforcement, just-in-time membership, roles from groups and session lifetime. */
export const SsoSettings = z.strictObject({
  providerId: Id,
  enforced: z.boolean(),
  jitEnabled: ProviderSettings.jitEnabled,
  defaultRole: ProviderSettings.defaultRole,
  groupRoles: ProviderSettings.groupRoles,
  /** Where the provider sends the groups (`attributeMap.groups`); null: `groups`. */
  groupsAttribute: AttributeName.nullable(),
  sessionMaxHours: ProviderSettings.sessionMaxHours,
})
export type SsoSettings = z.infer<typeof SsoSettings>

export const UpdateSsoSettingsBody = z
  .strictObject({
    enforced: z.boolean().optional(),
    jitEnabled: ProviderSettings.jitEnabled.optional(),
    defaultRole: ProviderSettings.defaultRole.optional(),
    groupRoles: ProviderSettings.groupRoles.optional(),
    /** Null: back to `groups`. */
    groupsAttribute: AttributeName.nullable().optional(),
    sessionMaxHours: ProviderSettings.sessionMaxHours.optional(),
    /** The groups the change was made from. When somebody changed them since, nothing changes: 409 `conflict`, `details: { reason: 'settings_changed', current }`. */
    expected: z.strictObject({ groupRoles: ProviderSettings.groupRoles }).optional(),
  })
  .refine((b) => Object.keys(b).length > 0, { message: 'name at least one field' })
export type UpdateSsoSettingsBody = z.infer<typeof UpdateSsoSettingsBody>

export const SsoProviderParams = z.strictObject({ orgId: Id, providerId: Id })
export const SsoProviderList = z.strictObject({ items: z.array(SsoProvider).max(SSO_PROVIDERS_MAX) })
/** The provider's sign-in page for the owner: open it in this browser (the test's binding cookie is set). */
export const SsoProviderTestAnswer = z.strictObject({ url: z.string().max(4096) })

export const SsoStartParams = z.strictObject({ orgSlug: z.string().min(1).max(64) })
/** `prompt` and `maxAge` as in `SignInQuery`: the organisation's provider asks the person to sign in again (SGN-11). */
export const SsoStartQuery = z.strictObject({ returnTo: z.string().max(8192).optional(), prompt: z.literal('login').optional(), maxAge: z.literal('0').optional() })
export const SsoDiscoverBody = z.strictObject({ email: Email })
/** `sso`: the email's domain is verified by an organisation with an active provider. Never names the organisation. */
export const SsoDiscoverAnswer = z.strictObject({ method: z.enum(['sso', 'default']) })
export const SsoSamlMetadataParams = z.strictObject({ providerId: Id })
/** The SAML metadata of this service for one provider (`application/samlmetadata+xml`). */
export const SSO_SAML_METADATA_CONTENT_TYPE = 'application/samlmetadata+xml'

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
  'sso.settings.update': defineRoute({
    id: 'sso.settings.update',
    method: 'PATCH',
    path: '/api/v1/orgs/:orgId/sso/settings',
    params: z.strictObject({ orgId: Id }),
    body: UpdateSsoSettingsBody,
    response: SsoSettings,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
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
  /**
   * The assertion consumer service (HTTP-POST binding): the identity provider's cross-site form post, which carries
   * no cookie of this site. It checks nothing and answers a page of this origin that posts `SAMLResponse` and
   * `RelayState` on to `sso.auth.samlContinue` at once.
   */
  'sso.auth.samlAcs': defineRoute({
    id: 'sso.auth.samlAcs',
    method: 'POST',
    path: '/api/v1/auth/sso/saml/acs',
    rawBody: { contentTypes: ['application/x-www-form-urlencoded'], timeoutSeconds: 10 },
    maxBodyBytes: SSO_SAML_MAX_BYTES,
    response: { kind: 'stream', contentTypes: ['text/html'] },
    auth: 'public',
    scope: 'user',
    idempotency: { refuse: "an identity provider's form post carries no key, and its assertion is accepted once" },
  }),
  /** The same post from this origin, with the sign-in cookie: every check runs here, then 303 to `returnTo`. */
  'sso.auth.samlContinue': defineRoute({
    id: 'sso.auth.samlContinue',
    method: 'POST',
    path: '/api/v1/auth/sso/saml/acs/continue',
    rawBody: { contentTypes: ['application/x-www-form-urlencoded'], timeoutSeconds: 10 },
    maxBodyBytes: SSO_SAML_MAX_BYTES,
    response: { kind: 'redirect' },
    status: 303,
    auth: 'public',
    scope: 'user',
    idempotency: { refuse: 'a SAML assertion is accepted once; a second post of it is refused as replayed' },
  }),
  /** What the identity provider is told about this service for one SAML provider: entity id and ACS URL. */
  'sso.auth.samlMetadata': defineRoute({
    id: 'sso.auth.samlMetadata',
    method: 'GET',
    path: '/api/v1/auth/sso/saml/metadata/:providerId',
    params: SsoSamlMetadataParams,
    response: { kind: 'stream', contentTypes: [SSO_SAML_METADATA_CONTENT_TYPE] },
    auth: 'public',
    scope: 'none',
  }),
} as const
