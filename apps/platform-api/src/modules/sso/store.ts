/**
 * `org_domains` (PLT-18, migration 0032): an organisation's email domains, read and written in its `withOrg`. The
 * cross-organisation list of the daily re-check is in jobs.ts (the `sso.domains` system task).
 */
import type { OrgTx } from '@nexgile/db'
import type { SsoDomainState } from '@nexgile/platform-client'
import { bytes } from '../keys/crypto.ts'

export interface DomainRow {
  id: string
  orgId: string
  domain: string
  tokenHash: Uint8Array
  tokenEnc: Uint8Array
  state: SsoDomainState
  verifiedAt: Date | null
  lastCheckedAt: Date | null
  missingSince: Date | null
  missingChecks: number
  lapsedSince: Date | null
  /** Null once the owner who added it is deleted (OPS-07): the domain stays with the organisation. */
  createdBy: string | null
  createdAt: Date
}

interface Raw {
  id: string
  org_id: string
  domain: string
  token_hash: unknown
  token_enc: unknown
  state: SsoDomainState
  verified_at: Date | null
  last_checked_at: Date | null
  missing_since: Date | null
  missing_checks: number
  lapsed_since: Date | null
  created_by: string | null
  created_at: Date
}

const columns = (tx: OrgTx) =>
  tx.fragment`id, org_id, domain::text as domain, token_hash, token_enc, state, verified_at, last_checked_at, missing_since, missing_checks, lapsed_since, created_by, created_at`

const date = (d: Date | null) => (d ? new Date(d) : null)

function rowOf(r: Raw): DomainRow {
  return {
    id: r.id,
    orgId: r.org_id,
    domain: r.domain,
    tokenHash: bytes(r.token_hash),
    tokenEnc: bytes(r.token_enc),
    state: r.state,
    verifiedAt: date(r.verified_at),
    lastCheckedAt: date(r.last_checked_at),
    missingSince: date(r.missing_since),
    missingChecks: Number(r.missing_checks),
    lapsedSince: date(r.lapsed_since),
    createdBy: r.created_by,
    createdAt: new Date(r.created_at),
  }
}

export async function listDomains(tx: OrgTx): Promise<DomainRow[]> {
  const rows = await tx.named('sso.domains.list')<Raw>`
    select ${columns(tx)} from org_domains where org_id = ${tx.orgId} order by created_at, id`
  return rows.map(rowOf)
}

export async function getDomain(tx: OrgTx, id: string, opts: { lock?: boolean } = {}): Promise<DomainRow | null> {
  const rows = opts.lock
    ? await tx.named('sso.domains.get_lock')<Raw>`
        select ${columns(tx)} from org_domains where org_id = ${tx.orgId} and id = ${id} for update`
    : await tx.named('sso.domains.get')<Raw>`
        select ${columns(tx)} from org_domains where org_id = ${tx.orgId} and id = ${id}`
  return rows[0] ? rowOf(rows[0]) : null
}

/** Holds the organisation's domain changes in one queue until the transaction ends (the limit and duplicate checks). */
export async function lockOrgDomains(tx: OrgTx): Promise<void> {
  await tx.named('sso.domains.lock')`select pg_advisory_xact_lock(hashtextextended(${`org_domains:${tx.orgId}`}, 0))`
}

/** The organisation's domain count, and whether it already has `domain`. */
export async function domainCounts(tx: OrgTx, domain: string): Promise<{ n: number; same: number }> {
  const rows = await tx.named('sso.domains.count')<{ n: number; same: number }>`
    select count(*)::int as n, count(*) filter (where domain = ${domain}::citext)::int as same from org_domains where org_id = ${tx.orgId}`
  return rows[0] ?? { n: 0, same: 0 }
}

