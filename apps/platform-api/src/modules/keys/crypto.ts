/**
 * Envelope encryption with per-organisation data keys (PLT-09 step 3).
 *
 * An organisation's data key (DEK, 32 random bytes) is created on first use and stored in `org_keys`, wrapped by the
 * key provider with `org-key:<orgId>:<version>`. A value is encrypted with the organisation's current DEK (AES-256-GCM,
 * random IV) and associated data `<label>:<orgId>:<id>:<keyVersion>` (`secret:<orgId>:<secretId>:<keyVersion>` for a
 * secret), so a ciphertext copied to another row or organisation fails to decrypt.
 *
 * - The current version is the highest one not retired, read (`for share`) in the caller's transaction on every
 *   write: a write racing `keys.ts rotate-org` either sees the new version or holds the old row until it commits, and
 *   the rotation's retire statement waits for it before its last re-encryption pass.
 * - Unwrapped DEKs are cached for `PLATFORM_DEK_CACHE_SECONDS` (at most 5 minutes) by organisation and version, at
 *   most `DEK_CACHE_MAX_ENTRIES` of them. `rotate-org` sends `org_key_rotated` with the organisation id
 *   (`Db.notify`); every instance listening (`subscribeRotations`) drops that organisation's keys, and a reconnect of
 *   the listener drops them all.
 * - An organisation can have a key of its own (CTL-9): its data keys are then wrapped with that one first. They are fetched again before their time is over,
 *   beside the work, and while its key service does not answer they are used for `OWN_KEY_STALE_MS` at most. When it says no, they are dropped at once.
 * - A failure to open a key or value throws `KeyUnavailableError` and logs `secret_decrypt_failed` with the
 *   organisation, the row id and the key version: never the value, the ciphertext or a key.
 *
 * `encryptForOrg` and `decryptForOrg` are the API of later issues that store encrypted columns (PLT-05 user tokens,
 * PLT-06 access tokens, PLT-18): give each kind of column its own label.
 */
import { randomBytes } from 'node:crypto'
import type { Db, OrgTx } from '@nexgile/db'
import type { Logger } from '../../observability/logger.ts'
import type { Counter } from '../../observability/metrics.ts'
import { AEAD_KEY_BYTES, aeadOpen, aeadSeal } from './aead.ts'
import { type CustomersKeys, isKeyUnavailable, KeyUnavailableError, type KeyProvider, type WrappedKey } from './provider.ts'

export { KeyUnavailableError, isKeyUnavailable } from './provider.ts'

/** The `Db.notify` channel of `rotate-org`; the payload is the organisation id. */
export const ORG_KEY_ROTATED = 'org_key_rotated'

/** Most DEKs kept in memory; the oldest entry goes first when it is full. */
export const DEK_CACHE_MAX_ENTRIES = 10_000

/** So old is a data key under the customer's own key at most, while that key does not answer. Never longer than that after it was last opened. */
export const OWN_KEY_STALE_MS = 10 * 60_000
/** With this part of its time gone it is fetched again beside the work. */
const AGAIN_AFTER = 0.8

/** An encrypted value as stored: ciphertext, IV and tag, and the organisation key version that encrypted it. */
export interface EncryptedValue {
  ciphertext: Uint8Array
  iv: Uint8Array
  tag: Uint8Array
  keyVersion: number
}

/** What a value is (its column) and which row it belongs to; both go into the associated data. */
export interface ValueContext {
  /** Lower-case kind of value, such as `secret` or `workspace-key`. */
  label: string
  /** The row's id (more parts joined with `:` when one id is not enough). */
  id: string
}

const LABEL = /^[a-z][a-z0-9-]{0,39}$/

export function orgKeyAad(orgId: string, version: number): string {
  return `org-key:${orgId}:${version}`
}

export function valueAad(orgId: string, ctx: ValueContext, keyVersion: number): string {
  if (!LABEL.test(ctx.label)) throw new TypeError(`encryptForOrg: label must be lower case letters, digits or -: ${JSON.stringify(ctx.label)}`)
  return `${ctx.label}:${orgId}:${ctx.id}:${keyVersion}`
}

/** Bun SQL answers `bytea` as a Buffer; tests may pass plain arrays. */
export function bytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  if (Array.isArray(value)) return new Uint8Array(value as number[])
  throw new TypeError('expected bytes')
}

