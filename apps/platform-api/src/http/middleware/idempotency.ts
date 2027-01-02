/**
 * Idempotency-Key for create routes (PLT-13 step 10; the rule is in packages/platform-client/README.md).
 *
 * A route that declares `idempotency: 'supported'` accepts an `Idempotency-Key` header (1 to 255 visible ASCII
 * characters). The binder runs this after `authorize()`, so a replay answers only a caller who still has access:
 * 1. `begin` inserts an `in_progress` row in its own short transaction, before the handler runs (no lock is held
 *    while the handler works);
 * 2. the handler answers. Where it shares the route's transaction, a 2xx JSON answer is stored in that transaction, as its
 *    last statement (`keepIn`): the change and its key are stored together or not at all, also when the answer to COMMIT gets
 *    lost (#1687). Elsewhere it is stored with `complete` (another short transaction). Any error or other status removes the
 *    row with `release`, so the client can retry; a row that is stored already stays, and so does one whose transaction the
 *    database still holds open;
 * 3. keys are kept per caller and organisation (`org_scope`): the same key sent to organisation A and to B is two
 *    separate requests. Within one, the same route and request hash later gets the stored answer with
 *    `Idempotent-Replayed: true`; another route or body gets 409 `conflict` (`idempotency_key_reused`); a row still in progress gets 409
 *    (`idempotency_in_progress`) with `Retry-After: 1`, unless its attempt started more than the takeover time ago
 *    (a crashed instance), when the request takes the row over and runs normally. A first attempt that still runs then
 *    cannot store its change any more (`keepIn` answers false).
 *
 * What stays open: a handler that runs outside the route's transaction (`authz.transaction: 'authz-only'`, it calls other
 * systems) has done its work before the key is stored. When the answer to its COMMIT gets lost, the row stays in progress
 * (`DbUnavailableError.maybeDone`): the caller hears 409 for a minute and not a second change, and after that the request runs
 * again, as after a crash.
 *
 * Rows expire after 24 hours (`idempotency.cleanup`, hourly). Routes whose answer holds a secret declare
 * `{ refuse: reason }` and answer 400 to the header, so no secret is ever stored. A request may hold one, such as the new
 * password of a database: of a request only a hash is kept, and that under a key of the service (`requestHashKeys`), so nobody
 * can find out from a copy of the table which password a request held by trying one after the other.
 *
 * Every SQL statement on `idempotency_keys` names `principal_key` (one caller never reaches another's rows), except
 * the hourly cleanup, which deletes expired rows of every caller; `idempotency.test.ts` checks this file for it.
 */
import { createHash, createHmac, hkdfSync, randomUUID } from 'node:crypto'
import { IDEMPOTENCY_KEY_PATTERN, type AnyRouteDef } from '@nexgile/platform-client'
import type { Db, Tx } from '@nexgile/db'
import type { NotificationsConfig } from '../../config.ts'
import type { Principal, RequestContext } from '../context.ts'
import { ApiError } from '../errors.ts'

export const IDEMPOTENCY_HEADER = 'Idempotency-Key'
export const REPLAYED_HEADER = 'Idempotent-Replayed'
export const IDEMPOTENCY_TTL_SECONDS = 86_400
/** An `in_progress` row older than this is taken over; it is also at least the route's time limit plus 5 s. */
export const IDEMPOTENCY_TAKEOVER_SECONDS = 60
export const IDEMPOTENCY_CLEANUP_EVERY_SECONDS = 3_600

/**
 * The owner of a key: `user:<id>` for sessions (PLT-03), `token:<id>` for API tokens (PLT-14), `runner:<instance id>`
 * for runner routes (PLT-15), `operator:<name>` for operators; null for an anonymous caller (who gets 400).
 */
export function principalKey(principal: Principal): string | null {
  switch (principal.kind) {
    case 'user':
      return `user:${principal.userId}`
    case 'operator':
      return `operator:${principal.name}`
    case 'runner':
      return `runner:${principal.runnerInstanceId}`
    case 'api_token':
      // a token's stored answers are its own, whoever owns it (PLT-13 step 10 with PLT-14)
      return `token:${principal.tokenId}`
    case 'oauth':
      // an OAuth client's stored answers are its grant's (HND-06), apart from the person's own sessions
      return `oauth:${principal.grantId}`
    case 'anonymous':
      return null
    default: {
      // A new Principal variant must say how it owns keys.
      const unknown: never = principal
      throw new TypeError(`principalKey: unknown principal ${JSON.stringify(unknown)}`)
    }
  }
}

