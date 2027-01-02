/**
 * Every SQL statement of the organisation identity providers (PLT-18 M2, M3): `org_identity_providers` in the organisation's
 * transaction, and the two lookups made before a person is known, as the system task `sso.routing` (SYSTEM_DB_USES.md):
 * which active provider an email's verified domain leads to, which an organisation slug does, and the organisation of a
 * SAML provider whose metadata is asked for. They answer ids only; the provider itself is then read in the
 * organisation's `withOrg`. The hourly `sso.cleanup` lists the organisations
 * whose test attributes are past their 10 minutes (the system task `sso.cleanup`) and clears them in each `withOrg`.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { SsoAttributeMap, SsoGroupRole, SsoProviderKind, SsoProviderState } from '@nexgile/platform-client'
import { bytes } from '../keys/crypto.ts'
import { MEMBERSHIP_CHANGED_CHANNEL } from '../orgs/store.ts'
import type { StoredCertificate } from './saml.ts'

export interface TestResult {
  at: string
  outcome: 'succeeded' | 'failed'
  reason: string | null
  attributes: Record<string, string>
  /** The groups the provider sent; null when they were too many for a token (group-roles.ts). */
  groups?: string[] | null
}

export interface ProviderRow {
  id: string
  orgId: string
  kind: SsoProviderKind
  displayName: string
  state: SsoProviderState
  oidcIssuer: string | null
  oidcClientId: string | null
  oidcClientSecretEnc: Uint8Array | null
  /** Its last day, as an owner has given it, such as `2028-06-30`. */
  oidcClientSecretEndsOn: string | null
  /** The one that takes its place with the first sign-in that works with it (client-secret.ts). */
  nextClientSecret: { enc: Uint8Array; endsOn: string | null; since: Date; refusedAt: Date | null } | null
  samlIdpEntityId: string | null
  samlSsoUrl: string | null
  samlCertificates: StoredCertificate[] | null
  /** Which expiry warnings were sent, by certificate fingerprint: the smallest threshold in days (30 or 7). */
  samlCertificateWarnings: Record<string, number>
  attributeMap: SsoAttributeMap
  jitEnabled: boolean
  defaultRole: 'editor' | 'viewer'
  /** Which group of the provider has which role here (#1147). */
  groupRoles: SsoGroupRole[]
  enforced: boolean
  sessionMaxHours: number
  configVersion: number
  testedAt: Date | null
  lastTest: TestResult | null
  lastTestExpiresAt: Date | null
  createdBy: string | null
  createdAt: Date
  updatedAt: Date | null
}

interface Raw {
  id: string
  org_id: string
  kind: SsoProviderKind
  display_name: string
  state: SsoProviderState
  oidc_issuer: string | null
  oidc_client_id: string | null
  oidc_client_secret_enc: unknown
  secret_ends_on: string | null
  oidc_next_secret_enc: unknown
  next_secret_ends_on: string | null
  oidc_next_secret_at: Date | null
  oidc_next_secret_refused_at: Date | null
  saml_idp_entity_id: string | null
  saml_sso_url: string | null
  saml_certificates: StoredCertificate[] | string | null
  saml_certificate_warnings: Record<string, number> | string
  attribute_map: SsoAttributeMap | string
  jit_enabled: boolean
  default_role: 'editor' | 'viewer'
  group_roles: SsoGroupRole[] | string
  enforced: boolean
  session_max_hours: number
  config_version: number
  tested_at: Date | null
  last_test: TestResult | string | null
  last_test_expires_at: Date | null
  created_by: string | null
  created_at: Date
  updated_at: Date | null
}

const columns = (tx: OrgTx) =>
  tx.fragment`id, org_id, kind, display_name, state, oidc_issuer, oidc_client_id, oidc_client_secret_enc, to_char(oidc_client_secret_ends_on, 'YYYY-MM-DD') as secret_ends_on,
    oidc_next_secret_enc, to_char(oidc_next_secret_ends_on, 'YYYY-MM-DD') as next_secret_ends_on, oidc_next_secret_at, oidc_next_secret_refused_at, saml_idp_entity_id, saml_sso_url,
    saml_certificates, saml_certificate_warnings, attribute_map, jit_enabled, default_role, group_roles, enforced, session_max_hours, config_version, tested_at,
    last_test, last_test_expires_at, created_by, created_at, updated_at`

