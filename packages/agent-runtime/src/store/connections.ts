/**
 * The connections of an area, and the encrypted access to them (GTW-7). A list never holds what is encrypted.
 *
 * Where a connection leads and where its secret lies stand in the settings of the program. The rows repeat it for people and for other tables.
 * Whoever may write into the database must not get a secret by naming another address or another place (#1503). So with `setConnections`
 * (`openStore`) a row only says that the connection is there, whether it is paused, and what the encrypted value of a stored secret is.
 */
import type { Json } from '../contracts/json.ts'
import { deleteConnectionProofs } from './connection-proofs.ts'
import { all, one, setByOf, sqlOf, type AreaTx } from './internal.ts'
import type { Store } from './open.ts'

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

/** What the settings say about a connection. */
export type SetConnection = Pick<ConnectionRow, 'kind' | 'settings' | 'secret' | 'forTests'>
/** Where the settings say that a secret lies. */
export type SetPlace = { source: 'stored' } | { source: Exclude<SecretSource, 'stored'>; reference: string }

export interface SetConnections {
  /** Null: the settings do not name it, so it is not there, whatever the database says. */
  connection(areaId: string, name: string): SetConnection | null
  secret(areaId: string, name: string): SetPlace | null
  /** A row says something else. While another version of the settings is rolled out this is normal for a moment. */
  onOther?(row: { area: string; what: 'connection' | 'secret'; name: string; changedAt: Date }): void
  /** Looks whether another copy of the program has changed the settings since they were read here. */
  look?(): Promise<void>
}

/** The transactions in which something stood otherwise than the settings say it. */
const others = new WeakSet<AreaTx>()
/**
 * Reads connections and secrets as they are set. Another copy of the program may have changed them a moment ago, with their rows, and this one looks at
 * the settings only every two seconds: when a row is not as they say, it looks now, and reads once more. `isNewer`: it did so. `read` changes nothing.
 */
export async function readAsSet<T>(store: Pick<Store, 'inArea'>, areaId: string, read: (tx: AreaTx) => Promise<T>, name: string): Promise<{ read: T; isNewer: boolean }> {
  let setBy: SetConnections | null = null
  const first = await store.inArea(areaId, async (tx) => {
    const got = await read(tx)
    if (others.has(tx)) setBy = setByOf(tx)
    return got
  }, name)
  const { look } = (setBy as SetConnections | null) ?? {}
  if (!look) return { read: first, isNewer: false }
  // the database that does not answer now is told to whoever reads next
  await look().catch(() => {})
  return { read: await store.inArea(areaId, read, name), isNewer: true }
}

/** The row with what the settings say in place of what it says itself. */
function asSet(tx: AreaTx, row: ConnectionRow): ConnectionRow | null {
  const setBy = setByOf(tx)
  if (!setBy) return row
  const set = setBy.connection(tx.area, row.name)
  const { kind, settings, secret, forTests } = row
  if (!set || !Bun.deepEquals({ kind, settings, secret, forTests }, { ...set })) {
    others.add(tx)
    setBy.onOther?.({ area: tx.area, what: 'connection', name: row.name, changedAt: row.changedAt })
  }
  return set && { ...row, ...set }
}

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
  const row = await connectionRow(tx, name)
  return row && asSet(tx, row)
}

export async function listConnections(tx: AreaTx): Promise<ConnectionRow[]> {
  return (await listConnectionRows(tx)).flatMap((row) => asSet(tx, row) ?? [])
}

async function connectionRow(tx: AreaTx, name: string): Promise<ConnectionRow | null> {
  const row = one(
    await sqlOf(tx)<RawConnection>`
      select name, kind, settings::text as settings, secret, for_tests as "forTests", paused_at as "pausedAt", changed_by as "changedBy", changed_at as "changedAt" from connections where area_id = ${tx.area} and name = ${name}`,
  )
  return row && toConnection(row)
}