/** JSON with object keys sorted at every level (undefined fields left out), so equal inputs hash equally. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)) {
      const out: Record<string, unknown> = {}
      for (const k of Object.keys(v as Record<string, unknown>).sort()) out[k] = (v as Record<string, unknown>)[k]
      return out
    }
    return v
  }) ?? 'null'
}

/** SHA-256 of the route id, the parsed path parameters, query and body. */
export function requestHash(routeId: string, input: { params?: unknown; query?: unknown; body?: unknown; file?: Uint8Array | undefined }): Uint8Array {
  // the file of a form counts by its bytes: what stands around it, such as the boundary, is another one each time
  const file = input.file ? [createHash('sha256').update(input.file).digest('hex')] : []
  const text = canonicalJson([routeId, input.params ?? null, input.query ?? null, input.body ?? null, ...file])
  return new Uint8Array(createHash('sha256').update(text).digest())
}

/** A short, stable reference to a key for logs (never the key itself). */
export function keyHash(key: string): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 16)
}

/** Who owns a key, and the organisation it is kept in (`org:<id>` for organisation routes, '' otherwise). */
export interface KeyOwner {
  principalKey: string
  scope: string
}

export interface BeginInput extends KeyOwner {
  key: string
  routeId: string
  requestHash: Uint8Array
  /** Seconds after which an `in_progress` row is taken over. */
  takeoverSeconds: number
}

export type BeginResult =
  /** No answer yet: run the handler, then `complete` or `release` with this attempt id. */
  | { kind: 'started'; attemptId: string; tookOver: boolean }
  /** The stored first answer. `bodyText` is the JSON exactly as first sent (null for 204). */
  | { kind: 'replay'; status: number; bodyText: string | null }
  | { kind: 'in_progress' }
  | { kind: 'reused' }

export interface CompleteInput extends KeyOwner {
  key: string
  attemptId: string
  status: number
  bodyText: string | null
}

export interface IdempotencyStore {
  begin(input: BeginInput): Promise<BeginResult>
  complete(input: CompleteInput): Promise<void>
  /**
   * `complete` as a part of the transaction of the change. False: this attempt does not hold the row any more, so its change must
   * not be stored. A store without it is one that no transaction can hold (memory): the binder then uses `complete`.
   */
  keepIn?(tx: Tx, input: CompleteInput): Promise<boolean>
  /** Forgets an attempt that stored nothing. A row that a transaction still holds is left alone. */
  release(input: KeyOwner & { key: string; attemptId: string }): Promise<void>
  /** Deletes rows whose 24 hours have passed; returns how many. */
  deleteExpired(): Promise<number>
}

export interface IdempotencyStoreOptions {
  /** Clock in epoch milliseconds (tests). Instances keep their clocks in sync (NTP). */
  now?: () => number
  ttlSeconds?: number
  /** The keys under which the hash of a request is kept (`requestHashKeys`): the first one for new rows; a row of an earlier one is still known. */
  hashKeys?: readonly Uint8Array[]
}

/**
 * The keys of `hashKeys`, made of those that sign unsubscribe links. None for a key that is made at each start (development and
 * tests): the same request would be another one after a restart.
 */
export function requestHashKeys({ unsubscribeKey, unsubscribeKeyGenerated, previousUnsubscribeKeys }: Pick<NotificationsConfig, 'unsubscribeKey' | 'unsubscribeKeyGenerated' | 'previousUnsubscribeKeys'>): Uint8Array[] {
  if (unsubscribeKeyGenerated) return []
  return [unsubscribeKey, ...previousUnsubscribeKeys].map((key) => new Uint8Array(hkdfSync('sha256', key, new Uint8Array(0), 'nexgile idempotency v1', 32)))
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!
  return diff === 0
}

/** For tests and single-process development; production uses `PostgresIdempotencyStore` (instances share keys). */
export class MemoryIdempotencyStore implements IdempotencyStore {
  private readonly rows = new Map<string, { routeId: string; hash: Uint8Array; state: 'in_progress' | 'done'; attemptId: string; startedAt: number; status?: number; bodyText?: string | null; expiresAt: number }>()
  private readonly now: () => number
  private readonly ttlMs: number

  constructor(options: IdempotencyStoreOptions = {}) {
    this.now = options.now ?? Date.now
    this.ttlMs = (options.ttlSeconds ?? IDEMPOTENCY_TTL_SECONDS) * 1000
  }

  private id(owner: KeyOwner, key: string): string {
    return `${owner.principalKey}\u0000${owner.scope}\u0000${key}`
  }

  async begin(input: BeginInput): Promise<BeginResult> {
    const now = this.now()
    const id = this.id(input, input.key)
    const row = this.rows.get(id)
    if (!row || row.expiresAt <= now) {
      const attemptId = randomUUID()
      this.rows.set(id, { routeId: input.routeId, hash: input.requestHash, state: 'in_progress', attemptId, startedAt: now, expiresAt: now + this.ttlMs })
      return { kind: 'started', attemptId, tookOver: false }
    }
    if (row.routeId !== input.routeId || !sameBytes(row.hash, input.requestHash)) return { kind: 'reused' }
    if (row.state === 'done') return { kind: 'replay', status: row.status!, bodyText: row.bodyText ?? null }
    if (now - row.startedAt < input.takeoverSeconds * 1000) return { kind: 'in_progress' }
    row.attemptId = randomUUID()
    row.startedAt = now
    return { kind: 'started', attemptId: row.attemptId, tookOver: true }
  }

