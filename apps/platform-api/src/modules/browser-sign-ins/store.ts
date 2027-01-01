/**
 * SHW-9 (#2347): the rows of the sign-ins that hold for the whole organisation (migration `browser_sign_ins`).
 *
 * One change of the sign-ins of an environment after the other: `lockPlace` first, by its name and address, then the row.
 */
import type { OrgTx, SqlFragment, Tx } from '@nexgile/db'
import { BROWSER_SIGN_INS_LIMITS, type BrowserRenewProblem, type BrowserSignInEnd, type SHARED_ENVIRONMENT_KINDS } from '@nexgile/platform-client'
import { like } from '../../specs/demands/store.ts'
import { textArray } from '../directory/store.ts'
import { uuidArray } from '../storage/lifecycle.ts'

export type EnvironmentKind = (typeof SHARED_ENVIRONMENT_KINDS)[number]
/** An environment: both have to be the same. */
export interface Place {
  environment: string
  address: string
}

export interface SignInRow extends Place {
  id: string
  kind: EnvironmentKind
  sites: string[]
  state: Uint8Array | null
  account: string | null
  accountSealed: Uint8Array | null
  days: number
  savedBy: string | null
  savedAt: Date
  renewedAt: Date | null
  expiresAt: Date
  endedAt: Date | null
  endedBy: string | null
  endReason: BrowserSignInEnd | null
  turn: string | null
  turnUntil: Date | null
  turnWorkspace: string | null
  renewFails: number
  renewProblem: BrowserRenewProblem | null
  renewFailedAt: Date | null
  tied: boolean
  version: number
}

const columns = (tx: OrgTx) => tx.fragment`
  s.id, s.environment, s.address, s.kind, s.sites, s.state_encrypted as state, s.account, s.account_encrypted as "accountSealed", s.days, s.saved_by as "savedBy", s.saved_at as "savedAt",
  s.renewed_at as "renewedAt", s.expires_at as "expiresAt", s.ended_at as "endedAt", s.ended_by as "endedBy", s.end_reason as "endReason", s.turn, s.turn_until as "turnUntil",
  s.turn_workspace as "turnWorkspace", s.renew_fails as "renewFails", s.renew_problem as "renewProblem", s.renew_failed_at as "renewFailedAt", s.tied, s.version`

/** Two people who share for the same environment at once, or a runner that brings a new one meanwhile, hear of each other. */
export const lockPlace = (tx: OrgTx, { environment, address }: Place) =>
  tx.named('browser_sign_ins.lock')`select pg_advisory_xact_lock(hashtextextended(${`browser_sign_ins:${tx.orgId}:${environment}:${address}`}, 0))`

export async function signInAt(tx: OrgTx, { environment, address }: Place, lock: 'none' | 'change' = 'none'): Promise<SignInRow | null> {
  const [row] = await tx.named('browser_sign_ins.at')<SignInRow>`
    select ${columns(tx)} from browser_sign_ins s where s.org_id = ${tx.orgId} and s.environment = ${environment} and s.address = ${address} ${lock === 'change' ? tx.fragment`for no key update` : tx.fragment``}`
  return row ?? null
}

export async function findSignIn(tx: OrgTx, id: string, lock: 'none' | 'change' = 'none'): Promise<SignInRow | null> {
  const [row] = await tx.named('browser_sign_ins.find')<SignInRow>`
    select ${columns(tx)} from browser_sign_ins s where s.org_id = ${tx.orgId} and s.id = ${id} ${lock === 'change' ? tx.fragment`for no key update` : tx.fragment``}`
  return row ?? null
}

export async function countSignIns(tx: OrgTx): Promise<number> {
  const [row] = await tx.named('browser_sign_ins.count')<{ n: number }>`select count(*)::int as n from browser_sign_ins where org_id = ${tx.orgId}`
  return row?.n ?? 0
}

