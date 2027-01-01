/**
 * Key rotation and verification (PLT-09 step 8), run by `scripts/keys.ts` and by the startup check.
 *
 * - `rotateMaster`: re-wraps every organisation key (`org_keys`) and signing key not yet under the new master key,
 *   in batches of 500 (each batch its own transaction, rows visited in key order), so a run that stops part way
 *   leaves every row readable and the next run finishes the rest. Rows under a key the service does not know are
 *   reported, never skipped silently.
 * - `rotateOrg`: a new data key version for one organisation, its secrets, its workspace keys and every other value
 *   that is encrypted with it (sealed-columns.ts) re-encrypted under it in batches, `org_key_rotated` sent so every instance drops its cached keys, then a last pass in the transaction
 *   that retires the old versions (which waits for writes still holding the old key) re-encrypts any row a racing
 *   write left under the old version. A run that stops part way is resumed by the next one.
 * - `verify`: opens every organisation key, signing key, secret, workspace key and other encrypted value and reports failures by id only.
 * - `unknownMasterKeyIds`: the master key ids rows use that the provider does not know (startup refuses to serve).
 *
 * Progress is logged as `keys_rotation_progress` (command, rows done, rows left); no value or key is ever logged.
 */
import type { Db, OrgTx, Tx } from '@nexgile/db'
import { createAuditSink, type AuditSink } from '../../audit/sink.ts'
import type { Logger } from '../../observability/logger.ts'
import { bytes, ORG_KEY_ROTATED, orgKeyAad, type OrgKeyring } from './crypto.ts'
import { isKeyUnavailable, isOwnKeyAway, type KeyProvider } from './provider.ts'
import { openPage, resealPage, SEALED_COLUMNS, type ColumnPage } from './sealed-columns.ts'
import { pushKeyAad } from '../../notifications/push/key-aad.ts'
import { identityKeyAad, signingKeyAad } from './signing.ts'

export const ROTATION_BATCH_SIZE = 500

export interface RotationOptions {
  batchSize?: number
  /** Pause between batches, in ms (to keep the load low on a large database). */
  pauseMs?: number
  logger?: Logger
  now?: () => number
  /** Who runs it, for the audit row (`operator`, the command line). */
  actorId?: string
  /** `rotateOrg` for an organisation that changes over to its own key (CTL-9) is work of the platform. */
  actorType?: 'operator' | 'system'
  /** `rotateOrg`: so many values are encrypted anew by now. */
  onBatch?(done: number): Promise<void>
  /** PLT-10's sink for `keys.master_rotated` and `keys.org_rotated`; a strict one of its own when absent. */
  audit?: AuditSink
}

const sinkOf = (db: Db, options: RotationOptions): AuditSink => options.audit ?? createAuditSink({ db, env: 'development' })

export interface KeyFailure {
  kind: 'org_key' | 'signing_key' | 'identity_key' | 'push_key' | 'secret' | 'workspace_key' | 'value'
  /** Ids only: organisation, version, key id, secret id, workspace id, or the column and row of another value. */
  id: string
  reason: string
}

/**
 * The key pairs of the platform itself, each wrapped with the master key: those that sign its tokens, those that sign what a customer's cloud checks
 * (MCH-13), and the one that names it to the browsers' push services (EVR-1). They are re-wrapped, counted and verified together, as `signingKeys`.
 */
const PLATFORM_KEYS = [
  { kind: 'signing_key', table: 'signing_keys', aad: signingKeyAad, system: <T>(db: Db, name: string, fn: (tx: Tx) => Promise<T>) => db.system('keys.signing', fn, { name }) },
  { kind: 'identity_key', table: 'identity_keys', aad: identityKeyAad, system: <T>(db: Db, name: string, fn: (tx: Tx) => Promise<T>) => db.system('keys.signing', fn, { name }) },
  { kind: 'push_key', table: 'push_keys', aad: pushKeyAad, system: <T>(db: Db, name: string, fn: (tx: Tx) => Promise<T>) => db.system('push.keys', fn, { name }) },
] as const

const tableOf = (tx: Tx, table: (typeof PLATFORM_KEYS)[number]['table']) => (table === 'signing_keys' ? tx.fragment`signing_keys` : table === 'identity_keys' ? tx.fragment`identity_keys` : tx.fragment`push_keys`)