  async complete(input: CompleteInput): Promise<void> {
    const row = this.rows.get(this.id(input, input.key))
    if (!row || row.attemptId !== input.attemptId || row.state !== 'in_progress') return
    row.state = 'done'
    row.status = input.status
    row.bodyText = input.bodyText
  }

  async release(input: KeyOwner & { key: string; attemptId: string }): Promise<void> {
    const id = this.id(input, input.key)
    const row = this.rows.get(id)
    if (row && row.attemptId === input.attemptId && row.state === 'in_progress') this.rows.delete(id)
  }

  async deleteExpired(): Promise<number> {
    const now = this.now()
    let n = 0
    for (const [id, row] of this.rows) {
      if (row.expiresAt <= now) {
        this.rows.delete(id)
        n++
      }
    }
    return n
  }
}

type KeyRow = { route_id: string; request_hash: Uint8Array; state: 'in_progress' | 'done'; attempt_id: string; attempt_started_at: Date; response_status: number | null; body_text: string | null; expires_at: Date }

/** The shared store: table `idempotency_keys` (packages/db/migrations/0002_idempotency.sql), through `Db.system('idempotency')`. */
export class PostgresIdempotencyStore implements IdempotencyStore {
  private readonly now: () => number
  private readonly ttlMs: number
  private readonly hashKeys: readonly Uint8Array[]

  constructor(
    private readonly db: Db,
    options: IdempotencyStoreOptions = {},
  ) {
    this.now = options.now ?? Date.now
    this.ttlMs = (options.ttlSeconds ?? IDEMPOTENCY_TTL_SECONDS) * 1000
    this.hashKeys = options.hashKeys ?? []
  }

  async begin(input: BeginInput): Promise<BeginResult> {
    const { principalKey: pk, scope, key, routeId } = input
    // the plain one last: a row of before there were keys
    const hashes = [...this.hashKeys.map((one) => new Uint8Array(createHmac('sha256', one).update(input.requestHash).digest())), input.requestHash]
    const hash = Buffer.from(hashes[0]!)
    // A few rounds at most: a row can vanish (released, expired) or be taken over between two statements.
    for (let round = 0; round < 4; round++) {
      const now = new Date(this.now())
      const attemptId = randomUUID()
      const step = await this.db.system(
        'idempotency',
        async (tx) => {
          // The row is looked for first: on a conflict the insert would wait for a transaction that is about to store its answer,
          // and that one may be on a connection that is dead.
          const inserted = await tx.sql`
            insert into idempotency_keys (principal_key, org_scope, key, route_id, request_hash, state, attempt_id, attempt_started_at, created_at, expires_at)
            select ${pk}, ${scope}, ${key}, ${routeId}, ${hash}::bytea, 'in_progress', ${attemptId}::uuid, ${now}::timestamptz, ${now}::timestamptz, ${new Date(now.getTime() + this.ttlMs)}::timestamptz
            where not exists (select 1 from idempotency_keys where principal_key = ${pk} and org_scope = ${scope} and key = ${key})
            on conflict (principal_key, org_scope, key) do nothing`
          if ((inserted.count ?? 0) === 1) return { result: { kind: 'started', attemptId, tookOver: false } as BeginResult }
          const rows = (await tx.sql`
            select route_id, request_hash, state, attempt_id, attempt_started_at, response_status, response_body::text as body_text, expires_at
            from idempotency_keys where principal_key = ${pk} and org_scope = ${scope} and key = ${key}`) as KeyRow[]
          const row = rows[0]
          if (!row) return { retry: true }
          if (row.expires_at.getTime() <= now.getTime()) {
            await tx.sql`delete from idempotency_keys where principal_key = ${pk} and org_scope = ${scope} and key = ${key} and expires_at <= ${now}`
            return { retry: true }
          }
          if (row.route_id !== routeId || !hashes.some((one) => sameBytes(new Uint8Array(row.request_hash), one))) return { result: { kind: 'reused' } as BeginResult }
          if (row.state === 'done') return { result: { kind: 'replay', status: row.response_status ?? 200, bodyText: row.body_text } as BeginResult }
          if (now.getTime() - row.attempt_started_at.getTime() < input.takeoverSeconds * 1000) return { result: { kind: 'in_progress' } as BeginResult }
          // not a row that the earlier attempt holds: the database still has its transaction open, so it may be stored yet
          const taken = await tx.sql`
            update idempotency_keys set attempt_id = ${attemptId}, attempt_started_at = ${now}
            where principal_key = ${pk} and org_scope = ${scope} and key = ${key} and state = 'in_progress' and attempt_id = ${row.attempt_id}
              and ctid = any(array(select ctid from idempotency_keys where principal_key = ${pk} and org_scope = ${scope} and key = ${key} for update skip locked))`
          if ((taken.count ?? 0) === 1) return { result: { kind: 'started', attemptId, tookOver: true } as BeginResult }
          return { retry: true }
        },
        { name: 'idempotency.begin' },
      )
      if ('result' in step && step.result) return step.result
    }
    return { kind: 'in_progress' }
  }

