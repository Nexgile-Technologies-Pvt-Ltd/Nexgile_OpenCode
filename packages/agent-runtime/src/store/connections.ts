/** The connections of an area, and the encrypted access to them (GTW-7). A list never holds what is encrypted. */
import type { Json } from '../contracts/json.ts'
import { all, one, sqlOf, type AreaTx } from './internal.ts'

export interface ConnectionRow {
  name: string
  /** `http`, `mcp`, `sql`, `sharepoint`, `servicenow` or `model`. */
  kind: string
  /** The address and what else is no secret. */
  settings: { [name: string]: Json }
  /** A name among the secrets of the area. */
  secret: string | null
  /** It leads to a test system. What tries a draft reaches nothing else. */
  forTests: boolean
  pausedAt: Date | null
  changedBy: string
  changedAt: Date
}

/** Each person signs in to it with an account of their own (`sign_in: { person: ... }`), so it has no account that all calls share. */
export const isOfPeople = ({ settings: { sign_in } }: Pick<ConnectionRow, 'settings'>): boolean => typeof sign_in === 'object' && sign_in !== null && 'person' in sign_in

type RawConnection = Omit<ConnectionRow, 'settings'> & { settings: string }
const toConnection = (row: RawConnection): ConnectionRow => ({ ...row, settings: JSON.parse(row.settings) as ConnectionRow['settings'] })

/** Makes a connection or puts another in its place. */
export async function putConnection(tx: AreaTx, connection: { name: string; kind: string; settings: { [name: string]: Json }; secret?: string | null; forTests?: boolean; by: string; at: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into connections (area_id, name, kind, settings, secret, for_tests, changed_by, changed_at)
    values (${tx.area}, ${connection.name}, ${connection.kind}, ${JSON.stringify(connection.settings)}::text::jsonb, ${connection.secret ?? null}, ${connection.forTests ?? false}, ${connection.by}, ${connection.at})
    on conflict (area_id, name) do update set kind = excluded.kind, settings = excluded.settings, secret = excluded.secret, for_tests = excluded.for_tests, changed_by = excluded.changed_by, changed_at = excluded.changed_at`
}

export async function getConnection(tx: AreaTx, name: string): Promise<ConnectionRow | null> {
  const row = one(
    await sqlOf(tx)<RawConnection>`
      select name, kind, settings::text as settings, secret, for_tests as "forTests", paused_at as "pausedAt", changed_by as "changedBy", changed_at as "changedAt" from connections where area_id = ${tx.area} and name = ${name}`,
  )
  return row && toConnection(row)
}

export async function listConnections(tx: AreaTx): Promise<ConnectionRow[]> {
  const rows = await sqlOf(tx)<RawConnection>`
    select name, kind, settings::text as settings, secret, for_tests as "forTests", paused_at as "pausedAt", changed_by as "changedBy", changed_at as "changedAt" from connections where area_id = ${tx.area} order by name`
  return rows.map(toConnection)
}

export async function pauseConnection(tx: AreaTx, name: string, pausedAt: Date | null): Promise<boolean> {
  return (await sqlOf(tx)`update connections set paused_at = ${pausedAt} where area_id = ${tx.area} and name = ${name} returning name`).length > 0
}

export async function deleteConnection(tx: AreaTx, name: string): Promise<boolean> {
  return (await sqlOf(tx)`delete from connections where area_id = ${tx.area} and name = ${name} returning name`).length > 0
}

export type SecretSource = 'stored' | 'file' | 'environment' | 'vault' | 'aws' | 'azure'

export interface SecretSummary {
  name: string
  source: SecretSource
  /** Where it is: a path, a variable, an address of a key service. Null for `stored`. */
  reference: string | null
  /** The key that it is encrypted with; the key itself is never in this database. */
  keyId: string | null
  version: number
  changedBy: string
  changedAt: Date
}

export type NewSecret = { name: string; by: string; at: Date } & ({ source: 'stored'; ciphertext: Uint8Array; keyId: string } | { source: Exclude<SecretSource, 'stored'>; reference: string })

/** Keeps a secret, or its next version in its place. The answer is the version. */
export async function putSecret(tx: AreaTx, secret: NewSecret): Promise<number> {
  const stored = secret.source === 'stored' ? secret : null
  const reference = secret.source === 'stored' ? null : secret.reference
  const [row] = await sqlOf(tx)<{ version: number }>`
    insert into secrets (area_id, name, source, reference, ciphertext, key_id, changed_by, changed_at)
    values (${tx.area}, ${secret.name}, ${secret.source}, ${reference}, ${stored?.ciphertext ?? null}, ${stored?.keyId ?? null}, ${secret.by}, ${secret.at})
    on conflict (area_id, name) do update set source = excluded.source, reference = excluded.reference, ciphertext = excluded.ciphertext, key_id = excluded.key_id,
      version = secrets.version + 1, changed_by = excluded.changed_by, changed_at = excluded.changed_at
    returning version`
  return row!.version
}

/** A secret with its ciphertext, for the one connector that needs it now. */
export async function getSecret(tx: AreaTx, name: string): Promise<(SecretSummary & { ciphertext: Uint8Array | null }) | null> {
  const row = one(
    await sqlOf(tx)<SecretSummary & { ciphertext: Uint8Array | null }>`
      select name, source, reference, ciphertext, key_id as "keyId", version, changed_by as "changedBy", changed_at as "changedAt" from secrets where area_id = ${tx.area} and name = ${name}`,
  )
  return row && { ...row, ciphertext: row.ciphertext && new Uint8Array(row.ciphertext) }
}

export async function listSecrets(tx: AreaTx): Promise<SecretSummary[]> {
  return all(await sqlOf(tx)<SecretSummary>`
    select name, source, reference, key_id as "keyId", version, changed_by as "changedBy", changed_at as "changedAt" from secrets where area_id = ${tx.area} order by name`)
}

/** Deletes a secret that no connection and no trigger names. */
export async function deleteSecret(tx: AreaTx, name: string): Promise<boolean> {
  const rows = await sqlOf(tx)`
    delete from secrets where area_id = ${tx.area} and name = ${name}
      and not exists (select 1 from connections where area_id = ${tx.area} and secret = ${name}) and not exists (select 1 from triggers where area_id = ${tx.area} and secret = ${name}) returning name`
  return rows.length > 0
}

/** Deletes the value that the Runtime itself keeps, also while a connection needs it: an administrator takes back what somebody else may know. */
export async function deleteStoredSecret(tx: AreaTx, name: string): Promise<boolean> {
  return (await sqlOf(tx)`delete from secrets where area_id = ${tx.area} and name = ${name} and source = 'stored' returning name`).length > 0
}