export interface Shared extends Place {
  id: string
  kind: EnvironmentKind
  sites: string[]
  state: Uint8Array
  account: string | null
  accountSealed: Uint8Array | null
  days: number
  by: string
  at: Date
  expiresAt: Date
}

/** Shared by a person: the first one of an environment, or in the place of what was there. */
export async function putSignIn(tx: OrgTx, s: Shared): Promise<void> {
  await tx.named('browser_sign_ins.put')`
    insert into browser_sign_ins (org_id, id, environment, address, kind, sites, state_encrypted, account, account_encrypted, days, saved_by, saved_at, expires_at, changed_at)
    values (${tx.orgId}, ${s.id}, ${s.environment}, ${s.address}, ${s.kind}, ${textArray(s.sites)}::text[], ${s.state}, ${s.account}, ${s.accountSealed}, ${s.days}, ${s.by}, ${s.at}, ${s.expiresAt}, ${s.at})
    on conflict (org_id, environment, address) do update set
      kind = excluded.kind, sites = excluded.sites, state_encrypted = excluded.state_encrypted, account = excluded.account, account_encrypted = excluded.account_encrypted,
      days = excluded.days, saved_by = excluded.saved_by, saved_at = excluded.saved_at, renewed_at = null, expires_at = excluded.expires_at, ended_at = null, ended_by = null, end_reason = null,
      turn = null, turn_until = null, turn_workspace = null, tied = false, renew_fails = 0, renew_problem = null, renew_failed_at = null, version = browser_sign_ins.version + 1, changed_at = excluded.changed_at`
}

/** It holds for nobody any more. Its cookies and its test account go now; the row stays so that people see why. */
export async function endSignIn(tx: OrgTx, id: string, { reason, by, at }: { reason: BrowserSignInEnd; by: string | null; at: Date }): Promise<boolean> {
  const rows = await tx.named('browser_sign_ins.end')<{ id: string }>`
    update browser_sign_ins set state_encrypted = null, account_encrypted = null, ended_at = ${at}, ended_by = ${by}, end_reason = ${reason}, turn = null, turn_until = null, turn_workspace = null,
      version = version + 1, changed_at = ${at}
    where org_id = ${tx.orgId} and id = ${id} and ended_at is null returning id`
  return rows.length > 0
}

/** Its cookies are of no use any more, and the next workspace that opens the environment signs in again. */
export async function takeCookiesOut(tx: OrgTx, id: string, at: Date, isAskedFor: boolean): Promise<void> {
  await tx.named('browser_sign_ins.out')`
    update browser_sign_ins set state_encrypted = null, turn = null, turn_until = null, turn_workspace = null,
      tied = tied and not ${isAskedFor}::boolean, renew_fails = case when ${isAskedFor}::boolean then 0 else renew_fails end, renew_problem = case when ${isAskedFor}::boolean then null else renew_problem end,
      renew_failed_at = case when ${isAskedFor}::boolean then null else renew_failed_at end, version = version + 1, changed_at = ${at}
    where org_id = ${tx.orgId} and id = ${id} and ended_at is null`
}

/** The environment takes it only from where it was made. */
export async function ties(tx: OrgTx, id: string): Promise<void> {
  await tx.named('browser_sign_ins.ties')`update browser_sign_ins set tied = true where org_id = ${tx.orgId} and id = ${id} and not tied`
}

export async function giveTurn(tx: OrgTx, id: string, { turn, until, workspaceId }: { turn: string; until: Date; workspaceId: string }): Promise<void> {
  await tx.named('browser_sign_ins.turn')`
    update browser_sign_ins set turn = ${turn}, turn_until = ${until}, turn_workspace = ${workspaceId} where org_id = ${tx.orgId} and id = ${id}`
}