const date = (d: Date | null) => (d ? new Date(d) : null)
const json = <T>(v: T | string): T => (typeof v === 'string' ? (JSON.parse(v) as T) : v)

function rowOf(r: Raw): ProviderRow {
  return {
    id: r.id,
    orgId: r.org_id,
    kind: r.kind,
    displayName: r.display_name,
    state: r.state,
    oidcIssuer: r.oidc_issuer,
    oidcClientId: r.oidc_client_id,
    oidcClientSecretEnc: r.oidc_client_secret_enc ? bytes(r.oidc_client_secret_enc) : null,
    oidcClientSecretEndsOn: r.secret_ends_on,
    nextClientSecret: r.oidc_next_secret_enc && r.oidc_next_secret_at
      ? { enc: bytes(r.oidc_next_secret_enc), endsOn: r.next_secret_ends_on, since: new Date(r.oidc_next_secret_at), refusedAt: date(r.oidc_next_secret_refused_at) }
      : null,
    samlIdpEntityId: r.saml_idp_entity_id,
    samlSsoUrl: r.saml_sso_url,
    samlCertificates: r.saml_certificates === null ? null : json(r.saml_certificates),
    samlCertificateWarnings: json(r.saml_certificate_warnings),
    attributeMap: json(r.attribute_map),
    jitEnabled: r.jit_enabled,
    defaultRole: r.default_role,
    groupRoles: json(r.group_roles),
    enforced: r.enforced,
    sessionMaxHours: Number(r.session_max_hours),
    configVersion: Number(r.config_version),
    testedAt: date(r.tested_at),
    lastTest: r.last_test === null ? null : json(r.last_test),
    lastTestExpiresAt: date(r.last_test_expires_at),
    createdBy: r.created_by,
    createdAt: new Date(r.created_at),
    updatedAt: date(r.updated_at),
  }
}

/** The settings under which a provider gives its numbers to people: with another issuer or client, somebody can have another one (`user_identities.issued_by`). */
export const numbersFrom = (row: Pick<ProviderRow, 'kind' | 'oidcIssuer' | 'oidcClientId' | 'samlIdpEntityId'>): string => (row.kind === 'oidc' ? `${row.oidcIssuer} ${row.oidcClientId}` : `${row.samlIdpEntityId}`)

export async function listProviders(tx: OrgTx): Promise<ProviderRow[]> {
  const rows = await tx.named('sso.providers.list')<Raw>`select ${columns(tx)} from org_identity_providers where org_id = ${tx.orgId} order by created_at, id`
  return rows.map(rowOf)
}

export async function getProvider(tx: OrgTx, id: string, opts: { lock?: boolean } = {}): Promise<ProviderRow | null> {
  const rows = opts.lock
    ? await tx.named('sso.providers.get_lock')<Raw>`select ${columns(tx)} from org_identity_providers where org_id = ${tx.orgId} and id = ${id} for update`
    : await tx.named('sso.providers.get')<Raw>`select ${columns(tx)} from org_identity_providers where org_id = ${tx.orgId} and id = ${id}`
  return rows[0] ? rowOf(rows[0]) : null
}

/** The organisation's active provider, if any (`lock`: its row, until the transaction ends). */
export async function activeProvider(tx: OrgTx, opts: { lock?: boolean } = {}): Promise<ProviderRow | null> {
  const rows = opts.lock
    ? await tx.named('sso.providers.active_lock')<Raw>`select ${columns(tx)} from org_identity_providers where org_id = ${tx.orgId} and state = 'active' for update`
    : await tx.named('sso.providers.active')<Raw>`select ${columns(tx)} from org_identity_providers where org_id = ${tx.orgId} and state = 'active'`
  return rows[0] ? rowOf(rows[0]) : null
}