/** What stands in the database, for whoever brings it to what the settings say. Nobody calls a system with it. */
export async function listConnectionRows(tx: AreaTx): Promise<ConnectionRow[]> {
  const rows = await sqlOf(tx)<RawConnection>`
    select name, kind, settings::text as settings, secret, for_tests as "forTests", paused_at as "pausedAt", changed_by as "changedBy", changed_at as "changedAt" from connections where area_id = ${tx.area} order by name`
  return rows.map(toConnection)
}

export async function pauseConnection(tx: AreaTx, name: string, pausedAt: Date | null): Promise<boolean> {
  return (await sqlOf(tx)`update connections set paused_at = ${pausedAt} where area_id = ${tx.area} and name = ${name} returning name`).length > 0
}

export async function deleteConnection(tx: AreaTx, name: string): Promise<boolean> {
  await deleteConnectionProofs(tx, name)
  return (await sqlOf(tx)`delete from connections where area_id = ${tx.area} and name = ${name} returning name`).length > 0
}

/** `named`: it is one of the area's named secrets, and `reference` says which (named-secrets.ts). */
export type SecretSource = 'stored' | 'file' | 'environment' | 'vault' | 'aws' | 'azure' | 'google' | 'named'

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
  /** Only of a stored one: when it ends, as far as somebody has said so. */
  endsAt: Date | null
  /** Until then the one before holds too. After that it may still be here for up to an hour, and nobody uses it. */
  oldUntil: Date | null
}

/** `oldUntil`: the stored value that is there now may be used until then too. The one from before that goes. */
export type NewSecret = { name: string; by: string; at: Date } & ({ source: 'stored'; ciphertext: Uint8Array; keyId: string; endsAt?: Date | null; oldUntil?: Date | null } | { source: Exclude<SecretSource, 'stored'>; reference: string })

/** Keeps a secret, or its next version in its place. The answer is the version. */
export async function putSecret(tx: AreaTx, secret: NewSecret): Promise<number> {
  const stored = secret.source === 'stored' ? secret : null
  const reference = secret.source === 'stored' ? null : secret.reference
  const oldUntil = stored?.oldUntil ?? null
  const [row] = await sqlOf(tx)<{ version: number }>`
    insert into secrets (area_id, name, source, reference, ciphertext, key_id, changed_by, changed_at, ends_at)
    values (${tx.area}, ${secret.name}, ${secret.source}, ${reference}, ${stored?.ciphertext ?? null}, ${stored?.keyId ?? null}, ${secret.by}, ${secret.at}, ${stored?.endsAt ?? null})
    on conflict (area_id, name) do update set source = excluded.source, reference = excluded.reference, ciphertext = excluded.ciphertext, key_id = excluded.key_id,
      version = secrets.version + 1, changed_by = excluded.changed_by, changed_at = excluded.changed_at, ends_at = excluded.ends_at,
      old_ciphertext = case when ${oldUntil}::timestamptz is not null then secrets.ciphertext end,
      old_key_id = case when ${oldUntil}::timestamptz is not null then secrets.key_id end,
      old_by = case when ${oldUntil}::timestamptz is not null and secrets.ciphertext is not null then secrets.changed_by end,
      old_until = case when secrets.ciphertext is not null then ${oldUntil}::timestamptz end
    returning version`
  return row!.version
}

/** `old`: the one before, as long as it is here. `by`: who has given it. Null: nobody wrote that down. */
export type SecretRow = SecretSummary & { ciphertext: Uint8Array | null; old: { ciphertext: Uint8Array; keyId: string; by: string | null } | null }

