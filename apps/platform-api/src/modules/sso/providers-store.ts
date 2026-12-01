/**
 * Every SQL statement of the organisation identity providers (PLT-18 M2): `org_identity_providers` in the organisation's
 * transaction, and the two lookups made before a person is known, as the system task `sso.routing` (SYSTEM_DB_USES.md):
 * which active provider an email's verified domain leads to, and which an organisation slug does. Both answer ids only;
 * the provider itself is then read in the organisation's `withOrg`. The hourly `sso.cleanup` lists the organisations
 * whose test attributes are past their 10 minutes (the system task `sso.cleanup`) and clears them in each `withOrg`.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { SsoAttributeMap, SsoProviderKind, SsoProviderState } from '@nexgile/platform-client'
import { bytes } from '../keys/crypto.ts'

export interface TestResult {
  at: string
  outcome: 'succeeded' | 'failed'
  reason: string | null
  attributes: Record<string, string>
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
  attributeMap: SsoAttributeMap
  jitEnabled: boolean
  defaultRole: 'editor' | 'viewer'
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
  attribute_map: SsoAttributeMap | string
  jit_enabled: boolean
  default_role: 'editor' | 'viewer'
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
  tx.fragment`id, org_id, kind, display_name, state, oidc_issuer, oidc_client_id, oidc_client_secret_enc, attribute_map, jit_enabled, default_role,
    enforced, session_max_hours, config_version, tested_at, last_test, last_test_expires_at, created_by, created_at, updated_at`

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
    attributeMap: json(r.attribute_map),
    jitEnabled: r.jit_enabled,
    defaultRole: r.default_role,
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

/** The organisation's active provider, if any. */
export async function activeProvider(tx: OrgTx): Promise<ProviderRow | null> {
  const rows = await tx.named('sso.providers.active')<Raw>`select ${columns(tx)} from org_identity_providers where org_id = ${tx.orgId} and state = 'active'`
  return rows[0] ? rowOf(rows[0]) : null
}

/** Holds the organisation's provider changes in one queue until the transaction ends (the count limit). */
export async function lockOrgProviders(tx: OrgTx): Promise<number> {
  await tx.named('sso.providers.lock')`select pg_advisory_xact_lock(hashtextextended(${`org_identity_providers:${tx.orgId}`}, 0))`
  const rows = await tx.named('sso.providers.count')<{ n: number }>`select count(*)::int as n from org_identity_providers where org_id = ${tx.orgId}`
  return rows[0]?.n ?? 0
}

export interface NewProvider {
  id: string
  displayName: string
  oidcIssuer: string
  oidcClientId: string
  oidcClientSecretEnc: Uint8Array
  attributeMap: SsoAttributeMap
  jitEnabled: boolean
  defaultRole: 'editor' | 'viewer'
  sessionMaxHours: number
  createdBy: string
  createdAt: Date
}

export async function insertProvider(tx: OrgTx, p: NewProvider): Promise<ProviderRow> {
  const rows = await tx.named('sso.providers.insert')<Raw>`
    insert into org_identity_providers (id, org_id, kind, display_name, state, oidc_issuer, oidc_client_id, oidc_client_secret_enc, attribute_map,
      jit_enabled, default_role, session_max_hours, created_by, created_at)
    values (${p.id}, ${tx.orgId}, 'oidc', ${p.displayName}, 'draft', ${p.oidcIssuer}, ${p.oidcClientId}, ${p.oidcClientSecretEnc}, ${p.attributeMap}::jsonb,
      ${p.jitEnabled}, ${p.defaultRole}, ${p.sessionMaxHours}, ${p.createdBy}, ${p.createdAt})
    returning ${columns(tx)}`
  return rowOf(rows[0] as Raw)
}

export interface ProviderChanges {
  displayName?: string
  oidcIssuer?: string
  oidcClientId?: string
  oidcClientSecretEnc?: Uint8Array
  attributeMap?: SsoAttributeMap
  jitEnabled?: boolean
  defaultRole?: 'editor' | 'viewer'
  sessionMaxHours?: number
}

/**
 * Applies the changes; a new issuer, client id or secret is a new configuration (`config_version` + 1) and makes a
 * tested provider `draft` again (the caller refuses it for the active one).
 */
export async function updateProvider(tx: OrgTx, id: string, c: ProviderChanges, connection: boolean, at: Date): Promise<ProviderRow> {
  const rows = await tx.named('sso.providers.update')<Raw>`
    update org_identity_providers set
      display_name = coalesce(${c.displayName ?? null}, display_name),
      oidc_issuer = coalesce(${c.oidcIssuer ?? null}, oidc_issuer),
      oidc_client_id = coalesce(${c.oidcClientId ?? null}, oidc_client_id),
      oidc_client_secret_enc = coalesce(${c.oidcClientSecretEnc ?? null}::bytea, oidc_client_secret_enc),
      attribute_map = coalesce(${c.attributeMap ?? null}::jsonb, attribute_map),
      jit_enabled = coalesce(${c.jitEnabled ?? null}::boolean, jit_enabled),
      default_role = coalesce(${c.defaultRole ?? null}, default_role),
      session_max_hours = coalesce(${c.sessionMaxHours ?? null}::int, session_max_hours),
      config_version = config_version + ${connection ? 1 : 0},
      state = case when ${connection} and state = 'tested' then 'draft' else state end,
      tested_at = case when ${connection} then null else tested_at end,
      updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${id}
    returning ${columns(tx)}`
  return rowOf(rows[0] as Raw)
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

/** The active provider of the organisation with this slug, if any (an unknown slug and no provider look the same). */
export async function providerForSlug(db: Db, slug: string): Promise<ProviderRef | null> {
  const rows = await db.system(
    'sso.routing',
    (tx) => tx.sql<{ org_id: string; provider_id: string }>`
      select o.id as org_id, p.id as provider_id
      from organizations o
      join org_identity_providers p on p.org_id = o.id and p.state = 'active'
      where o.slug = ${slug} and o.deleted_at is null`,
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