const pause = (ms: number | undefined) => (ms && ms > 0 ? Bun.sleep(ms) : Promise.resolve())
const UUID_MIN = '00000000-0000-0000-0000-000000000000'

/** Distinct `kek_id` values of org_keys (a skip scan over its index), signing_keys, identity_keys and push_keys. */
export async function masterKeyIdsInUse(db: Db): Promise<string[]> {
  const org = await db.system(
    'keys.master',
    (tx) => tx.named('keys.kek_ids')<{ kek_id: string }>`
      with recursive k as (
        (select kek_id from org_keys order by kek_id limit 1)
        union all
        select (select o.kek_id from org_keys o where o.kek_id > k.kek_id order by o.kek_id limit 1) from k where k.kek_id is not null
      )
      select kek_id from k where kek_id is not null`,
    { name: 'keys.kek_ids' },
  )
  const ids = new Set(org.map((r) => r.kek_id))
  for (const { system, table } of PLATFORM_KEYS) {
    const rows = await system(db, 'keys.signing_kek_ids', (tx) => tx.named('keys.signing_kek_ids')<{ kek_id: string }>`select distinct kek_id from ${tableOf(tx, table)}`)
    for (const r of rows) ids.add(r.kek_id)
  }
  return [...ids].sort()
}

/** Master key ids that rows use and `provider` cannot unwrap (startup stops naming them). */
export async function unknownMasterKeyIds(db: Db, provider: KeyProvider): Promise<string[]> {
  return (await masterKeyIdsInUse(db)).filter((id) => !provider.knows(id))
}

export class UnknownMasterKeyError extends Error {
  override readonly name = 'UnknownMasterKeyError'
  constructor(
    readonly kekIds: string[],
    current: string,
    provider = 'local',
  ) {
    super(
      provider === 'local'
        ? `The database has keys wrapped with master key ${kekIds.join(', ')}, which is neither PLATFORM_MASTER_KEY (${current}) nor in PLATFORM_MASTER_KEYS_PREVIOUS: add that key to PLATFORM_MASTER_KEYS_PREVIOUS (see docs/cloud/secrets-and-keys.md)`
        : `The database has keys wrapped with master key ${kekIds.join(', ')}, which is neither PLATFORM_KMS_KEY_ID (${current}) nor in PLATFORM_KMS_KEY_IDS_PREVIOUS (a ${provider} key) or PLATFORM_MASTER_KEYS_PREVIOUS (a local key, 8 hex characters): add it there (see docs/cloud/secrets-and-keys.md)`,
    )
  }
}

/**
 * A key service that cannot be used is not a row's fault: a rotation or verify run stops (its finished batches stay
 * done, and the next run goes on from there) instead of reporting every row as failed.
 */
function rethrowUnavailable(err: unknown): void {
  if (isKeyUnavailable(err) && err.reason === 'provider_unavailable') throw err
}

/** Rows not under `kekId`, by master key id (what `rotate-master` reports as left). */
export async function rowsNotUnder(db: Db, kekId: string): Promise<{ orgKeys: Record<string, number>; signingKeys: Record<string, number> }> {
  const org = await db.system(
    'keys.master',
    (tx) => tx.named('keys.left')<{ kek_id: string; n: number }>`select kek_id, count(*)::int as n from org_keys where kek_id <> ${kekId} group by kek_id`,
    { name: 'keys.left' },
  )
  const signingKeys: Record<string, number> = {}
  for (const { system, table } of PLATFORM_KEYS) {
    const rows = await system(
      db,
      'keys.signing_left',
      (tx) => tx.named('keys.signing_left')<{ kek_id: string; n: number }>`select kek_id, count(*)::int as n from ${tableOf(tx, table)} where kek_id <> ${kekId} group by kek_id`,
    )
    for (const r of rows) signingKeys[r.kek_id] = (signingKeys[r.kek_id] ?? 0) + Number(r.n)
  }
  return { orgKeys: Object.fromEntries(org.map((r) => [r.kek_id, Number(r.n)])), signingKeys }
}