export async function renewed(tx: OrgTx, id: string, { state, at, expiresAt }: { state: Uint8Array; at: Date; expiresAt: Date }): Promise<void> {
  await tx.named('browser_sign_ins.renewed')`
    update browser_sign_ins set state_encrypted = ${state}, renewed_at = ${at}, expires_at = ${expiresAt}, turn = null, turn_until = null, turn_workspace = null,
      renew_fails = 0, renew_problem = null, renew_failed_at = null, version = version + 1, changed_at = ${at}
    where org_id = ${tx.orgId} and id = ${id}`
}

export async function notRenewed(tx: OrgTx, id: string, why: BrowserRenewProblem, at: Date): Promise<void> {
  await tx.named('browser_sign_ins.not_renewed')`
    update browser_sign_ins set turn = null, turn_until = null, turn_workspace = null, renew_fails = least(renew_fails + 1, 1000), renew_problem = ${why}, renew_failed_at = ${at},
      version = version + 1, changed_at = ${at}
    where org_id = ${tx.orgId} and id = ${id}`
}

// ── offers ─────────────────────────────────────────────────────────────────

export interface OfferRow extends Place {
  id: string
  workspaceId: string
  workspaceName: string
  kind: EnvironmentKind
  sites: string[]
  state: Uint8Array
  accounts: string[]
  usual: string | null
  accountsSealed: Uint8Array
  expiresAt: Date
}

/** The last offer of a person takes the place of the one before for the same environment. */
export async function putOffer(tx: OrgTx, o: Omit<OfferRow, 'workspaceName'> & { userId: string }): Promise<void> {
  await tx.named('browser_sign_ins.offer_again')`
    delete from browser_sign_in_offers where org_id = ${tx.orgId} and user_id = ${o.userId} and environment = ${o.environment} and address = ${o.address}`
  await tx.named('browser_sign_ins.offer')`
    insert into browser_sign_in_offers (org_id, id, workspace_id, user_id, environment, address, kind, sites, state_encrypted, accounts, usual_account, accounts_encrypted, expires_at)
    values (${tx.orgId}, ${o.id}, ${o.workspaceId}, ${o.userId}, ${o.environment}, ${o.address}, ${o.kind}, ${textArray(o.sites)}::text[], ${o.state}, ${textArray(o.accounts)}::text[], ${o.usual}, ${o.accountsSealed}, ${o.expiresAt})`
}

/** Only for who made it. */
export async function findOffer(tx: OrgTx, id: string, userId: string, now: Date, lock: 'none' | 'change' = 'none'): Promise<OfferRow | null> {
  const [row] = await tx.named('browser_sign_ins.offer_find')<OfferRow>`
    select o.id, o.workspace_id as "workspaceId", w.name as "workspaceName", o.environment, o.address, o.kind, o.sites, o.state_encrypted as state, o.accounts, o.usual_account as usual,
      o.accounts_encrypted as "accountsSealed", o.expires_at as "expiresAt"
    from browser_sign_in_offers o join workspaces w on w.org_id = o.org_id and w.id = o.workspace_id
    where o.org_id = ${tx.orgId} and o.id = ${id} and o.user_id = ${userId} and o.expires_at > ${now} ${lock === 'change' ? tx.fragment`for update of o` : tx.fragment``}`
  return row ?? null
}

export const deleteOffer = (tx: OrgTx, id: string) => tx.named('browser_sign_ins.offer_delete')`delete from browser_sign_in_offers where org_id = ${tx.orgId} and id = ${id}`

// ── what is marked as production ───────────────────────────────────────────

/**
 * What a project file of a workspace marks as production now. `opened`: the address that a browser opens from this file: when the workspace marked its
 * host before and the file does not any more, somebody corrected the file, and the mark goes. Marks of other workspaces stay.
 */