interface OrgKeyRow {
  version: number
  kek_id: string
  wrapped: Uint8Array
  iv: Uint8Array
  tag: Uint8Array
  customer_key_id: string | null
}

/** One data key in memory. `own`: it lies under a customer's key, and this is what that key opens. */
interface Cached {
  dek: Uint8Array
  openedAt: number
  expiresAt: number
  own: OwnKey | null
  isAsked?: boolean
}
interface OwnKey {
  keyId: string
  packed: Uint8Array
}

export interface OrgKeyringOptions {
  provider: KeyProvider
  /** Without it a data key under a customer's key does not open. */
  customers?: CustomersKeys
  /** PLATFORM_DEK_CACHE_SECONDS; 0 keeps nothing. */
  cacheSeconds: number
  now?: () => number
  maxEntries?: number
  logger?: Logger
  /** `secrets_decrypt_total{outcome}`. */
  decryptCounter?: Counter
}

/** The organisation data keys of one process: creation, the current version, the cache. */
export class OrgKeyring {
  readonly provider: KeyProvider
  readonly customers: CustomersKeys | undefined
  private readonly cache = new Map<string, Cached>()
  /** Data keys that a customer's key service still owes, after those who asked for them had to go on. */
  private readonly late = new Map<string, object>()
  private readonly cacheMs: number
  private readonly now: () => number
  private readonly maxEntries: number
  private readonly logger: Logger | undefined
  private readonly decryptCounter: Counter | undefined
  /** DEK unwraps done (cache misses), for tests. */
  unwraps = 0

  constructor(options: OrgKeyringOptions) {
    this.provider = options.provider
    this.customers = options.customers
    this.cacheMs = Math.max(0, options.cacheSeconds) * 1000
    this.now = options.now ?? Date.now
    this.maxEntries = options.maxEntries ?? DEK_CACHE_MAX_ENTRIES
    this.logger = options.logger
    this.decryptCounter = options.decryptCounter
  }

  get cacheSize(): number {
    return this.cache.size
  }

  /** Drops the cached keys of one organisation (on `org_key_rotated`). */
  drop(orgId: string): void {
    const prefix = `${orgId}:`
    for (const kept of [this.cache, this.late]) for (const key of [...kept.keys()]) if (key.startsWith(prefix)) kept.delete(key)
    this.customers?.forget(orgId)
  }

  clear(): void {
    this.customers?.forgetAll()
    this.cache.clear()
    this.late.clear()
  }

  /** Listens for `org_key_rotated` on `db`; a (re)subscription drops every cached key (a notification may be lost). */
  subscribeRotations(db: Db): Promise<{ unlisten(): Promise<void> }> {
    return db.listen(ORG_KEY_ROTATED, (orgId) => this.drop(orgId.trim().toLowerCase()), { onListen: () => this.clear() })
  }

  /** The current data key of the transaction's organisation, created when it has none. */
  async current(tx: OrgTx): Promise<{ version: number; dek: Uint8Array }> {
    let row = await this.currentRow(tx)
    if (!row) row = await this.create(tx)
    return { version: row.version, dek: await this.open(tx, row) }
  }

  /** The data key `version` of the transaction's organisation. */
  async version(tx: OrgTx, version: number): Promise<Uint8Array> {
    const cached = this.cached(tx.orgId, version)
    if (cached) return cached
    const rows = await tx.named('keys.org_key_get')<OrgKeyRow>`
      select version, kek_id, wrapped, iv, tag, customer_key_id from org_keys where org_id = ${tx.orgId} and version = ${version}`
    const row = rows[0]
    if (!row) throw new KeyUnavailableError('missing_key')
    return this.open(tx, row)
  }

  /** Encrypts `plaintext` for the transaction's organisation under its current key. */
  async encrypt(tx: OrgTx, ctx: ValueContext, plaintext: Uint8Array): Promise<EncryptedValue> {
    const { version, dek } = await this.current(tx)
    return { ...aeadSeal(dek, plaintext, valueAad(tx.orgId, ctx, version)), keyVersion: version }
  }