export interface RotateMasterResult {
  orgKeysRewrapped: number
  signingKeysRewrapped: number
  failures: KeyFailure[]
  /** Rows still under another master key after the run, by key id. */
  left: { orgKeys: Record<string, number>; signingKeys: Record<string, number> }
}

/**
 * Re-wrap every organisation key and signing key under `provider.currentKekId()`. `provider` must also know the
 * keys the rows use now (the previous master keys).
 */
export async function rotateMaster(db: Db, provider: KeyProvider, options: RotationOptions = {}): Promise<RotateMasterResult> {
  const batchSize = options.batchSize ?? ROTATION_BATCH_SIZE
  const target = provider.currentKekId()
  const failures: KeyFailure[] = []
  let orgDone = 0
  let after = { org: UUID_MIN, version: 0 }
  for (let batch = 1; ; batch++) {
    const { count, last } = await db.system(
      'keys.master',
      async (tx) => {
        const rows = await tx.named('keys.rewrap_select')<{ org_id: string; version: number; kek_id: string; wrapped: Uint8Array; iv: Uint8Array; tag: Uint8Array }>`
          select org_id, version, kek_id, wrapped, iv, tag from org_keys
          where kek_id <> ${target} and (org_id, version) > (${after.org}::uuid, ${after.version}::int)
          order by org_id, version limit ${batchSize} for update`
        let rewrapped = 0
        for (const r of rows) {
          const aad = orgKeyAad(r.org_id, Number(r.version))
          try {
            const dek = await provider.unwrap({ kekId: r.kek_id, ciphertext: bytes(r.wrapped), iv: bytes(r.iv), tag: bytes(r.tag) }, aad)
            const w = await provider.wrap(dek, aad)
            dek.fill(0)
            await tx.named('keys.rewrap_update')`
              update org_keys set kek_id = ${w.kekId}, wrapped = ${w.ciphertext}, iv = ${w.iv}, tag = ${w.tag} where org_id = ${r.org_id} and version = ${r.version}`
            rewrapped += 1
          } catch (err) {
            if (!isKeyUnavailable(err)) throw err
            rethrowUnavailable(err)
            failures.push({ kind: 'org_key', id: `${r.org_id}:${r.version}`, reason: err.reason === 'unknown_key' ? `unknown master key ${r.kek_id}` : 'decrypt_failed' })
          }
        }
        const lastRow = rows[rows.length - 1]
        return { count: rewrapped, last: lastRow ? { org: lastRow.org_id, version: Number(lastRow.version) } : null }
      },
      { name: 'keys.rotate_master_batch' },
    )
    orgDone += count
    if (!last) break
    after = last
    options.logger?.info('Master key rotation: batch done', { event: 'keys_rotation_progress', command: 'rotate-master', table: 'org_keys', batch, rows_done: orgDone })
    await pause(options.pauseMs)
  }

  let signingDone = 0
  for (const { system, kind, table, aad } of PLATFORM_KEYS) {
    await system(db, 'keys.rotate_master_signing', async (tx) => {
      const rows = await tx.named('keys.signing_rewrap_select')<{ kid: string; kek_id: string; private_wrapped: Uint8Array; iv: Uint8Array; tag: Uint8Array }>`
        select kid, kek_id, private_wrapped, iv, tag from ${tableOf(tx, table)} where kek_id <> ${target} order by kid for update`
      for (const r of rows) {
        try {
          const pkcs8 = await provider.unwrap({ kekId: r.kek_id, ciphertext: bytes(r.private_wrapped), iv: bytes(r.iv), tag: bytes(r.tag) }, aad(r.kid))
          const w = await provider.wrap(pkcs8, aad(r.kid))
          pkcs8.fill(0)
          await tx.named('keys.signing_rewrap_update')`
            update ${tableOf(tx, table)} set kek_id = ${w.kekId}, private_wrapped = ${w.ciphertext}, iv = ${w.iv}, tag = ${w.tag} where kid = ${r.kid}`
          signingDone += 1
        } catch (err) {
          if (!isKeyUnavailable(err)) throw err
          rethrowUnavailable(err)
          failures.push({ kind, id: r.kid, reason: err.reason === 'unknown_key' ? `unknown master key ${r.kek_id}` : 'decrypt_failed' })
        }
      }
    })
  }

  const left = await rowsNotUnder(db, target)
  await sinkOf(db, options).record({
    orgId: null,
    actor: { type: 'operator', id: options.actorId ?? 'keys.ts' },
    action: 'keys.master_rotated',
    target: { type: 'master_key', id: target },
    outcome: failures.length === 0 ? 'success' : 'failure',
    details: {
      // counts only; the field names avoid "key" and "secret", which the audit writer would replace with [REDACTED]
      org_rows_rewrapped: orgDone,
      signing_rows_rewrapped: signingDone,
      failures: failures.length,
      rows_left: Object.values(left.orgKeys).reduce((a, b) => a + b, 0) + Object.values(left.signingKeys).reduce((a, b) => a + b, 0),
    },
  })
  options.logger?.info('Master key rotation finished', {
    event: 'keys_rotation_progress',
    command: 'rotate-master',
    rows_done: orgDone + signingDone,
    rows_left: Object.values(left.orgKeys).reduce((a, b) => a + b, 0) + Object.values(left.signingKeys).reduce((a, b) => a + b, 0),
    failures: failures.length,
  })
  return { orgKeysRewrapped: orgDone, signingKeysRewrapped: signingDone, failures, left }
}

