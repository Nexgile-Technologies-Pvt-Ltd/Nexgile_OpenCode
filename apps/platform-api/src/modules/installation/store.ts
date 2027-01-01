/** What of an installation is kept in the database (CTL-10, migration 0794_org_outgoing.sql): what an administrator switched, and the last answer of the update service. */
import type { OrgTx, Tx } from '@nexgile/db'
import type { OutgoingKind } from '@nexgile/platform-client'
import type { NamedVersion } from './versions.ts'

export const INSTALLATION_CHANNEL = 'installation'

export interface Switched {
  kind: OutgoingKind
  isOn: boolean
  at: Date
  by: { id: string; name: string } | null
}

export async function readSwitched(tx: OrgTx): Promise<Switched[]> {
  const rows = await tx.named('installation.switched')<{ kind: OutgoingKind; is_on: boolean; changed_at: Date; user_id: string | null; name: string | null }>`
    select o.kind, o.is_on, o.changed_at, u.id as user_id, u.display_name as name from org_outgoing o left join users u on u.id = o.changed_by where o.org_id = ${tx.orgId}`
  return rows.map(({ kind, is_on, changed_at, user_id, name }) => ({ kind, isOn: is_on, at: new Date(changed_at), by: user_id === null ? null : { id: user_id, name: name ?? '' } }))
}

/** Of the one organisation that there is. Were there several, whoever switched last counts. */
export const readAllSwitched = async (tx: Tx): Promise<{ kind: string; isOn: boolean }[]> =>
  await tx.named('installation.all_switched')<{ kind: string; isOn: boolean }>`select distinct on (kind) kind, is_on as "isOn" from org_outgoing order by kind, changed_at desc`

/** Whether anything changed: the same twice writes once. Each copy of the platform hears of it with the commit. */
export async function writeSwitched(tx: OrgTx, kind: OutgoingKind, isOn: boolean, by: string, at: Date, atFirst: boolean): Promise<boolean> {
  await tx.named('installation.switch_lock')`select pg_advisory_xact_lock(hashtextextended(${`installation:${tx.orgId}`}, 0))`
  const [before] = await tx.named('installation.switch_before')<{ isOn: boolean }>`select is_on as "isOn" from org_outgoing where org_id = ${tx.orgId} and kind = ${kind}`
  if ((before?.isOn ?? atFirst) === isOn) return false
  await tx.named('installation.switch')`
    insert into org_outgoing (org_id, kind, is_on, changed_at, changed_by) values (${tx.orgId}, ${kind}, ${isOn}, ${at}, ${by})
    on conflict (org_id, kind) do update set is_on = excluded.is_on, changed_at = excluded.changed_at, changed_by = excluded.changed_by`
  await tx.named('installation.tell')`select pg_notify(${INSTALLATION_CHANNEL}, ${kind})`
  return true
}

export interface Look {
  at: Date
  isAnswered: boolean
  versions: unknown
}

export async function readLook(tx: OrgTx): Promise<Look | null> {
  const [row] = await tx.named('installation.look')<Look>`select asked_at as at, is_answered as "isAnswered", versions from org_update_looks where org_id = ${tx.orgId}`
  return row ? { ...row, at: new Date(row.at) } : null
}

/** What it named before stays when it does not answer now. */
export async function writeLook(tx: OrgTx, at: Date, versions: readonly NamedVersion[] | null): Promise<void> {
  await tx.named('installation.look_save')`
    insert into org_update_looks (org_id, asked_at, is_answered, versions) values (${tx.orgId}, ${at}, ${versions !== null}, ${JSON.stringify(versions ?? [])}::text::jsonb)
    on conflict (org_id) do update set asked_at = excluded.asked_at, is_answered = excluded.is_answered,
      versions = case when excluded.is_answered then excluded.versions else org_update_looks.versions end`
}

/** The changes of the database that are in it, and its PostgreSQL. */
export async function databaseNow(tx: OrgTx): Promise<{ major: number }> {
  const [row] = await tx.named('installation.database')<{ version: number }>`select current_setting('server_version_num')::int as version`
  return { major: Math.floor((row?.version ?? 0) / 10_000) }
}
