/**
 * The platform's signing keys (PLT-09 step 7): Ed25519 keys made with `jose`, the private key (PKCS#8) wrapped with
 * the master key (`signing-key:<kid>`), the public keys published at `GET /internal/v1/jwks.json`.
 *
 * - First start: when no key can sign (a new database, every test database), one is created active at once. This
 *   is the only key ever activated without notice.
 * - Rotation: a new key is published at once and signs from `active_from = now + 24 h`; the key before it stops
 *   signing then and stays published until `retire_after = active_from + 1 h`. The daily `keys.rotate_signing` job
 *   rotates when the newest key is 30 days old; `keys.ts rotate-signing` rotates now (`--immediate` for a suspected
 *   leak: the new key signs at once and the old keys leave the JWKS at once).
 * - Every instance reads the key list at most every minute (`SIGNING_LIST_REFRESH_MS`); a key is published 24 hours
 *   before it signs, so every instance and runner knows it in time.
 *
 * MCH-13: the keys for the tokens with which work signs in to a customer's cloud are of another sort (`IDENTITY_KEYS`), in a table of their own: RSA, which
 * every cloud takes, published at the platform's public address, and with more time before and after a change, because a cloud keeps the list that it read.
 *
 * One signing primitive, `sign()` (`signWithPlatformKey`), is used by `signRunnerToken` here and by PLT-15's
 * `signPlatformCall`, so both kinds of runner token share the keys and the JWKS.
 */
import { calculateJwkThumbprint, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose'
import type { Db, SqlFragment, Tx } from '@nexgile/db'
import {
  RUNNER_ACCESS_TOKEN_TYP,
  RUNNER_TOKEN_MAX_LIFETIME_SECONDS,
  RunnerTokenClaims,
  runnerTokenAudience,
  runnerTokenRights,
  type RunnerTokenSubject,
} from '@nexgile/platform-client/internal'
import type { IdentityKey, IdentityKeys, Jwks, PublicSigningJwk } from '@nexgile/platform-client'
import { createAuditSink, type AuditSink } from '../../audit/sink.ts'
import type { Logger } from '../../observability/logger.ts'
import { bytes } from './crypto.ts'
import type { KeyProvider } from './provider.ts'

/** A new key is published this long before it signs. */
export const SIGNING_PUBLISH_AHEAD_MS = 24 * 3_600_000
/** A key stays published this long after it stopped signing. */
export const SIGNING_OVERLAP_MS = 3_600_000
/** The daily job rotates when the newest key is this old. */
export const SIGNING_ROTATE_AFTER_DAYS = 30
/** Keys retired longer ago than this are deleted by the daily job. */
export const SIGNING_DELETE_AFTER_MS = 86_400_000
/** `retire_after` of a key no rotation has scheduled yet. */
export const NO_RETIREMENT = new Date('9999-12-31T00:00:00.000Z')
/** How long an instance uses its copy of the key list. */
export const SIGNING_LIST_REFRESH_MS = 60_000

const TYP = /^[a-z0-9][a-z0-9.+-]{0,63}$/

export function signingKeyAad(kid: string): string {
  return `signing-key:${kid}`
}

/** For the clouds' keys: how long before it signs, and after it stopped, a key is published. A cloud may read the list only once a day. */
export const IDENTITY_PUBLISH_AHEAD_MS = 72 * 3_600_000
export const IDENTITY_OVERLAP_MS = 26 * 3_600_000
export const IDENTITY_ROTATE_AFTER_DAYS = 90

export function identityKeyAad(kid: string): string {
  return `identity-key:${kid}`
}

/** What differs between the platform's two sorts of keys. */
export interface KeySort<K extends { kid: string }> {
  name: 'signing' | 'identity'
  table: (tx: Tx) => SqlFragment
  aad: (kid: string) => string
  alg: 'EdDSA' | 'RS256'
  /** The types of token that these keys sign, where not `TYP`. */
  typ?: RegExp
  generate(): Promise<{ publicKey: CryptoKey; privateKey: CryptoKey }>
  importPrivate(pkcs8: Uint8Array<ArrayBuffer>): Promise<CryptoKey>
  /** What is published of a key, with nothing else that the row may hold. */
  publicJwk(jwk: Readonly<Record<string, unknown>>, kid: string): K
  publishAheadMs: number
  overlapMs: number
  rotateAfterDays: number
}

export const RUNNER_KEYS: KeySort<PublicSigningJwk> = {
  name: 'signing',
  table: (tx) => tx.fragment`signing_keys`,
  aad: signingKeyAad,
  alg: 'EdDSA',
  generate: () => generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true }),
  importPrivate: (pkcs8) => crypto.subtle.importKey('pkcs8', pkcs8, { name: 'Ed25519' }, false, ['sign']),
  publicJwk: (jwk, kid) => ({ kty: 'OKP', crv: 'Ed25519', x: String(jwk.x), kid, alg: 'EdDSA', use: 'sig' }),
  publishAheadMs: SIGNING_PUBLISH_AHEAD_MS,
  overlapMs: SIGNING_OVERLAP_MS,
  rotateAfterDays: SIGNING_ROTATE_AFTER_DAYS,
}