export interface RotateOrgResult {
  fromVersions: number[]
  toVersion: number
  secrets: number
  workspaceKeys: number
  /** Values of the other tables (sealed-columns.ts). */
  others: number
  /** Values that do not open under any version, so they stay as they are. */
  failures: KeyFailure[]
}

interface SealedDone {
  done: number
  failures: KeyFailure[]
}

/** Every page of a sealed column; `page` does the one after a row. */
async function everyPage(page: (after: string) => Promise<ColumnPage>): Promise<SealedDone> {
  const all: SealedDone = { done: 0, failures: [] }
  for (let after: string | null = ''; after !== null; ) {
    const one: ColumnPage = await page(after)
    all.done += one.done
    all.failures.push(...one.failed.map((f): KeyFailure => ({ kind: 'value', ...f })))
    after = one.last
  }
  return all
}

const together = (columns: SealedDone[]): SealedDone => ({ done: columns.reduce((all, c) => all + c.done, 0), failures: columns.flatMap((c) => c.failures) })

/** Re-encrypt one batch of the organisation's rows under a version below `target`; the number done. */
async function reencryptBatch(tx: OrgTx, keyring: OrgKeyring, target: number, batchSize: number): Promise<{ secrets: number; workspaceKeys: number }> {
  const secrets = await tx.named('keys.reencrypt_secrets')<{ id: string; ciphertext: Uint8Array; iv: Uint8Array; tag: Uint8Array; key_version: number }>`
    select id, ciphertext, iv, tag, key_version from secrets where org_id = ${tx.orgId} and key_version < ${target}
    order by id limit ${batchSize} for update`
  for (const s of secrets) {
    const plain = await keyring.decrypt(tx, { label: 'secret', id: s.id }, { ciphertext: bytes(s.ciphertext), iv: bytes(s.iv), tag: bytes(s.tag), keyVersion: Number(s.key_version) })
    const sealed = await keyring.encrypt(tx, { label: 'secret', id: s.id }, plain)
    plain.fill(0)
    if (sealed.keyVersion !== target) throw new Error('rotate-org: the current key version changed during the rotation')
    await tx.named('keys.reencrypt_secret')`
      update secrets set ciphertext = ${sealed.ciphertext}, iv = ${sealed.iv}, tag = ${sealed.tag}, key_version = ${sealed.keyVersion} where id = ${s.id}`
  }
  const room = batchSize - secrets.length
  if (room <= 0) return { secrets: secrets.length, workspaceKeys: 0 }
  const keys = await tx.named('keys.reencrypt_workspace_keys')<{ workspace_id: string; version: number; wrapped: Uint8Array; iv: Uint8Array; tag: Uint8Array; key_version: number }>`
    select workspace_id, version, wrapped, iv, tag, key_version from workspace_keys where org_id = ${tx.orgId} and key_version < ${target}
    order by workspace_id, version limit ${room} for update`
  for (const k of keys) {
    const ctx = { label: 'workspace-key', id: `${k.workspace_id}:${Number(k.version)}` }
    const plain = await keyring.decrypt(tx, ctx, { ciphertext: bytes(k.wrapped), iv: bytes(k.iv), tag: bytes(k.tag), keyVersion: Number(k.key_version) })
    const sealed = await keyring.encrypt(tx, ctx, plain)
    plain.fill(0)
    if (sealed.keyVersion !== target) throw new Error('rotate-org: the current key version changed during the rotation')
    await tx.named('keys.reencrypt_workspace_key')`
      update workspace_keys set wrapped = ${sealed.ciphertext}, iv = ${sealed.iv}, tag = ${sealed.tag}, key_version = ${sealed.keyVersion}
      where workspace_id = ${k.workspace_id} and version = ${k.version}`
  }
  return { secrets: secrets.length, workspaceKeys: keys.length }
}