export interface SettingsChanges {
  enforced?: boolean
  jitEnabled?: boolean
  defaultRole?: 'editor' | 'viewer'
  groupRoles?: SsoGroupRole[]
  /** The whole map: `groups` is one of its names. */
  attributeMap?: SsoAttributeMap
  sessionMaxHours?: number
}

/** The settings of the active provider (M4); null when the provider is no longer active. */
export async function updateSettings(tx: OrgTx, id: string, c: SettingsChanges, at: Date): Promise<ProviderRow | null> {
  const rows = await tx.named('sso.providers.settings')<Raw>`
    update org_identity_providers set
      enforced = coalesce(${c.enforced ?? null}::boolean, enforced),
      jit_enabled = coalesce(${c.jitEnabled ?? null}::boolean, jit_enabled),
      default_role = coalesce(${c.defaultRole ?? null}, default_role),
      group_roles = coalesce(${c.groupRoles ?? null}::jsonb, group_roles),
      attribute_map = coalesce(${c.attributeMap ?? null}::jsonb, attribute_map),
      session_max_hours = coalesce(${c.sessionMaxHours ?? null}::int, session_max_hours),
      updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${id} and state = 'active'
    returning ${columns(tx)}`
  return rows[0] ? rowOf(rows[0]) : null
}

/** Whether the organisation has a verified domain (enforcement needs one). */
export async function hasVerifiedDomain(tx: OrgTx): Promise<boolean> {
  const rows = await tx.named('sso.domains.any_verified')<{ found: boolean }>`
    select exists (select 1 from org_domains where org_id = ${tx.orgId} and state = 'verified') as found`
  return rows[0]?.found === true
}

/** Holds the organisation's provider changes in one queue until the transaction ends (the count limit). */
export async function lockOrgProviders(tx: OrgTx): Promise<number> {
  await tx.named('sso.providers.lock')`select pg_advisory_xact_lock(hashtextextended(${`org_identity_providers:${tx.orgId}`}, 0))`
  const rows = await tx.named('sso.providers.count')<{ n: number }>`select count(*)::int as n from org_identity_providers where org_id = ${tx.orgId}`
  return rows[0]?.n ?? 0
}

export type NewProviderConnection =
  | { kind: 'oidc'; oidcIssuer: string; oidcClientId: string; oidcClientSecretEnc: Uint8Array; oidcClientSecretEndsOn: string | null }
  | { kind: 'saml'; samlIdpEntityId: string; samlSsoUrl: string; samlCertificates: StoredCertificate[] }

export type NewProvider = NewProviderConnection & {
  id: string
  displayName: string
  attributeMap: SsoAttributeMap
  jitEnabled: boolean
  defaultRole: 'editor' | 'viewer'
  groupRoles: SsoGroupRole[]
  sessionMaxHours: number
  createdBy: string
  createdAt: Date
}

export async function insertProvider(tx: OrgTx, p: NewProvider): Promise<ProviderRow> {
  const oidc = p.kind === 'oidc' ? p : null
  const saml = p.kind === 'saml' ? p : null
  const rows = await tx.named('sso.providers.insert')<Raw>`
    insert into org_identity_providers (id, org_id, kind, display_name, state, oidc_issuer, oidc_client_id, oidc_client_secret_enc, oidc_client_secret_ends_on, saml_idp_entity_id,
      saml_sso_url, saml_certificates, attribute_map, jit_enabled, default_role, group_roles, session_max_hours, created_by, created_at)
    values (${p.id}, ${tx.orgId}, ${p.kind}, ${p.displayName}, 'draft', ${oidc?.oidcIssuer ?? null}, ${oidc?.oidcClientId ?? null}, ${oidc?.oidcClientSecretEnc ?? null}::bytea, ${oidc?.oidcClientSecretEndsOn ?? null}::date,
      ${saml?.samlIdpEntityId ?? null}, ${saml?.samlSsoUrl ?? null}, ${saml ? saml.samlCertificates : null}::jsonb, ${p.attributeMap}::jsonb,
      ${p.jitEnabled}, ${p.defaultRole}, ${p.groupRoles}::jsonb, ${p.sessionMaxHours}, ${p.createdBy}, ${p.createdAt})
    returning ${columns(tx)}`
  return rowOf(rows[0] as Raw)
}