export async function insertDomain(
  tx: OrgTx,
  input: { id: string; domain: string; tokenHash: Uint8Array; tokenEnc: Uint8Array; createdBy: string; createdAt: Date },
): Promise<DomainRow> {
  const rows = await tx.named('sso.domains.insert')<Raw>`
    insert into org_domains (id, org_id, domain, token_hash, token_enc, state, created_by, created_at)
    values (${input.id}, ${tx.orgId}, ${input.domain}, ${input.tokenHash}, ${input.tokenEnc}, 'pending', ${input.createdBy}, ${input.createdAt})
    returning ${columns(tx)}`
  return rowOf(rows[0] as Raw)
}

/**
 * Sets `verified` (from `pending` or `lapsed`) and starts the record's history afresh. Throws the unique violation
 * (`23505`) when another organisation verified the domain first; the caller answers `domain_taken`.
 */
export async function markVerified(tx: OrgTx, id: string, at: Date): Promise<DomainRow | null> {
  const rows = await tx.named('sso.domains.verified')<Raw>`
    update org_domains set state = 'verified', verified_at = ${at}, last_checked_at = ${at}, missing_since = null, missing_checks = 0, lapsed_since = null
    where org_id = ${tx.orgId} and id = ${id}
    returning ${columns(tx)}`
  return rows[0] ? rowOf(rows[0]) : null
}

/** A verified domain's record is there: the missing streak ends. */
export async function recordFound(tx: OrgTx, id: string, at: Date): Promise<DomainRow | null> {
  const rows = await tx.named('sso.domains.found')<Raw>`
    update org_domains set last_checked_at = ${at}, missing_since = null, missing_checks = 0
    where org_id = ${tx.orgId} and id = ${id} and state = 'verified'
    returning ${columns(tx)}`
  return rows[0] ? rowOf(rows[0]) : null
}

/**
 * A verified domain's record is missing: one more missing day, unless the last check was on the same UTC day (a job
 * that ran twice counts once).
 */
export async function recordMissing(tx: OrgTx, id: string, at: Date): Promise<DomainRow | null> {
  const rows = await tx.named('sso.domains.missing')<Raw>`
    update org_domains set
      missing_checks = case
        when last_checked_at is not null and missing_checks > 0
          and (last_checked_at at time zone 'UTC')::date = (${at}::timestamptz at time zone 'UTC')::date then missing_checks
        else least(missing_checks + 1, 1000) end,
      missing_since = coalesce(missing_since, ${at}),
      last_checked_at = ${at}
    where org_id = ${tx.orgId} and id = ${id} and state = 'verified'
    returning ${columns(tx)}`
  return rows[0] ? rowOf(rows[0]) : null
}

export async function markLapsed(tx: OrgTx, id: string, at: Date): Promise<DomainRow | null> {
  const rows = await tx.named('sso.domains.lapsed')<Raw>`
    update org_domains set state = 'lapsed', lapsed_since = ${at}
    where org_id = ${tx.orgId} and id = ${id} and state = 'verified'
    returning ${columns(tx)}`
  return rows[0] ? rowOf(rows[0]) : null
}

export async function deleteDomain(tx: OrgTx, id: string): Promise<boolean> {
  const rows = await tx.named('sso.domains.delete')<{ id: string }>`delete from org_domains where org_id = ${tx.orgId} and id = ${id} returning id`
  return rows.length > 0
}

/** Every domain of the organisation, deleted (its `onOrgDeleted` hook): what was deleted. */
export async function deleteOrgDomains(tx: OrgTx): Promise<Array<Pick<DomainRow, 'id' | 'domain' | 'state'>>> {
  return tx.named('sso.domains.delete_org')<Pick<DomainRow, 'id' | 'domain' | 'state'>>`delete from org_domains where org_id = ${tx.orgId} returning id, domain::text as domain, state`
}

/** The organisation's owners, who are told when a domain lapses. */
export async function ownersOf(tx: OrgTx): Promise<string[]> {
  const rows = await tx.named('sso.owners')<{ user_id: string }>`select user_id from memberships where org_id = ${tx.orgId} and role = 'owner' order by user_id`
  return rows.map((r) => r.user_id)
}