/** A secret with its ciphertext, for the one connector that needs it now. */
export async function getSecret(tx: AreaTx, name: string): Promise<SecretRow | null> {
  const [row, setBy] = [await getSecretRow(tx, name), setByOf(tx)]
  if (!setBy) return row
  const place = setBy.secret(tx.area, name)
  if (!row) {
    if (place) others.add(tx)
    return null
  }
  if (place?.source === row.source && (place.source === 'stored' || place.reference === row.reference)) return row
  others.add(tx)
  setBy.onOther?.({ area: tx.area, what: 'secret', name, changedAt: row.changedAt })
  // a value that was never stored here is not there yet
  return place && place.source !== 'stored' ? { ...row, ...place, ciphertext: null, keyId: null, endsAt: null, oldUntil: null, old: null } : null
}

/** What stands in the database, for whoever brings it to what the settings say. */
export async function getSecretRow(tx: AreaTx, name: string): Promise<SecretRow | null> {
  const row = one(
    await sqlOf(tx)<SecretSummary & { ciphertext: Uint8Array | null; oldCiphertext: Uint8Array | null; oldKeyId: string | null; oldBy: string | null }>`
      select name, source, reference, ciphertext, key_id as "keyId", version, changed_by as "changedBy", changed_at as "changedAt", ends_at as "endsAt",
        old_until as "oldUntil", old_ciphertext as "oldCiphertext", old_key_id as "oldKeyId", old_by as "oldBy" from secrets where area_id = ${tx.area} and name = ${name}`,
  )
  if (!row) return null
  const { oldCiphertext, oldKeyId, oldBy, ...secret } = row
  return { ...secret, ciphertext: row.ciphertext && new Uint8Array(row.ciphertext), old: oldCiphertext && oldKeyId !== null ? { ciphertext: new Uint8Array(oldCiphertext), keyId: oldKeyId, by: oldBy } : null }
}

export async function listSecrets(tx: AreaTx): Promise<SecretSummary[]> {
  return all(await sqlOf(tx)<SecretSummary>`
    select name, source, reference, key_id as "keyId", version, changed_by as "changedBy", changed_at as "changedAt", ends_at as "endsAt", old_until as "oldUntil"
    from secrets where area_id = ${tx.area} order by name`)
}

/** Another end of a stored secret, and of the one before when there is one. Null: nobody knows an end, or the one before goes now. False: nothing is another one than before. */
export async function setSecretEnds(tx: AreaTx, name: string, { endsAt, oldUntil }: { endsAt: Date | null; oldUntil: Date | null }, was?: Date | null): Promise<boolean> {
  const rows = await sqlOf(tx)`
    update secrets set ends_at = ${endsAt}::timestamptz, old_until = case when old_until is not null then ${oldUntil}::timestamptz end,
      old_ciphertext = case when ${oldUntil}::timestamptz is not null then old_ciphertext end, old_key_id = case when ${oldUntil}::timestamptz is not null then old_key_id end,
      old_by = case when ${oldUntil}::timestamptz is not null then old_by end
    where area_id = ${tx.area} and name = ${name} and source = 'stored' and (${was === undefined}::boolean or ends_at is not distinct from ${was ?? null}::timestamptz)
      and (ends_at is distinct from ${endsAt}::timestamptz or (old_until is not null and old_until is distinct from ${oldUntil}::timestamptz)) returning name`
  return rows.length > 0
}

/** Deletes the one before of this secret, or of each one where its time is over. The answer names those that had one. */
export async function deleteOldSecrets(tx: AreaTx, which: { name: string } | { until: Date }): Promise<string[]> {
  const [name, until] = 'name' in which ? [which.name, null] : [null, which.until]
  const rows = await sqlOf(tx)<{ name: string }>`
    update secrets set old_ciphertext = null, old_key_id = null, old_by = null, old_until = null
    where area_id = ${tx.area} and old_until is not null and (name = ${name}::text or old_until <= ${until}::timestamptz) returning name`
  return rows.map((row) => row.name).sort()
}

/** Whether a secret of the area has one before it whose time is over. */
export async function hasOldSecrets(tx: AreaTx, until: Date): Promise<boolean> {
  return (await sqlOf(tx)`select 1 from secrets where area_id = ${tx.area} and old_until <= ${until} limit 1`).length > 0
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