export async function keepProduction(tx: OrgTx, workspaceId: string, places: readonly Place[], opened: string | null, at: Date): Promise<void> {
  if (opened) {
    await tx.named('browser_sign_ins.production_no_more')`
      delete from browser_production_places p where p.org_id = ${tx.orgId} and p.workspace_id = ${workspaceId} and ${hostIn(tx, tx.fragment`p.address`)} = ${new URL(opened).host}
        and not exists (select from unnest(${textArray(places.map((p) => p.environment))}::text[], ${textArray(places.map((p) => p.address))}::text[]) as n (environment, address) where n.environment = p.environment and n.address = p.address)`
  }
  if (places.length === 0) return
  await tx.named('browser_sign_ins.production')`
    insert into browser_production_places (org_id, workspace_id, environment, address, seen_at)
    select ${tx.orgId}, ${workspaceId}, p.environment, p.address, ${at} from unnest(${textArray(places.map((p) => p.environment))}::text[], ${textArray(places.map((p) => p.address))}::text[]) as p (environment, address)
    on conflict (org_id, workspace_id, environment, address) do update set seen_at = excluded.seen_at where browser_production_places.seen_at < excluded.seen_at - interval '1 hour'`
}

/** `https://shop.example:8443/a` is on `shop.example:8443`: a browser sends cookies by the host, whatever stands after it. */
const hostIn = (tx: OrgTx, address: SqlFragment) => tx.fragment`substring(${address} from '^https?://([^/]+)')`

/** Whether a project file of the organisation marks an address on the same host as production. */
export async function isProduction(tx: OrgTx, address: string): Promise<boolean> {
  const [row] = await tx.named('browser_sign_ins.is_production')<{ is: boolean }>`
    select exists (select from browser_production_places p where p.org_id = ${tx.orgId} and ${hostIn(tx, tx.fragment`p.address`)} = ${new URL(address).host}) as is`
  return row?.is ?? false
}

/** Those that hold for a host which is marked as production now. */
export async function nowProduction(tx: OrgTx, places: readonly Place[]): Promise<SignInRow[]> {
  if (places.length === 0) return []
  return [...(await tx.named('browser_sign_ins.now_production')<SignInRow>`
    select ${columns(tx)} from browser_sign_ins s where s.org_id = ${tx.orgId} and s.ended_at is null
      and ${hostIn(tx, tx.fragment`s.address`)} = any(${textArray(places.map((p) => new URL(p.address).host))}::text[])
    order by s.id for no key update`)]
}

// ── uses ───────────────────────────────────────────────────────────────────

export const used = (tx: OrgTx, { id, signInId, workspaceId, at }: { id: string; signInId: string; workspaceId: string; at: Date }) =>
  tx.named('browser_sign_ins.used')`insert into browser_sign_in_uses (org_id, id, sign_in_id, workspace_id, used_at) values (${tx.orgId}, ${id}, ${signInId}, ${workspaceId}, ${at})`

// ── for administrators ─────────────────────────────────────────────────────

export interface ListedSignIn extends Omit<SignInRow, 'state' | 'accountSealed'> {
  byName: string | null
  endedByName: string | null
  hasState: boolean
  lastAt: Date | null
  lastWorkspace: string | null
  lastWorkspaceName: string | null
  week: number
  workspaces: number
  rank: number
}

const matches = (tx: OrgTx, q: string | undefined): SqlFragment =>
  q ? tx.fragment`and (s.address ilike ${like(q)} or s.environment ilike ${like(q)} or s.account ilike ${like(q)})` : tx.fragment``

const listed = (tx: OrgTx) => tx.fragment`
  s.id, s.environment, s.address, s.kind, s.sites, s.account, s.days, s.saved_by as "savedBy", s.saved_at as "savedAt", s.renewed_at as "renewedAt", s.expires_at as "expiresAt", s.ended_at as "endedAt",
  s.ended_by as "endedBy", s.end_reason as "endReason", s.turn, s.turn_until as "turnUntil", s.turn_workspace as "turnWorkspace", s.renew_fails as "renewFails", s.renew_problem as "renewProblem",
  s.renew_failed_at as "renewFailedAt", s.version, s.state_encrypted is not null as "hasState", b.display_name as "byName", e.display_name as "endedByName",
  last.used_at as "lastAt", last.id as "lastWorkspace", last.name as "lastWorkspaceName", of_week.n as week, of_week.places as workspaces, (s.ended_at is not null)::int as rank
  from (select * from browser_sign_ins s where s.org_id = ${tx.orgId}`