  /**
   * Decrypts a value of the transaction's organisation. Throws `KeyUnavailableError` (and logs
   * `secret_decrypt_failed`) when its key is missing or not configured, or authentication fails.
   */
  async decrypt(tx: OrgTx, ctx: ValueContext, value: EncryptedValue): Promise<Uint8Array> {
    try {
      const dek = await this.version(tx, value.keyVersion)
      let plaintext: Uint8Array
      try {
        plaintext = aeadOpen(dek, value, valueAad(tx.orgId, ctx, value.keyVersion))
      } catch {
        throw new KeyUnavailableError('decrypt_failed')
      }
      this.decryptCounter?.inc({ outcome: 'success' })
      return plaintext
    } catch (err) {
      if (!isKeyUnavailable(err)) throw err
      this.decryptCounter?.inc({ outcome: 'failure' })
      this.logger?.error('A secret or key failed to decrypt', {
        event: 'secret_decrypt_failed',
        org_id: tx.orgId,
        ...(ctx.label === 'secret' ? { secret_id: ctx.id } : { label: ctx.label, row_id: ctx.id }),
        key_version: value.keyVersion,
        reason: err.reason,
        ...(err.kekId ? { kek_id: err.kekId } : {}),
      })
      throw err
    }
  }

  private async currentRow(tx: OrgTx): Promise<OrgKeyRow | undefined> {
    const rows = await tx.named('keys.org_key_current')<OrgKeyRow>`
      select version, kek_id, wrapped, iv, tag, customer_key_id from org_keys
      where org_id = ${tx.orgId} and retired_at is null order by version desc limit 1 for share`
    return rows[0]
  }

  /** Version 1 (or the next one) of the organisation's key. Two creators at once: one inserts, both read it. */
  private async create(tx: OrgTx): Promise<OrgKeyRow> {
    const [next] = await tx.named('keys.org_key_next')<{ version: number }>`
      select coalesce(max(version), 0) + 1 as version from org_keys where org_id = ${tx.orgId}`
    const version = Number(next?.version ?? 1)
    const dek = new Uint8Array(randomBytes(AEAD_KEY_BYTES))
    const { wrapped, customerKeyId } = await this.wrapNew(tx, version, dek)
    await tx.named('keys.org_key_create')`
      insert into org_keys (org_id, version, kek_id, wrapped, iv, tag, customer_key_id, created_at)
      values (${tx.orgId}, ${version}, ${wrapped.kekId}, ${wrapped.ciphertext}, ${wrapped.iv}, ${wrapped.tag}, ${customerKeyId}, ${new Date(this.now())})
      on conflict do nothing`
    const row = await this.currentRow(tx)
    if (!row) throw new Error('The organisation key could not be created')
    return row
  }

  /** Wraps a data key as the organisation wants it now: under its own key if it has one in use, and under the platform's. */
  async wrapNew(tx: OrgTx, version: number, dek: Uint8Array, customerKeyId?: string | null): Promise<{ wrapped: WrappedKey; customerKeyId: string | null }> {
    const keyId = customerKeyId === undefined ? ((await this.customers?.forNew(tx)) ?? null) : customerKeyId
    const aad = orgKeyAad(tx.orgId, version)
    const inner = keyId === null ? dek : await this.own().wrap(tx, keyId, dek, aad)
    return { wrapped: await this.provider.wrap(inner, aad), customerKeyId: keyId }
  }

  private own(): CustomersKeys {
    if (!this.customers) throw new KeyUnavailableError('own_key_no_answer')
    return this.customers
  }

  /** Opens a row without the cache. `packed`: what the customer's key opens. `onAway`: it did not answer, or not in time. */
  async openRow(tx: OrgTx, row: OrgKeyRow, onAway?: (own: OwnKey) => void): Promise<{ dek: Uint8Array; own: Cached['own'] }> {
    const aad = orgKeyAad(tx.orgId, Number(row.version))
    const opened = await this.provider.unwrap({ kekId: row.kek_id, ciphertext: bytes(row.wrapped), iv: bytes(row.iv), tag: bytes(row.tag) }, aad)
    if (row.customer_key_id === null) return { dek: opened, own: null }
    const own = { keyId: row.customer_key_id, packed: opened }
    try {
      return { dek: await this.own().unwrap(tx, own.keyId, opened, aad), own }
    } catch (err) {
      if (isKeyUnavailable(err) && err.reason === 'own_key_no_answer') onAway?.(own)
      throw err
    }
  }

