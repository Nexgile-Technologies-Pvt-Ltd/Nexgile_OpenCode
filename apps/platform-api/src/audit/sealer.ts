/**
 * Sealing (PLT-10 step 4): give every new audit row its place in its organisation's hash chain (or the platform chain).
 *
 * The `audit.seal` job runs every 2 s in the `worker` role, under `Db.system('audit.seal')`. Per chain with unsealed
 * rows, in one transaction: lock the head (`audit_chain_heads`, created at seq 0 with the genesis hash), take up to
 * 1,000 unsealed rows `order by occurred_at, id for update skip locked`, compute each canonical line and hash, write
 * `seq`, `prev_hash`, `hash` and `sealed_at`, then move the head. Writes never wait for the chain: a row committed
 * late is sealed in a later batch with a higher `seq` (`seq` is the order of the chain). A transaction that fails, or
 * whose worker dies, is rolled back whole, so no row gets a `seq` without the head moving with it; two sealers on the
 * same chain serialise on the head row, so `seq` never repeats.
 */
import { AUDIT_GENESIS_HASH } from '@nexgile/shared/audit/chain'
import type { Db, Tx } from '@nexgile/db'
import { rowHash, type ChainRow } from './canonical.ts'

export const SEAL_BATCH_ROWS = 1000

export interface ChainHead {
  seq: number
  hash: string
}

/** Up to `limit` unsealed rows of a chain, in chain order, locked (rows another sealer holds are skipped). */
export async function lockUnsealedRows(tx: Tx, chainId: string, limit: number): Promise<Array<ChainRow & { occurred_ms: number }>> {
  return tx.named('audit.seal_rows')<ChainRow & { occurred_ms: number }>`
    select id, org_id, to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as ts, actor_type, actor_id,
      action, target_type, target_id, outcome, request_id, host(ip) as ip, user_agent, details,
      (extract(epoch from occurred_at) * 1000)::float8 as occurred_ms
    from audit_events
    where chain_id = ${chainId} and seq is null
    order by occurred_at, id
    limit ${limit}
    for update skip locked`
}

/** The head of a chain, locked for this transaction; created at seq 0 with the genesis hash when missing. */
export async function lockHead(tx: Tx, chainId: string): Promise<ChainHead> {
  await tx.named('audit.head_init')`insert into audit_chain_heads (chain_id, seq, hash) values (${chainId}, 0, ${AUDIT_GENESIS_HASH}) on conflict (chain_id) do nothing`
  const [head] = await tx.named('audit.head_lock')<{ seq: string; hash: string }>`select seq::text as seq, hash from audit_chain_heads where chain_id = ${chainId} for update`
  if (!head) throw new Error(`audit chain head ${chainId} missing after insert`)
  return { seq: Number(head.seq), hash: head.hash }
}

export interface SealBatchResult {
  chainId: string
  sealed: number
  /** Seconds between each sealed row's `occurred_at` and now (for `audit_seal_lag_seconds`). */
  lagSeconds: number[]
  head: ChainHead
}

export interface SealHooks {
  /** Called after the hashes are computed and before any row is written (tests stop a sealer here). */
  beforeWrite?(chainId: string, rows: number): Promise<void> | void
  now?(): number
}

/** Seal one batch of one chain in one `Db.system('audit.seal')` transaction. */
export async function sealChainBatch(db: Db, chainId: string, batchSize = SEAL_BATCH_ROWS, hooks: SealHooks = {}): Promise<SealBatchResult> {
  return db.system(
    'audit.seal',
    async (tx) => {
      const head = await lockHead(tx, chainId)
      const rows = await lockUnsealedRows(tx, chainId, batchSize)
      if (rows.length === 0) return { chainId, sealed: 0, lagSeconds: [], head }
      let seq = head.seq
      let prev = head.hash
      const updates: Array<{ id: string; seq: number; prev_hash: string; hash: string }> = []
      for (const row of rows) {
        seq++
        const hash = rowHash(row, seq, prev)
        updates.push({ id: row.id, seq, prev_hash: prev, hash })
        prev = hash
      }
      await hooks.beforeWrite?.(chainId, rows.length)
      // One statement for the batch. Bun 1.3.10 binds a JS array as comma-joined text and JSON-encodes a string bound
      // as jsonb again, so the batch travels as one object (`{ rows }`), which Bun sends as JSON.
      await tx.named('audit.seal_write')`
        update audit_events as a set seq = v.seq, prev_hash = v.prev_hash, hash = v.hash, sealed_at = now()
        from jsonb_to_recordset((${{ rows: updates }}::jsonb)->'rows') as v(id uuid, seq bigint, prev_hash text, hash text)
        where a.id = v.id`
      await tx.named('audit.head_move')`update audit_chain_heads set seq = ${seq}, hash = ${prev}, updated_at = now() where chain_id = ${chainId}`
      const now = hooks.now?.() ?? Date.now()
      return { chainId, sealed: rows.length, lagSeconds: rows.map((r) => Math.max(0, (now - r.occurred_ms) / 1000)), head: { seq, hash: prev } }
    },
    { name: 'audit.seal' },
  )
}

/** Chains that have unsealed rows (at most `limit`), from the partial index on unsealed rows. */
export async function chainsToSeal(db: Db, limit = 1000): Promise<string[]> {
  const rows = await db.system('audit.seal', (tx) => tx.named('audit.seal_chains')<{ chain_id: string }>`select distinct chain_id from audit_events where seq is null limit ${limit}`, { name: 'audit.seal_chains' })
  return rows.map((r) => r.chain_id)
}

export interface SealAllResult {
  chains: number
  rows: number
  lagSeconds: number[]
  /** Unsealed rows left when the time budget ran out (0 when everything was sealed). */
  left: number
}

/**
 * Seal every chain until nothing is unsealed or `budgetMs` has passed: batches of `batchSize`, chain after chain, so
 * one busy organisation does not hold up the others for more than one batch.
 */
export async function sealAll(db: Db, options: { batchSize?: number; budgetMs?: number; hooks?: SealHooks } = {}): Promise<SealAllResult> {
  const started = Date.now()
  const budget = options.budgetMs ?? 20_000
  const batchSize = options.batchSize ?? SEAL_BATCH_ROWS
  const seen = new Set<string>()
  const lag: number[] = []
  let total = 0
  for (;;) {
    const chains = await chainsToSeal(db)
    if (chains.length === 0) break
    let progress = 0
    for (const chainId of chains) {
      const r = await sealChainBatch(db, chainId, batchSize, options.hooks)
      seen.add(chainId)
      total += r.sealed
      progress += r.sealed
      lag.push(...r.lagSeconds)
      if (Date.now() - started > budget) break
    }
    // Rows another sealer holds (skip locked) are its to seal: stop instead of spinning on them.
    if (progress === 0 || Date.now() - started > budget) break
  }
  const left = await unsealedCount(db)
  return { chains: seen.size, rows: total, lagSeconds: lag, left }
}

/** Rows not sealed yet, over every chain (the `audit_unsealed_rows` gauge). */
export async function unsealedCount(db: Db): Promise<number> {
  const [row] = await db.system('audit.seal', (tx) => tx.named('audit.unsealed_count')<{ n: string }>`select count(*)::text as n from audit_events where seq is null`, { name: 'audit.unsealed_count' })
  return Number(row?.n ?? 0)
}