const around = (tx: OrgTx, weekAgo: Date) => tx.fragment`
  left join users b on b.id = s.saved_by left join users e on e.id = s.ended_by
  left join lateral (
    select u.used_at, w.id, w.name from browser_sign_in_uses u left join workspaces w on w.org_id = u.org_id and w.id = u.workspace_id and w.state not in ('deleting', 'deleted')
    where u.org_id = s.org_id and u.sign_in_id = s.id order by u.used_at desc limit 1) last on true
  cross join lateral (
    select count(*)::int as n, count(distinct u.workspace_id)::int as places from browser_sign_in_uses u where u.org_id = s.org_id and u.sign_in_id = s.id and u.used_at > ${weekAgo}) of_week`

/** By address; those that ended come last. */
export async function listSignIns(
  tx: OrgTx,
  { q, limit, after, weekAgo }: { q?: string | undefined; limit: number; after: readonly [string, string, string] | null; weekAgo: Date },
): Promise<{ rows: ListedSignIn[]; total: number }> {
  const rows = await tx.named('browser_sign_ins.list')<ListedSignIn>`
    select ${listed(tx)} ${matches(tx, q)}
      ${after ? tx.fragment`and ((s.ended_at is not null)::int, s.address, s.id) > (${Number(after[0])}::int, ${after[1]}, ${after[2]}::uuid)` : tx.fragment``}
      order by (s.ended_at is not null)::int, s.address, s.id limit ${limit}) s ${around(tx, weekAgo)}
    order by rank, s.address, s.id`
  const [count] = await tx.named('browser_sign_ins.total')<{ n: number }>`select count(*)::int as n from browser_sign_ins s where s.org_id = ${tx.orgId} ${matches(tx, q)}`
  return { rows: [...rows], total: count?.n ?? 0 }
}

export async function listedSignIn(tx: OrgTx, id: string, weekAgo: Date): Promise<ListedSignIn | null> {
  const [row] = await tx.named('browser_sign_ins.listed')<ListedSignIn>`select ${listed(tx)} and s.id = ${id}) s ${around(tx, weekAgo)}`
  return row ?? null
}

export async function listProduction(tx: OrgTx, q: string | undefined, limit: number): Promise<{ rows: Place[]; total: number }> {
  const found = q ? tx.fragment`and (p.address ilike ${like(q)} or p.environment ilike ${like(q)})` : tx.fragment``
  const rows = await tx.named('browser_sign_ins.production_list')<Place & { total: number }>`
    select p.address, min(p.environment) as environment, count(*) over ()::int as total from browser_production_places p
    join workspaces w on w.org_id = p.org_id and w.id = p.workspace_id and w.state not in ('deleting', 'deleted')
    where p.org_id = ${tx.orgId} ${found} group by p.address order by p.address limit ${limit}`
  return { rows: rows.map(({ address, environment }) => ({ address, environment })), total: rows[0]?.total ?? 0 }
}

export interface UseRow {
  workspaceId: string | null
  name: string | null
  at: Date
  week: number
  times: number
}