export interface ProviderChanges {
  displayName?: string
  oidcIssuer?: string
  oidcClientId?: string
  oidcClientSecretEnc?: Uint8Array
  /** Of the secret that this change gives, or of the newest one that is there. */
  oidcClientSecretEndsOn?: string | null
  samlIdpEntityId?: string
  samlSsoUrl?: string
  samlCertificates?: StoredCertificate[]
  attributeMap?: SsoAttributeMap
  jitEnabled?: boolean
  defaultRole?: 'editor' | 'viewer'
  groupRoles?: SsoGroupRole[]
  sessionMaxHours?: number
}

/**
 * Applies the changes; a new issuer, client id or secret (OIDC), or a new entity id, SSO URL or certificate list (SAML),
 * is a new configuration (`config_version` + 1) and makes a tested provider `draft` again. The caller refuses it for
 * the active provider, except a certificate list that keeps one of its certificates (a rotation), which leaves it
 * active. A new certificate list forgets the expiry warnings sent for the old one. A new secret of a provider that is not active takes the place of
 * the one before and of one that waits; the secret of the active one goes through `putNextSecret`.
 */
export async function updateProvider(tx: OrgTx, id: string, c: ProviderChanges, connection: boolean, at: Date): Promise<ProviderRow> {
  const isNew = c.oidcClientSecretEnc !== undefined
  // a new secret has the day that came with it, or none
  const endsOn = isNew ? (c.oidcClientSecretEndsOn ?? null) : c.oidcClientSecretEndsOn
  const rows = await tx.named('sso.providers.update')<Raw>`
    update org_identity_providers set
      display_name = coalesce(${c.displayName ?? null}, display_name),
      oidc_issuer = coalesce(${c.oidcIssuer ?? null}, oidc_issuer),
      oidc_client_id = coalesce(${c.oidcClientId ?? null}, oidc_client_id),
      oidc_client_secret_enc = coalesce(${c.oidcClientSecretEnc ?? null}::bytea, oidc_client_secret_enc),
      oidc_client_secret_ends_on = case when ${endsOn !== undefined} and (${isNew} or oidc_next_secret_enc is null) then ${endsOn ?? null}::date else oidc_client_secret_ends_on end,
      oidc_next_secret_ends_on = case when ${isNew} then null when ${endsOn !== undefined} and oidc_next_secret_enc is not null then ${endsOn ?? null}::date else oidc_next_secret_ends_on end,
      oidc_next_secret_enc = case when ${isNew} then null else oidc_next_secret_enc end,
      oidc_next_secret_at = case when ${isNew} then null else oidc_next_secret_at end,
      oidc_next_secret_refused_at = case when ${isNew} then null else oidc_next_secret_refused_at end,
      saml_idp_entity_id = coalesce(${c.samlIdpEntityId ?? null}, saml_idp_entity_id),
      saml_sso_url = coalesce(${c.samlSsoUrl ?? null}, saml_sso_url),
      saml_certificates = coalesce(${c.samlCertificates ?? null}::jsonb, saml_certificates),
      saml_certificate_warnings = case when ${c.samlCertificates !== undefined} then '{}'::jsonb else saml_certificate_warnings end,
      attribute_map = coalesce(${c.attributeMap ?? null}::jsonb, attribute_map),
      jit_enabled = coalesce(${c.jitEnabled ?? null}::boolean, jit_enabled),
      default_role = coalesce(${c.defaultRole ?? null}, default_role),
      group_roles = coalesce(${c.groupRoles ?? null}::jsonb, group_roles),
      session_max_hours = coalesce(${c.sessionMaxHours ?? null}::int, session_max_hours),
      config_version = config_version + ${connection ? 1 : 0},
      state = case when ${connection} and state = 'tested' then 'draft' else state end,
      tested_at = case when ${connection} and state <> 'active' then null else tested_at end,
      updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${id}
    returning ${columns(tx)}`
  return rowOf(rows[0] as Raw)
}