  async complete(input: CompleteInput): Promise<void> {
    const { principalKey: pk, scope, key, attemptId, status, bodyText } = input
    await this.db.system(
      'idempotency',
      async (tx) => {
        await tx.sql`
          update idempotency_keys set state = 'done', response_status = ${status}, response_body = ${bodyText}::text::json
          where principal_key = ${pk} and org_scope = ${scope} and key = ${key} and attempt_id = ${attemptId} and state = 'in_progress'`
        return null
      },
      { name: 'idempotency.complete' },
    )
  }

  async keepIn(tx: Tx, input: CompleteInput): Promise<boolean> {
    const { principalKey: pk, scope, key, attemptId, status, bodyText } = input
    // the function (0381) names the whole key; the request role has no right on the table itself
    const rows = (await tx.sql`select idempotency_keep(${pk}, ${scope}, ${key}, ${attemptId}::uuid, ${status}::integer, ${bodyText}::text) as kept`) as { kept: boolean }[]
    return rows[0]?.kept === true
  }

  async release(input: KeyOwner & { key: string; attemptId: string }): Promise<void> {
    const { principalKey: pk, scope, key, attemptId } = input
    await this.db.system(
      'idempotency',
      async (tx) => {
        await tx.sql`
          delete from idempotency_keys
          where principal_key = ${pk} and org_scope = ${scope} and key = ${key} and attempt_id = ${attemptId} and state = 'in_progress'
            and ctid = any(array(select ctid from idempotency_keys where principal_key = ${pk} and org_scope = ${scope} and key = ${key} for update skip locked))`
        return null
      },
      { name: 'idempotency.release' },
    )
  }

  async deleteExpired(): Promise<number> {
    const now = new Date(this.now())
    return this.db.system(
      'idempotency',
      async (tx) => {
        // cleanup: the one statement that is not about one caller (it deletes every caller's expired rows).
        const deleted = await tx.sql`delete from idempotency_keys where expires_at <= ${now}`
        return deleted.count ?? 0
      },
      { name: 'idempotency.cleanup' },
    )
  }
}

/** The key a request carries, checked (400 otherwise); undefined when it sends none. Runs before the input is read. */
export function idempotencyKeyOf(route: AnyRouteDef, ctx: RequestContext): { key: string; principalKey: string } | undefined {
  const value = ctx.headers.get(IDEMPOTENCY_HEADER)
  if (value === null) return undefined
  // PLT-06: a webhook whose handler deduplicates by the header (GitLab sends it on every delivery)
  if (typeof route.idempotency === 'object' && route.idempotency !== null && 'byHandler' in route.idempotency) return undefined
  if (route.idempotency !== 'supported') {
    const secret = typeof route.idempotency === 'object' && route.idempotency !== null
    throw new ApiError(
      'bad_request',
      secret ? 'This route does not accept an Idempotency-Key: its answer holds a secret, which is never stored.' : 'This route does not accept an Idempotency-Key.',
    )
  }
  if (!IDEMPOTENCY_KEY_PATTERN.test(value)) throw new ApiError('bad_request', 'An Idempotency-Key is 1 to 255 visible ASCII characters.')
  const owner = principalKey(ctx.principal)
  if (!owner) throw new ApiError('bad_request', 'An Idempotency-Key needs a signed-in caller.')
  return { key: value, principalKey: owner }
}

/** The organisation a key is kept in: `org:<orgId>` for an organisation route, '' for any other. */
export function keyScope(route: AnyRouteDef, params: unknown): string {
  if (route.scope !== 'org') return ''
  const orgId = (params as { orgId?: unknown } | undefined)?.orgId
  return typeof orgId === 'string' ? `org:${orgId}` : ''
}

/** The takeover time of a route: 60 s, or its own time limit plus 5 s when that is longer. */
export function takeoverSeconds(route: AnyRouteDef, requestTimeoutMs: number): number {
  const limitSeconds = route.rawBody?.timeoutSeconds ?? route.answerSeconds ?? Math.ceil(requestTimeoutMs / 1000)
  return Math.max(IDEMPOTENCY_TAKEOVER_SECONDS, limitSeconds + 5)
}