/** A new data key version for `orgId`, everything re-encrypted under it, the old versions retired. */
export async function rotateOrg(db: Db, keyring: OrgKeyring, orgId: string, options: RotationOptions = {}): Promise<RotateOrgResult> {
  const batchSize = options.batchSize ?? ROTATION_BATCH_SIZE
  const now = options.now ?? Date.now
  // 1. The new version (or the one a stopped run created: more than one version not retired means a rotation is open).
  const { target, from } = await db.withOrg(
    orgId,
    async (tx) => {
      await tx.named('keys.rotate_org_lock')`select pg_advisory_xact_lock(hashtextextended(${`org-key-rotate:${orgId}`}, 0))`
      const open = await tx.named('keys.rotate_org_versions')<{ version: number }>`
        select version from org_keys where org_id = ${orgId} and retired_at is null order by version desc`
      if (open.length === 0) await keyring.current(tx)
      if (open.length > 1) return { target: Number(open[0]!.version), from: open.slice(1).map((r) => Number(r.version)) }
      const current = (await tx.named('keys.rotate_org_max')<{ version: number }>`select max(version) as version from org_keys where org_id = ${orgId}`)[0]
      const next = Number(current?.version ?? 0) + 1
      const oldOpen = open.length === 0 ? [next - 1] : open.map((r) => Number(r.version))
      // The new key is created through the keyring (wrapped with the current master key) as a version above the rest.
      await createVersion(tx, keyring, next, now)
      return { target: next, from: oldOpen }
    },
    { name: 'keys.rotate_org_start' },
  )
  await db.notify(ORG_KEY_ROTATED, orgId)
  keyring.drop(orgId)

  // 2. Re-encrypt in batches.
  let secrets = 0
  let workspaceKeys = 0
  for (let batch = 1; ; batch++) {
    const done = await db.withOrg(orgId, (tx) => reencryptBatch(tx, keyring, target, batchSize), { name: 'keys.rotate_org_batch' })
    secrets += done.secrets
    workspaceKeys += done.workspaceKeys
    if (done.secrets + done.workspaceKeys === 0) break
    options.logger?.info('Organisation key rotation: batch done', { event: 'keys_rotation_progress', command: 'rotate-org', org_id: orgId, batch, rows_done: secrets + workspaceKeys })
    await options.onBatch?.(secrets + workspaceKeys)
    await pause(options.pauseMs)
  }

  let others = 0
  for (const column of SEALED_COLUMNS) {
    const all = await everyPage(async (after) => {
      const page = await db.withOrg(orgId, (tx) => resealPage(tx, keyring, column, target, after, batchSize), { name: 'keys.rotate_org_values' })
      if (page.last !== null) await pause(options.pauseMs)
      return page
    })
    others += all.done
    if (all.done > 0) await options.onBatch?.(secrets + workspaceKeys + others)
  }

  // 3. Retire the old versions; the update waits for writes that still hold one of them, then the last pass catches
  //    anything such a write left behind, in the same transaction.
  const last = await db.withOrg(
    orgId,
    async (tx) => {
      await tx.named('keys.rotate_org_retire')`
        update org_keys set retired_at = ${new Date(now())} where org_id = ${orgId} and version < ${target} and retired_at is null`
      let s = 0
      let w = 0
      for (;;) {
        const done = await reencryptBatch(tx, keyring, target, batchSize)
        s += done.secrets
        w += done.workspaceKeys
        if (done.secrets + done.workspaceKeys === 0) break
      }
      const columns: SealedDone[] = []
      for (const column of SEALED_COLUMNS) columns.push(await everyPage((after) => resealPage(tx, keyring, column, target, after, batchSize)))
      const o = together(columns)
      await sinkOf(db, options).record(
        {
          orgId,
          actor: { type: options.actorType ?? 'operator', id: options.actorId ?? 'keys.ts' },
          action: 'keys.org_rotated',
          target: { type: 'organization', id: orgId },
          outcome: 'success',
          details: { from_versions: from, to_version: target, values_reencrypted: secrets + s + others + o.done, protector_rows_reencrypted: workspaceKeys + w },
        },
        tx,
      )
      return { s, w, o }
    },
    { name: 'keys.rotate_org_finish' },
  )
  await db.notify(ORG_KEY_ROTATED, orgId)
  keyring.drop(orgId)
  const result = { fromVersions: from, toVersion: target, secrets: secrets + last.s, workspaceKeys: workspaceKeys + last.w, others: others + last.o.done, failures: last.o.failures }
  options.logger?.info('Organisation key rotation finished', {
    event: 'keys_rotation_progress',
    command: 'rotate-org',
    org_id: orgId,
    to_version: target,
    rows_done: result.secrets + result.workspaceKeys + result.others,
    rows_left: 0,
  })
  return result
}