  /** Whoever asks with a connection to the database waits for a moment only (`HOLDS_MOST_MS`). What the key service brings after that is there for the next one. */
  private fetchLate(orgId: string, version: number, own: OwnKey): void {
    const key = `${orgId}:${version}`
    if (this.late.has(key)) return
    const mine = {}
    this.late.set(key, mine)
    void this.own()
      .unwrap(orgId, own.keyId, own.packed, orgKeyAad(orgId, version))
      // dropped meanwhile: as in `again`
      .then((dek) => { if (this.late.get(key) === mine) this.keep(key, dek, own) })
      .catch((err: unknown) => { if (isKeyUnavailable(err) && err.reason === 'own_key_refused') this.drop(orgId) })
      .finally(() => { if (this.late.get(key) === mine) this.late.delete(key) })
  }

  /** Fetches a data key under a customer's key again, without a transaction and without anybody who waits for it. */
  private again(orgId: string, version: number, entry: Cached): void {
    if (!entry.own || entry.isAsked) return
    entry.isAsked = true
    const { keyId, packed } = entry.own
    const key = `${orgId}:${version}`
    void this.own()
      .unwrap(orgId, keyId, packed, orgKeyAad(orgId, version))
      .then((dek) => {
        // dropped meanwhile, for a change of the key or because it was taken away: then nothing comes back by this way
        if (this.cache.get(key) === entry) this.cache.set(key, { ...entry, dek, openedAt: this.now(), expiresAt: this.now() + this.cacheMs, isAsked: false })
      })
      .catch((err: unknown) => {
        if (isKeyUnavailable(err) && err.reason === 'own_key_refused') this.drop(orgId)
        else entry.isAsked = false
      })
  }

  private cached(orgId: string, version: number): Uint8Array | undefined {
    const key = `${orgId}:${version}`
    const entry = this.cache.get(key)
    if (!entry) return undefined
    const now = this.now()
    if (entry.expiresAt <= now) {
      // its own key may not answer just now: `open` decides
      if (!entry.own || now >= entry.openedAt + OWN_KEY_STALE_MS) this.cache.delete(key)
      return undefined
    }
    if (entry.own && now - entry.openedAt > this.cacheMs * AGAIN_AFTER) this.again(orgId, version, entry)
    return entry.dek
  }

  private async open(tx: OrgTx, row: OrgKeyRow): Promise<Uint8Array> {
    const { orgId } = tx
    const version = Number(row.version)
    const cached = this.cached(orgId, version)
    if (cached) return cached
    this.unwraps += 1
    let opened: Awaited<ReturnType<OrgKeyring['openRow']>>
    try {
      opened = await this.openRow(tx, row, (own) => this.fetchLate(orgId, version, own))
    } catch (err) {
      const old = this.cache.get(`${orgId}:${version}`)
      if (isKeyUnavailable(err) && err.reason === 'own_key_refused') this.drop(orgId)
      else if (old?.own && isKeyUnavailable(err) && err.reason === 'own_key_no_answer' && this.now() < old.openedAt + OWN_KEY_STALE_MS) return old.dek
      throw err
    }
    const { dek, own } = opened
    if (dek.length !== AEAD_KEY_BYTES) throw new KeyUnavailableError('decrypt_failed')
    this.keep(`${orgId}:${version}`, dek, own)
    return dek
  }

  private keep(key: string, dek: Uint8Array, own: Cached['own']): void {
    if (this.cacheMs === 0) return
    while (this.cache.size >= this.maxEntries) {
      const oldest = this.cache.keys().next().value
      if (oldest === undefined) break
      this.cache.delete(oldest)
    }
    this.cache.set(key, { dek, openedAt: this.now(), expiresAt: this.now() + this.cacheMs, own })
  }
}

/** Encrypts a value for the transaction's organisation (other issues' encrypted columns). */
export function encryptForOrg(keyring: OrgKeyring, tx: OrgTx, ctx: ValueContext, plaintext: string | Uint8Array): Promise<EncryptedValue> {
  return keyring.encrypt(tx, ctx, typeof plaintext === 'string' ? new TextEncoder().encode(plaintext) : plaintext)
}

/** Decrypts a value of the transaction's organisation; `KeyUnavailableError` (answered 503) when it cannot. */
export async function decryptForOrg(keyring: OrgKeyring, tx: OrgTx, ctx: ValueContext, value: EncryptedValue): Promise<Uint8Array> {
  return keyring.decrypt(tx, ctx, value)
}