/** Gives the provider that is on its next client secret, in the place of another one that waits. Null: none waits any more. */
export async function putNextSecret(tx: OrgTx, id: string, next: { enc: Uint8Array; endsOn: string | null } | null, at: Date): Promise<ProviderRow> {
  const rows = await tx.named('sso.providers.next_secret')<Raw>`
    update org_identity_providers set oidc_next_secret_enc = ${next?.enc ?? null}::bytea, oidc_next_secret_ends_on = ${next?.endsOn ?? null}::date, oidc_next_secret_at = ${next && at},
      oidc_next_secret_refused_at = null, config_version = config_version + 1, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${id}
    returning ${columns(tx)}`
  return rowOf(rows[0] as Raw)
}

/** What the identity provider said to the next secret, given at `since`. False: another one waits by now, or somebody else was faster. */
export async function settleNextSecret(tx: OrgTx, id: string, since: Date, worked: boolean, at: Date): Promise<boolean> {
  const rows = worked
    ? await tx.named('sso.providers.next_secret_works')<{ id: string }>`
      update org_identity_providers set oidc_client_secret_enc = oidc_next_secret_enc, oidc_client_secret_ends_on = oidc_next_secret_ends_on, oidc_next_secret_enc = null,
        oidc_next_secret_ends_on = null, oidc_next_secret_at = null, oidc_next_secret_refused_at = null, updated_at = ${at}
      where org_id = ${tx.orgId} and id = ${id} and oidc_next_secret_at = ${since} returning id`
    : await tx.named('sso.providers.next_secret_refused')<{ id: string }>`
      update org_identity_providers set oidc_next_secret_refused_at = ${at}
      where org_id = ${tx.orgId} and id = ${id} and oidc_next_secret_at = ${since} returning id`
  return rows.length > 0
}

/** A test's outcome, shown for 10 minutes; a success of the current configuration makes a draft `tested`. */
export async function recordTest(tx: OrgTx, id: string, configVersion: number, result: TestResult, expiresAt: Date): Promise<ProviderRow | null> {
  const ok = result.outcome === 'succeeded'
  const rows = await tx.named('sso.providers.test')<Raw>`
    update org_identity_providers set
      last_test = ${result}::jsonb, last_test_expires_at = ${expiresAt},
      state = case when ${ok} and config_version = ${configVersion} and state = 'draft' then 'tested' else state end,
      tested_at = case when ${ok} and config_version = ${configVersion} then ${new Date(result.at)} else tested_at end
    where org_id = ${tx.orgId} and id = ${id}
    returning ${columns(tx)}`
  return rows[0] ? rowOf(rows[0]) : null
}

/** `tested` to `active`; a second active provider of the organisation fails the unique index (23505). */
export async function setState(tx: OrgTx, id: string, state: SsoProviderState, at: Date): Promise<ProviderRow> {
  const rows = await tx.named('sso.providers.set_state')<Raw>`
    update org_identity_providers set state = ${state}, enforced = case when ${state} = 'active' then enforced else false end, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${id}
    returning ${columns(tx)}`
  return rowOf(rows[0] as Raw)
}

/** Everybody whose address is in a verified domain: what they have open is checked again as soon as the transaction commits. */
export async function tellPeopleOfTheDomains(tx: OrgTx): Promise<void> {
  await tx.named('sso.providers.tell_people')`
    select pg_notify(${MEMBERSHIP_CHANGED_CHANNEL}, json_build_object('org_id', m.org_id::text, 'user_id', m.user_id::text)::text)
    from memberships m join users u on u.id = m.user_id
      join org_domains d on d.org_id = m.org_id and d.state = 'verified' and d.domain = rtrim(lower(substring(u.primary_email::text from '@([^@]+)$')), '.')::citext
    where m.org_id = ${tx.orgId}`
}