/** Inserts data key `version` for the transaction's organisation, wrapped with the current master key, and with the organisation's own first where it has one in use. */
async function createVersion(tx: OrgTx, keyring: OrgKeyring, version: number, now: () => number): Promise<void> {
  const dek = new Uint8Array(32)
  crypto.getRandomValues(dek)
  const { wrapped: w, customerKeyId } = await keyring.wrapNew(tx, version, dek)
  dek.fill(0)
  await tx.named('keys.rotate_org_insert')`
    insert into org_keys (org_id, version, kek_id, wrapped, iv, tag, customer_key_id, created_at)
    values (${tx.orgId}, ${version}, ${w.kekId}, ${w.ciphertext}, ${w.iv}, ${w.tag}, ${customerKeyId}, ${new Date(now())})`
}

export interface VerifyResult {
  orgKeys: number
  signingKeys: number
  secrets: number
  workspaceKeys: number
  others: number
  failures: KeyFailure[]
  /** Organisations whose own key (CTL-9) does not open their data now. That is theirs to decide, so it is no failure, and nothing of them was looked at. */
  ownKeyAway: string[]
}

/** Opens every key and value; failures are reported by id, never with a value. */
export async function verifyKeys(db: Db, keyring: OrgKeyring, options: RotationOptions = {}): Promise<VerifyResult> {
  const batchSize = options.batchSize ?? ROTATION_BATCH_SIZE
  const provider = keyring.provider
  const failures: KeyFailure[] = []
  const ownKeyAway = new Set<string>()
  const result: VerifyResult = { orgKeys: 0, signingKeys: 0, secrets: 0, workspaceKeys: 0, others: 0, failures, ownKeyAway: [] }
  const orgs: string[] = []

  let after = { org: UUID_MIN, version: 0 }
  for (;;) {
    const rows = await db.system(
      'keys.master',
      (tx) => tx.named('keys.verify_org_keys')<{ org_id: string; version: number; kek_id: string; wrapped: Uint8Array; iv: Uint8Array; tag: Uint8Array; customer_key_id: string | null }>`
        select org_id, version, kek_id, wrapped, iv, tag, customer_key_id from org_keys
        where (org_id, version) > (${after.org}::uuid, ${after.version}::int) order by org_id, version limit ${batchSize}`,
      { name: 'keys.verify_org_keys' },
    )
    if (rows.length === 0) break
    for (const r of rows) {
      if (orgs[orgs.length - 1] !== r.org_id) orgs.push(r.org_id)
      try {
        const { dek } = await db.withOrg(r.org_id, (tx) => keyring.openRow(tx, r), { name: 'keys.verify_org_key' })
        dek.fill(0)
        result.orgKeys += 1
      } catch (err) {
        if (!isKeyUnavailable(err)) throw err
        if (isOwnKeyAway(err)) {
          ownKeyAway.add(r.org_id)
          continue
        }
        rethrowUnavailable(err)
        failures.push({ kind: 'org_key', id: `${r.org_id}:${r.version}`, reason: err.reason === 'unknown_key' ? `unknown master key ${r.kek_id}` : 'decrypt_failed' })
      }
    }
    const lastRow = rows[rows.length - 1]!
    after = { org: lastRow.org_id, version: Number(lastRow.version) }
  }

  for (const { system, kind, table, aad } of PLATFORM_KEYS) {
    const rows = await system(
      db,
      'keys.verify_signing',
      (tx) => tx.named('keys.verify_signing')<{ kid: string; kek_id: string; private_wrapped: Uint8Array; iv: Uint8Array; tag: Uint8Array }>`
        select kid, kek_id, private_wrapped, iv, tag from ${tableOf(tx, table)} order by kid`,
    )
    for (const r of rows) {
      try {
        const pkcs8 = await provider.unwrap({ kekId: r.kek_id, ciphertext: bytes(r.private_wrapped), iv: bytes(r.iv), tag: bytes(r.tag) }, aad(r.kid))
        pkcs8.fill(0)
        result.signingKeys += 1
      } catch (err) {
        if (!isKeyUnavailable(err)) throw err
        rethrowUnavailable(err)
        failures.push({ kind, id: r.kid, reason: err.reason === 'unknown_key' ? `unknown master key ${r.kek_id}` : 'decrypt_failed' })
      }
    }
  }

  result.ownKeyAway = [...ownKeyAway]
  for (const orgId of orgs.filter((id) => !ownKeyAway.has(id))) {
    let afterId = UUID_MIN
    for (;;) {
      const done = await db.withOrg(
        orgId,
        async (tx) => {
          const rows = await tx.named('keys.verify_secrets')<{ id: string; ciphertext: Uint8Array; iv: Uint8Array; tag: Uint8Array; key_version: number }>`
            select id, ciphertext, iv, tag, key_version from secrets where org_id = ${orgId} and id > ${afterId}::uuid order by id limit ${batchSize}`
          for (const s of rows) {
            try {
              const plain = await keyring.decrypt(tx, { label: 'secret', id: s.id }, { ciphertext: bytes(s.ciphertext), iv: bytes(s.iv), tag: bytes(s.tag), keyVersion: Number(s.key_version) })
              plain.fill(0)
              result.secrets += 1
            } catch (err) {
              if (!isKeyUnavailable(err)) throw err
              rethrowUnavailable(err)
              failures.push({ kind: 'secret', id: s.id, reason: err.reason })
            }
          }
          return rows.length > 0 ? rows[rows.length - 1]!.id : null
        },
        { name: 'keys.verify_secrets' },
      )
      if (!done) break
      afterId = done
    }
    await db.withOrg(
      orgId,
      async (tx) => {
        const rows = await tx.named('keys.verify_workspace_keys')<{ workspace_id: string; version: number; wrapped: Uint8Array; iv: Uint8Array; tag: Uint8Array; key_version: number }>`
          select workspace_id, version, wrapped, iv, tag, key_version from workspace_keys where org_id = ${orgId} order by workspace_id, version`
        for (const k of rows) {
          try {
            const plain = await keyring.decrypt(
              tx,
              { label: 'workspace-key', id: `${k.workspace_id}:${Number(k.version)}` },
              { ciphertext: bytes(k.wrapped), iv: bytes(k.iv), tag: bytes(k.tag), keyVersion: Number(k.key_version) },
            )
            plain.fill(0)
            result.workspaceKeys += 1
          } catch (err) {
            if (!isKeyUnavailable(err)) throw err
            rethrowUnavailable(err)
            failures.push({ kind: 'workspace_key', id: `${k.workspace_id}:${k.version}`, reason: err.reason })
          }
        }
      },
      { name: 'keys.verify_workspace_keys' },
    )
    // one transaction, and every column at once: most organisations have nothing in most of them
    const others = await db.withOrg(
      orgId,
      async (tx) => together(await Promise.all(SEALED_COLUMNS.map((column) => everyPage((after) => openPage(tx, keyring, column, after, batchSize))))),
      { name: 'keys.verify_values' },
    )
    result.others += others.done
    failures.push(...others.failures)
  }
  return result
}