export const IDENTITY_KEYS: KeySort<IdentityKey> = {
  name: 'identity',
  table: (tx) => tx.fragment`identity_keys`,
  aad: identityKeyAad,
  alg: 'RS256',
  typ: /^JWT$/,
  generate: () => generateKeyPair('RS256', { modulusLength: 2048, extractable: true }),
  importPrivate: (pkcs8) => crypto.subtle.importKey('pkcs8', pkcs8, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']),
  publicJwk: (jwk, kid) => ({ kty: 'RSA', use: 'sig', alg: 'RS256', kid, n: String(jwk.n), e: String(jwk.e) }),
  publishAheadMs: IDENTITY_PUBLISH_AHEAD_MS,
  overlapMs: IDENTITY_OVERLAP_MS,
  rotateAfterDays: IDENTITY_ROTATE_AFTER_DAYS,
}

interface SigningKeyRow {
  kid: string
  public_jwk: Record<string, unknown>
  private_wrapped: Uint8Array
  iv: Uint8Array
  tag: Uint8Array
  kek_id: string
  created_at: Date
  active_from: Date
  retire_after: Date
}

export interface SigningKeyInfo {
  kid: string
  activeFrom: Date
  retireAfter: Date
  createdAt: Date
  kekId: string
}

export interface SignOptions {
  /** The JWT header's `typ`, such as `nexgile-runner-access+jwt`. */
  typ: string
  /** Longest `exp - iat` allowed; `exp` defaults to `iat` plus this. */
  maxLifetimeSeconds: number
  /** What else stands in the header; never `alg`, `kid` or `typ`. */
  header?: Readonly<Record<string, unknown>>
}

export interface RotateResult {
  kid: string
  activeFrom: Date
  /** False when a rotation was already scheduled (the job and the command are idempotent). */
  created: boolean
  /** Keys whose `retire_after` this rotation set. */
  retiring: number
}

export interface SigningKeysOptions {
  db: Db
  provider: KeyProvider
  now?: () => number
  logger?: Logger
  refreshMs?: number
  /** PLT-10's sink for `keys.signing_rotated`; a strict one of its own when absent (tests). */
  audit?: AuditSink
}

/** Who rotated, for the audit row: the daily job (`system`) or an operator command. */
export type RotationActor = { type: 'system'; id: string } | { type: 'operator'; id: string }

class KeySet<K extends { kid: string }> {
  protected readonly db: Db
  private readonly provider: KeyProvider
  protected readonly now: () => number
  private readonly logger: Logger | undefined
  private readonly refreshMs: number
  private readonly audit: AuditSink
  private rows: SigningKeyRow[] | null = null
  private loadedAt = 0
  private readonly privateKeys = new Map<string, CryptoKey>()

  constructor(options: SigningKeysOptions, private readonly sort: KeySort<K>) {
    this.db = options.db
    this.provider = options.provider
    this.now = options.now ?? Date.now
    this.logger = options.logger
    this.refreshMs = options.refreshMs ?? SIGNING_LIST_REFRESH_MS
    this.audit = options.audit ?? createAuditSink({ db: options.db, env: 'development' })
  }

  /** Forget the local copy of the key list (after a rotation here, or in tests). */
  invalidate(): void {
    this.rows = null
  }

  private async load(force = false): Promise<SigningKeyRow[]> {
    if (!force && this.rows && performance.now() - this.loadedAt < this.refreshMs) return this.rows
    const rows = await this.db.system(
      'keys.signing',
      (tx) => tx.named('keys.signing_list')<SigningKeyRow>`
        select kid, public_jwk, private_wrapped, iv, tag, kek_id, created_at, active_from, retire_after
        from ${this.sort.table(tx)} order by active_from desc`,
      { name: 'keys.signing_list' },
    )
    this.rows = [...rows]
    this.loadedAt = performance.now()
    const kids = new Set(this.rows.map((r) => r.kid))
    for (const kid of [...this.privateKeys.keys()]) if (!kids.has(kid)) this.privateKeys.delete(kid)
    return this.rows
  }

  /** Every key, newest first (operators and tests). */
  async list(): Promise<SigningKeyInfo[]> {
    return (await this.load(true)).map((r) => ({ kid: r.kid, activeFrom: r.active_from, retireAfter: r.retire_after, createdAt: r.created_at, kekId: r.kek_id }))
  }

  /** The key that signs now: the newest whose `active_from` has passed and `retire_after` has not. */
  private activeRow(rows: SigningKeyRow[], nowMs: number): SigningKeyRow | undefined {
    return rows.find((r) => r.active_from.getTime() <= nowMs && r.retire_after.getTime() > nowMs)
  }

  /** Startup (and first use): a key that can sign now, created active at once when there is none. */
  async ensureKey(): Promise<{ created: boolean; kid: string }> {
    const nowMs = this.now()
    const existing = this.activeRow(await this.load(true), nowMs)
    if (existing) return { created: false, kid: existing.kid }
    const result = await this.db.system(
      'keys.signing',
      async (tx) => {
        await this.lock(tx)
        const [active] = await tx.named('keys.signing_active')<{ kid: string }>`
          select kid from ${this.sort.table(tx)} where active_from <= ${new Date(nowMs)} and retire_after > ${new Date(nowMs)} order by active_from desc limit 1`
        if (active) return { created: false, kid: active.kid }
        const kid = await this.insertKey(tx, new Date(nowMs))
        return { created: true, kid }
      },
      { name: 'keys.signing_ensure' },
    )
    this.invalidate()
    if (result.created) this.logger?.info('Created the first signing key, active at once', { event: 'signing_key_created', sort: this.sort.name, kid: result.kid, active_from: new Date(nowMs).toISOString() })
    return result
  }

  /** The public keys to publish: every key whose `retire_after` has not passed, including keys not signing yet. */
  async jwks(): Promise<{ keys: K[] }> {
    const nowMs = this.now()
    const rows = await this.load()
    return { keys: rows.filter((r) => r.retire_after.getTime() > nowMs).map((r) => this.sort.publicJwk(r.public_jwk, r.kid)) }
  }

  private async activeKey(): Promise<{ kid: string; key: CryptoKey }> {
    const nowMs = this.now()
    let row = this.activeRow(await this.load(), nowMs)
    if (!row) {
      await this.ensureKey()
      row = this.activeRow(await this.load(true), this.now())
    }
    if (!row) throw new Error('No signing key can sign now')
    const cached = this.privateKeys.get(row.kid)
    if (cached) return { kid: row.kid, key: cached }
    const pkcs8 = await this.provider.unwrap({ kekId: row.kek_id, ciphertext: bytes(row.private_wrapped), iv: bytes(row.iv), tag: bytes(row.tag) }, this.sort.aad(row.kid))
    const key = await this.sort.importPrivate(new Uint8Array(pkcs8))
    pkcs8.fill(0)
    this.privateKeys.set(row.kid, key)
    return { kid: row.kid, key }
  }

  /**
   * `signWithPlatformKey`: a JWT with the active key's `kid` and `typ` in its header. `iat` defaults to now
   * and `exp` to `iat + maxLifetimeSeconds`; a payload whose `exp - iat` is not from 1 to `maxLifetimeSeconds` throws.
   */
  async sign(payload: JWTPayload, opts: SignOptions): Promise<string> {
    if (!(this.sort.typ ?? TYP).test(opts.typ)) throw new TypeError(`signWithPlatformKey: typ must be lower-case letters, digits, ., + or -: ${JSON.stringify(opts.typ)}`)
    if (!Number.isInteger(opts.maxLifetimeSeconds) || opts.maxLifetimeSeconds < 1) throw new TypeError('signWithPlatformKey: maxLifetimeSeconds must be a whole number of at least 1')
    const iat = typeof payload.iat === 'number' ? payload.iat : Math.floor(this.now() / 1000)
    const exp = typeof payload.exp === 'number' ? payload.exp : iat + opts.maxLifetimeSeconds
    if (exp - iat < 1 || exp - iat > opts.maxLifetimeSeconds) throw new RangeError(`signWithPlatformKey: exp - iat must be from 1 to ${opts.maxLifetimeSeconds} seconds`)
    const { kid, key } = await this.activeKey()
    return new SignJWT({ ...payload, iat, exp }).setProtectedHeader({ ...opts.header, alg: this.sort.alg, kid, typ: opts.typ }).sign(key)
  }

  /**
   * Schedule a new key: published now, signing from now + 24 h, the keys before it retiring an hour after that. When
   * a key is already scheduled it is returned unchanged. `immediate` (a suspected leak): the new key signs at once,
   * keys not yet signing are deleted, and every other key leaves the JWKS now.
   */
  async rotate(actor: RotationActor, opts: { immediate?: boolean } = {}): Promise<RotateResult> {
    const nowMs = this.now()
    const now = new Date(nowMs)
    const result = await this.db.system(
      'keys.signing',
      async (tx): Promise<RotateResult> => {
        await this.lock(tx)
        if (!opts.immediate) {
          const [pending] = await tx.named('keys.signing_pending')<{ kid: string; active_from: Date }>`
            select kid, active_from from ${this.sort.table(tx)} where active_from > ${now} order by active_from desc limit 1`
          if (pending) return { kid: pending.kid, activeFrom: pending.active_from, created: false, retiring: 0 }
        } else {
          await tx.named('keys.signing_drop_pending')`delete from ${this.sort.table(tx)} where active_from > ${now}`
        }
        const activeFrom = opts.immediate ? now : new Date(nowMs + this.sort.publishAheadMs)
        const retireAfter = opts.immediate ? now : new Date(activeFrom.getTime() + this.sort.overlapMs)
        const kid = await this.insertKey(tx, activeFrom)
        const retired = await tx.named('keys.signing_retire')`
          update ${this.sort.table(tx)} set retire_after = ${retireAfter} where kid <> ${kid} and retire_after > ${retireAfter} returning kid`
        await this.audit.record(
          {
            orgId: null,
            actor: { type: actor.type, id: actor.id },
            action: 'keys.signing_rotated',
            target: { type: 'signing_key', id: kid },
            outcome: 'success',
            details: { ...(this.sort.name === 'identity' && { sort: this.sort.name }), immediate: opts.immediate === true, active_from: activeFrom.toISOString(), retiring: retired.length },
          },
          tx,
        )
        return { kid, activeFrom, created: true, retiring: retired.length }
      },
      { name: 'keys.signing_rotate' },
    )
    this.invalidate()
    if (result.created) {
      this.logger?.info('Signing key rotation scheduled', {
        event: 'signing_key_rotated',
        sort: this.sort.name,
        kid: result.kid,
        active_from: result.activeFrom.toISOString(),
        immediate: opts.immediate === true,
        retiring: result.retiring,
      })
    }
    return result
  }

  /** The daily job: rotate when the newest key is 30 days old, delete keys retired more than a day ago. */
  async rotateIfDue(actor: RotationActor): Promise<{ rotated: RotateResult | null; deleted: number; newestCreatedAt: Date | null }> {
    await this.ensureKey()
    const nowMs = this.now()
    const rows = await this.load(true)
    const newest = rows[0]
    let rotated: RotateResult | null = null
    if (newest && newest.active_from.getTime() <= nowMs - this.sort.rotateAfterDays * 86_400_000) rotated = await this.rotate(actor)
    const deleted = await this.db.system(
      'keys.signing',
      async (tx) => (await tx.named('keys.signing_delete')`delete from ${this.sort.table(tx)} where retire_after <= ${new Date(nowMs - SIGNING_DELETE_AFTER_MS)} returning kid`).length,
      { name: 'keys.signing_delete' },
    )
    if (deleted > 0) this.invalidate()
    const after = await this.load(true)
    return { rotated, deleted, newestCreatedAt: after[0]?.created_at ?? null }
  }

  private async insertKey(tx: Tx, activeFrom: Date): Promise<string> {
    const { publicKey, privateKey } = await this.sort.generate()
    const jwk = await exportJWK(publicKey)
    const kid = await calculateJwkThumbprint(jwk)
    const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', privateKey))
    const wrapped = await this.provider.wrap(pkcs8, this.sort.aad(kid))
    pkcs8.fill(0)
    const publicJwk = this.sort.publicJwk(jwk as Record<string, unknown>, kid)
    await tx.named('keys.signing_insert')`
      insert into ${this.sort.table(tx)} (kid, alg, public_jwk, private_wrapped, iv, tag, kek_id, created_at, active_from, retire_after)
      values (${kid}, ${this.sort.alg}, ${publicJwk}::jsonb, ${wrapped.ciphertext}, ${wrapped.iv}, ${wrapped.tag}, ${wrapped.kekId},
        ${new Date(this.now())}, ${activeFrom}, ${NO_RETIREMENT})`
    return kid
  }

  private async lock(tx: Tx): Promise<void> {
    await tx.named('keys.signing_lock')`select pg_advisory_xact_lock(hashtextextended(${`keys.${this.sort.name}`}, 0))`
  }
}

/** The keys of the platform's own tokens: for runners, and for platform-api's calls to them. */
export class SigningKeys extends KeySet<PublicSigningJwk> {
  constructor(options: SigningKeysOptions) {
    super(options, RUNNER_KEYS)
  }

  override jwks(): Promise<Jwks> {
    return super.jwks()
  }

  /** A person's runner access token for PLT-08's gateway: 60 seconds, `typ: nexgile-runner-access+jwt`. */
  async signRunnerToken(issuer: string, subject: RunnerTokenSubject, now = this.now()): Promise<string> {
    const iat = Math.floor(now / 1000)
    const claims = RunnerTokenClaims.parse({
      iss: issuer,
      aud: runnerTokenAudience(subject.ws),
      sub: subject.sub,
      org: subject.org,
      ws: subject.ws,
      rid: subject.rid,
      role: subject.role,
      name: subject.name,
      cid: subject.cid,
      scope: 'rpc',
      jti: crypto.randomUUID(),
      iat,
      exp: iat + RUNNER_TOKEN_MAX_LIFETIME_SECONDS,
    })
    return this.sign(claims, { typ: RUNNER_ACCESS_TOKEN_TYP, maxLifetimeSeconds: RUNNER_TOKEN_MAX_LIFETIME_SECONDS, header: runnerTokenRights(subject) })
  }
}

/** MCH-13: the keys of the tokens that a customer's cloud checks. */
export class CloudKeys extends KeySet<IdentityKey> {
  constructor(options: SigningKeysOptions) {
    super(options, IDENTITY_KEYS)
  }

  override jwks(): Promise<IdentityKeys> {
    return super.jwks()
  }

  /** Makes the first key when somebody needs one; costs nothing while there is one. */
  async ready(): Promise<void> {
    if ((await this.jwks()).keys.length === 0) await this.ensureKey()
  }

  /** While nobody uses them there is none, and the daily job makes none. */
  async any(): Promise<boolean> {
    return (await this.list()).length > 0
  }
}