export async function listUses(tx: OrgTx, signInId: string, { limit, after, weekAgo }: { limit: number; after: readonly [string, string] | null; weekAgo: Date }): Promise<{ rows: UseRow[]; total: number }> {
  const of = tx.fragment`
    select u.workspace_id, max(u.used_at) as at, count(*)::int as times, (count(*) filter (where u.used_at > ${weekAgo}))::int as week
    from browser_sign_in_uses u where u.org_id = ${tx.orgId} and u.sign_in_id = ${signInId} group by u.workspace_id`
  const rows = await tx.named('browser_sign_ins.uses')<UseRow>`
    select u.workspace_id as "workspaceId", w.name, u.at, u.week, u.times from (${of}) u
    left join workspaces w on w.org_id = ${tx.orgId} and w.id = u.workspace_id and w.state not in ('deleting', 'deleted')
    where true ${after ? tx.fragment`and (u.at, u.workspace_id) < (${after[0]}::timestamptz, ${after[1]}::uuid)` : tx.fragment``}
    order by u.at desc, u.workspace_id desc limit ${limit}`
  const [count] = await tx.named('browser_sign_ins.uses_total')<{ n: number }>`
    select count(distinct workspace_id)::int as n from browser_sign_in_uses where org_id = ${tx.orgId} and sign_in_id = ${signInId}`
  return { rows: [...rows], total: count?.n ?? 0 }
}

// ── for runners ────────────────────────────────────────────────────────────

/** Another word whenever something changed that a runner has to hear of. */
export async function versionOf(tx: OrgTx): Promise<string> {
  const [row] = await tx.named('browser_sign_ins.version')<{ n: number; at: string | null; versions: string | null }>`
    select count(*)::int as n, max(changed_at)::text as at, sum(version)::text as versions from browser_sign_ins where org_id = ${tx.orgId}`
  return row && row.n > 0 ? `${row.n}.${row.versions}.${Date.parse(row.at!)}` : '0'
}

/** Of these, the ones whose cookies are to go out of every browser. */
export async function endedOf(tx: OrgTx, ids: readonly string[]): Promise<string[]> {
  const rows = await tx.named('browser_sign_ins.ended_of')<{ id: string }>`
    select a.id::text as id from unnest(${uuidArray(ids)}::uuid[]) as a (id)
    where not exists (select from browser_sign_ins s where s.org_id = ${tx.orgId} and s.id = a.id and s.ended_at is null)`
  return rows.map((r) => r.id)
}

// ── what ends by itself ────────────────────────────────────────────────────

/** Their own sign-ins of a person who leaves: those that were not made with a test account. */
export async function ownOf(tx: OrgTx, userId: string): Promise<SignInRow[]> {
  return [...(await tx.named('browser_sign_ins.own_of')<SignInRow>`
    select ${columns(tx)} from browser_sign_ins s where s.org_id = ${tx.orgId} and s.saved_by = ${userId} and s.account is null and s.ended_at is null order by s.id for no key update`)]
}

export interface OverRow {
  orgId: string
  id: string
}

/** Across organisations: whose days are over and that no test account makes new. */
export async function daysOver(tx: Tx, now: Date, limit: number): Promise<OverRow[]> {
  return [...(await tx.named('browser_sign_ins.days_over')<OverRow>`
    select org_id as "orgId", id from browser_sign_ins where ended_at is null and expires_at <= ${now} and account is null order by expires_at limit ${limit}`)]
}

export async function sweep(tx: Tx, now: Date, limit: number): Promise<number> {
  const before = (days: number) => new Date(now.getTime() - days * 86_400_000)
  const offers = await tx.named('browser_sign_ins.sweep_offers')`
    delete from browser_sign_in_offers where (org_id, id) in (select org_id, id from browser_sign_in_offers where expires_at <= ${now} order by expires_at limit ${limit})`
  const uses = await tx.named('browser_sign_ins.sweep_uses')`
    delete from browser_sign_in_uses where (org_id, id) in (select org_id, id from browser_sign_in_uses where used_at < ${before(BROWSER_SIGN_INS_LIMITS.usesDays)} order by used_at limit ${limit})`
  const ended = await tx.named('browser_sign_ins.sweep_ended')`
    delete from browser_sign_ins where (org_id, id) in (select org_id, id from browser_sign_ins where ended_at < ${before(BROWSER_SIGN_INS_LIMITS.endedDays)} order by ended_at limit ${limit})`
  return Math.max(...[offers, uses, ended].map((rows) => rows.count ?? 0))
}