export async function deleteProvider(tx: OrgTx, id: string): Promise<boolean> {
  const rows = await tx.named('sso.providers.delete')<{ id: string }>`delete from org_identity_providers where org_id = ${tx.orgId} and id = ${id} returning id`
  return rows.length > 0
}

/** The organisation's providers (its deletion, PLT-04 `onOrgDeleted`). */
export async function deleteOrgProviders(tx: OrgTx): Promise<Array<Pick<ProviderRow, 'id' | 'kind' | 'state'>>> {
  return tx.named('sso.providers.delete_org')<Pick<ProviderRow, 'id' | 'kind' | 'state'>>`delete from org_identity_providers where org_id = ${tx.orgId} returning id, kind, state`
}

/** Clears the attributes of tests older than 10 minutes in the organisation. */
export async function clearExpiredTests(tx: OrgTx, now: Date): Promise<number> {
  const rows = await tx.named('sso.providers.clear_tests')<{ id: string }>`
    update org_identity_providers set last_test = null, last_test_expires_at = null
    where org_id = ${tx.orgId} and last_test_expires_at <= ${now} returning id`
  return rows.length
}

// ---- before the person is known: the system task sso.routing (ids only) ----

export interface ProviderRef {
  orgId: string
  providerId: string
}

/** The active provider of the organisation that verified `domain`, if any. */
export async function providerForDomain(db: Db, domain: string): Promise<ProviderRef | null> {
  const rows = await db.system(
    'sso.routing',
    (tx) => tx.sql<{ org_id: string; provider_id: string }>`
      select d.org_id, p.id as provider_id
      from org_domains d
      join org_identity_providers p on p.org_id = d.org_id and p.state = 'active'
      join organizations o on o.id = d.org_id and o.deleted_at is null
      where d.domain = ${domain}::citext and d.state = 'verified'`,
    { name: 'sso.routing.domain' },
  )
  const r = rows[0]
  return r ? { orgId: r.org_id, providerId: r.provider_id } : null
}

/**
 * The active provider of the organisation with this slug, if any (an unknown slug and no provider look the same). A slug that it had before
 * counts too: it stands in the tile of the company's own portal until somebody changes it there.
 */
export async function providerForSlug(db: Db, slug: string): Promise<ProviderRef | null> {
  const rows = await db.system(
    'sso.routing',
    (tx) => tx.sql<{ org_id: string; provider_id: string }>`
      select o.id as org_id, p.id as provider_id
      from organizations o
      join org_identity_providers p on p.org_id = o.id and p.state = 'active'
      where o.id = (select s.org_id from org_slugs s where s.slug = ${slug}) and o.deleted_at is null`,
    { name: 'sso.routing.slug' },
  )
  const r = rows[0]
  return r ? { orgId: r.org_id, providerId: r.provider_id } : null
}

/** Organisations with test attributes past their 10 minutes (`sso.cleanup`). */
export async function orgsWithExpiredTests(db: Db, now: Date): Promise<string[]> {
  const rows = await db.system(
    'sso.cleanup',
    (tx) => tx.sql<{ org_id: string }>`select distinct org_id from org_identity_providers where last_test_expires_at <= ${now} limit 1000`,
    { name: 'sso.cleanup.orgs' },
  )
  return rows.map((r) => r.org_id)
}

/** Whether a SAML provider with this id exists, in any state, in an organisation not deleted (its metadata route). */
export async function isSamlProvider(db: Db, providerId: string): Promise<boolean> {
  const rows = await db.system(
    'sso.routing',
    (tx) => tx.sql<{ id: string }>`
      select p.id from org_identity_providers p join organizations o on o.id = p.org_id and o.deleted_at is null
      where p.id = ${providerId} and p.kind = 'saml'`,
    { name: 'sso.routing.saml_metadata' },
  )
  return rows.length > 0
}
