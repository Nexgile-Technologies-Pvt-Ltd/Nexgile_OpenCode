/** The named secrets of an area (TOL-1) beside their values, which stand with the other secrets (connections.ts): when each was used, and what the places say to a new one. */
import type { Json } from '../contracts/index.ts'
import { idOfKept, rowOfKept, rowOfNamed, rowOfNext } from '../secrets/named-keys.ts'
import { all, type AreaTx, sqlOf } from './internal.ts'

export interface NamedSecretRow {
  name: string
  usedAt: Date | null
  /** Of the new value that waits: so long the one that holds goes on after it. */
  keepHours: number | null
  looks: Json
  /** Where the value went when it was made out of the secret of one connection. It may go on to do so. */
  home: string | null
}

/** The last time that something read it. One that is not there any more is left out. */
export async function noteSecretUse(tx: AreaTx, name: string, at: Date): Promise<void> {
  await sqlOf(tx)`
    insert into named_secrets (area_id, name, used_at)
    select area_id, ${name}, ${at} from secrets where area_id = ${tx.area} and name = ${rowOfNamed(name)}
    on conflict (area_id, name) do update set used_at = greatest(named_secrets.used_at, excluded.used_at)`
}

export async function listNamedSecrets(tx: AreaTx, only: string | null = null): Promise<Map<string, NamedSecretRow>> {
  const rows = await sqlOf(tx)<Omit<NamedSecretRow, 'looks'> & { looks: string | null }>`
    select name, used_at as "usedAt", keep_hours as "keepHours", looks::text as looks, home from named_secrets where area_id = ${tx.area} and (${only}::text is null or name = ${only})`
  return new Map(rows.map((row) => [row.name, { ...row, looks: row.looks === null ? null : (JSON.parse(row.looks) as Json) }]))
}

/** `home`: the value was made out of the secret of the one connection that goes there. */
export async function setHomeOfSecret(tx: AreaTx, name: string, home: string | null): Promise<void> {
  await sqlOf(tx)`insert into named_secrets (area_id, name, home) values (${tx.area}, ${name}, ${home}) on conflict (area_id, name) do update set home = excluded.home`
}

/** What is known of the new value that waits. Both null: none does. */
export async function setNextOfSecret(tx: AreaTx, name: string, { keepHours, looks }: Pick<NamedSecretRow, 'keepHours' | 'looks'>): Promise<void> {
  const text = looks === null ? null : JSON.stringify(looks)
  await sqlOf(tx)`
    insert into named_secrets (area_id, name, keep_hours, looks) values (${tx.area}, ${name}, ${keepHours}, ${text}::text::jsonb)
    on conflict (area_id, name) do update set keep_hours = excluded.keep_hours, looks = excluded.looks`
}

/** The one before of a named secret that lies in a key service: that one has only the new value under this name. */
export async function putOldOfNamed(tx: AreaTx, name: string, { ciphertext, keyId, until }: { ciphertext: Uint8Array; keyId: string; until: Date }): Promise<void> {
  await sqlOf(tx)`
    update secrets set old_ciphertext = ${ciphertext}, old_key_id = ${keyId}, old_by = null, old_until = ${until} where area_id = ${tx.area} and name = ${rowOfNamed(name)}`
}

/** A key that a secret had before. It still opens what was locked with it. */
export interface KeptKeyRow {
  /** The number of the key. */
  id: string
  ciphertext: Uint8Array
  keyId: string
  by: string
  /** Since then it locks nothing any more. */
  at: Date
}
/** The newest first: most texts are from yesterday. */
export async function listKeptKeys(tx: AreaTx, name: string): Promise<KeptKeyRow[]> {
  const rows = all(await sqlOf(tx)<Omit<KeptKeyRow, 'id'> & { name: string }>`
    select name, ciphertext, key_id as "keyId", changed_by as by, changed_at as at from secrets where area_id = ${tx.area} and starts_with(name, ${rowOfKept(name, '')}) order by changed_at desc, name`)
  return rows.map(({ name: row, ciphertext, ...rest }) => ({ ...rest, id: idOfKept(row), ciphertext: new Uint8Array(ciphertext) }))
}

/** All that the database has of it. Whoever calls it knows that nothing uses it. */
export async function deleteNamedSecret(tx: AreaTx, name: string): Promise<void> {
  await sqlOf(tx)`delete from secrets where area_id = ${tx.area} and (name in (${rowOfNamed(name)}, ${rowOfNext(name)}) or starts_with(name, ${rowOfKept(name, '')}))`
  await sqlOf(tx)`delete from named_secrets where area_id = ${tx.area} and name = ${name}`
}
