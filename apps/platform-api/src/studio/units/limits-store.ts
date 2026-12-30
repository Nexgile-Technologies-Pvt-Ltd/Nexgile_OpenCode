/** The shares of limits over several Runtimes, in the database (BLD-10; migration 0570_limits_of_units.sql says what the rows mean). limits.ts works them out. */
import { forNobody, type OrgTx } from '@nexgile/db'
import type { ShareRow } from './limits.ts'
import type { UnitId } from './store.ts'

/** Whoever changes a share waits for the others in the organisation, so that what is free is given once. */
export async function holdShares(tx: OrgTx): Promise<void> {
  await tx.named('studio.limits.lock')`select pg_advisory_xact_lock(hashtextextended(${`studio-limits:${tx.orgId}`}, 0))`
}

interface Stored extends Omit<ShareRow, 'id' | 'share' | 'target' | 'holds' | 'used' | 'wants'> {
  limitId: string
  runtimeId: string
  share: string
  target: string
  holds: string
  used: string
  wants: string
}

/** Every share of the organisation, whoever asks, by the limit. `ofRuntime`: only of the limits of which this Runtime has one. */
export async function sharesOf(tx: OrgTx, { ofRuntime = null }: { ofRuntime?: string | null } = {}): Promise<Map<string, ShareRow[]>> {
  const rows = await forNobody(tx, () => tx.named('studio.limits.shares')<Stored>`
    select limit_id as "limitId", runtime_id as "runtimeId", share::text, number, target::text, holds::text, used::text, wants::text, used_until as "usedUntil", told_at as "toldAt", leaves_at as "leavesAt"
    from studio_limit_shares where org_id = ${tx.orgId}
      ${ofRuntime === null ? tx.fragment`` : tx.fragment`and limit_id in (select limit_id from studio_limit_shares where org_id = ${tx.orgId} and runtime_id = ${ofRuntime})`}
    order by limit_id, runtime_id`)
  const all = new Map<string, ShareRow[]>()
  for (const { limitId, runtimeId, share, target, holds, used, wants, ...row } of rows) {
    const those = all.get(limitId) ?? []
    those.push({ ...row, id: runtimeId, share: Number(share), target: Number(target), holds: Number(holds), used: Number(used), wants: Number(wants) })
    all.set(limitId, those)
  }
  return all
}

export async function writeShares(tx: OrgTx, rows: ReadonlyArray<ShareRow & { limitId: string }>): Promise<void> {
  if (rows.length === 0) return
  const lines = rows.map(({ id, usedUntil, toldAt, leavesAt, limitId, ...row }) => ({ ...row, limitId, runtimeId: id, usedUntil: usedUntil?.toISOString() ?? null, toldAt: toldAt.toISOString(), leavesAt: leavesAt?.toISOString() ?? null }))
  await tx.named('studio.limits.write')`
    insert into studio_limit_shares (org_id, limit_id, runtime_id, share, number, target, holds, used, wants, used_until, told_at, leaves_at)
    select ${tx.orgId}, n."limitId", n."runtimeId", n.share, n.number, n.target, n.holds, n.used, n.wants, n."usedUntil", n."toldAt", n."leavesAt"
    from jsonb_to_recordset(${JSON.stringify(lines)}::text::jsonb) as n("limitId" text, "runtimeId" uuid, share bigint, number int, target bigint, holds bigint, used bigint, wants bigint, "usedUntil" timestamptz, "toldAt" timestamptz, "leavesAt" timestamptz)
    on conflict (org_id, limit_id, runtime_id) do update set share = excluded.share, number = excluded.number, target = excluded.target, holds = excluded.holds, used = excluded.used, wants = excluded.wants,
      used_until = excluded.used_until, told_at = excluded.told_at, leaves_at = excluded.leaves_at`
}

export async function dropShares(tx: OrgTx, gone: ReadonlyArray<{ limitId: string; runtimeId: string }>): Promise<void> {
  if (gone.length === 0) return
  await tx.named('studio.limits.drop')`
    delete from studio_limit_shares s using jsonb_to_recordset(${JSON.stringify(gone)}::text::jsonb) as n("limitId" text, "runtimeId" uuid)
    where s.org_id = ${tx.orgId} and s.limit_id = n."limitId" and s.runtime_id = n."runtimeId"`
}

export interface RuntimeOfLimits {
  id: string
  unitId: UnitId
  /** The packages that it runs. */
  active: string[]
  seenAt: Date | null
  /** It has said how its limits stand, so it goes by shares. */
  divides: boolean
}
/** The Runtimes that are connected. */
export async function runtimesOfLimits(tx: OrgTx): Promise<RuntimeOfLimits[]> {
  return forNobody(tx, () => tx.named('studio.limits.runtimes')<RuntimeOfLimits>`
    select id, unit_id as "unitId", last_seen_at as "seenAt", coalesce(said -> 'dividesLimits' = 'true', false) as divides, coalesce((select jsonb_agg(distinct active ->> 'package') from jsonb_path_query(said, '$.areas[*].active[*]') active), '[]') as active
    from studio_runtimes where org_id = ${tx.orgId} and public_key is not null and stands_for is null`)
}

/** Those that the reader sees. */
export const runtimeNames = (tx: OrgTx): Promise<Array<{ id: string; name: string }>> =>
  tx.named('studio.limits.runtime_names')<{ id: string; name: string }>`select id, name from studio_runtimes where org_id = ${tx.orgId} and stands_for is null order by lower(name), id`
/** The numbers that each Runtime keeps back, whoever asks. */
export async function keptBackBy(tx: OrgTx): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
  const rows = await forNobody(tx, () => tx.named('studio.limits.kept_back')<{ id: string; keepsBack: string[] }>`select id, to_jsonb(keeps_back) as "keepsBack" from studio_runtimes where org_id = ${tx.orgId} and cardinality(keeps_back) > 0`)
  return new Map(rows.map(({ id, keepsBack }) => [id, new Set(keepsBack)]))
}
