/**
 * Verification of the audit chains (PLT-10 step 7): walk a chain in `seq` order from the genesis hash, or from its
 * newest `retention` anchor, recompute every row's canonical line and hash, and report the first `seq` that does not
 * match: a changed row, a missing one (a gap in `seq`), rows out of order (a `prev_hash` that does not follow), rows
 * missing after the last one (the head is further on), or an anchor that no longer matches its row.
 *
 * What it proves: editing, deleting or reordering sealed rows is detected unless the person also rewrites every later
 * hash, the head and every anchor (including the copies in the log store). It does not prevent changes.
 *
 * Each page of rows is read in its own short `Db.system('audit.verify')` transaction.
 */
import { AUDIT_GENESIS_HASH } from '@nexgile/shared/audit/chain'
import type { Db } from '@nexgile/db'
import type { AuditSealWhy } from '@nexgile/platform-client'
import { PLATFORM_CHAIN_ID, rowHash, type ChainRow } from './canonical.ts'

export const VERIFY_PAGE_ROWS = 5000

export interface ChainVerifyResult {
  chainId: string
  ok: boolean
  /** Rows checked. */
  rows: number
  /** The first seq checked (1, or the newest retention anchor's seq + 1). */
  fromSeq: number
  /** The chain's last sealed seq. */
  lastSeq: number
  /** The first seq that does not match, and why. */
  brokenAtSeq?: number
  reason?: string
  /** The reason in one word, for a page that has its own (SEE-6). */
  why?: AuditSealWhy
  /** When the event at `brokenAtSeq` happened, as it says now. Left out: it is gone. */
  brokenAt?: string
  /** When the last event happened that was checked. */
  untilAt?: string
}

// `seq_text`, never an alias named `seq`: `order by seq` would then sort the text (1, 10, 11, …, 2).
type SealedRow = ChainRow & { seq_text: string; prev_hash: string; hash: string }

export async function verifyChain(db: Db, chainId: string, options: { pageRows?: number } = {}): Promise<ChainVerifyResult> {
  const pageRows = options.pageRows ?? VERIFY_PAGE_ROWS
  const { anchors, head } = await db.system(
    'audit.verify',
    async (tx) => ({
      anchors: await tx.named('audit.verify_anchors')<{ seq_text: string; hash: string; reason: string }>`
        select seq::text as seq_text, hash, reason from audit_anchors where chain_id = ${chainId} order by seq`,
      head: (await tx.named('audit.verify_head')<{ seq_text: string; hash: string }>`select seq::text as seq_text, hash from audit_chain_heads where chain_id = ${chainId}`)[0],
    }),
    { name: 'audit.verify' },
  )
  const retention = anchors.filter((a) => a.reason === 'retention').at(-1)
  const fromSeq = retention ? Number(retention.seq_text) + 1 : 1
  let expected = fromSeq
  let prev = retention ? retention.hash : AUDIT_GENESIS_HASH
  let rows = 0
  const anchorAt = new Map<number, string[]>()
  for (const a of anchors) {
    const seq = Number(a.seq_text)
    if (seq >= fromSeq) anchorAt.set(seq, [...(anchorAt.get(seq) ?? []), a.hash])
  }
  let untilAt: string | undefined
  const broken = (seq: number, why: AuditSealWhy, reason: string, at?: string): ChainVerifyResult => ({
    chainId, ok: false, rows, fromSeq, lastSeq: expected - 1, brokenAtSeq: seq, reason, why, ...(at && { brokenAt: at }), ...(untilAt && { untilAt }),
  })

  for (;;) {
    const page = await db.system(
      'audit.verify',
      (tx) => tx.named('audit.verify_rows')<SealedRow>`
        select id, org_id, to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as ts, actor_type, actor_id,
          action, target_type, target_id, outcome, request_id, host(ip) as ip, user_agent, details,
          seq::text as seq_text, prev_hash, hash
        from audit_events
        where chain_id = ${chainId} and seq is not null and seq >= ${expected}
        order by seq
        limit ${pageRows}`,
      { name: 'audit.verify' },
    )
    if (page.length === 0) break
    for (const row of page) {
      const seq = Number(row.seq_text)
      if (seq !== expected) return seq > expected ? broken(expected, 'missing', 'a row is missing') : broken(expected, 'order', 'sequence numbers repeat', row.ts)
      if (row.prev_hash !== prev) return broken(seq, 'order', 'the previous hash does not match (rows removed or reordered)', row.ts)
      const hash = rowHash(row, seq, prev)
      if (hash !== row.hash) return broken(seq, 'changed', 'the row was changed', row.ts)
      const anchored = anchorAt.get(seq)
      if (anchored && anchored.some((h) => h !== hash)) return broken(seq, 'anchor', 'an anchor of this position does not match the row', row.ts)
      prev = hash
      untilAt = row.ts
      expected++
      rows++
    }
  }
  const lastSeq = expected - 1
  if (head) {
    const headSeq = Number(head.seq_text)
    if (headSeq > lastSeq) return { ...broken(lastSeq + 1, 'end', 'rows after the last one are missing (the head is further on)'), lastSeq }
    if (headSeq === lastSeq && lastSeq >= fromSeq && head.hash !== prev) return { ...broken(lastSeq, 'end', 'the head does not match the last row'), lastSeq }
  }
  for (const seq of anchorAt.keys()) if (seq > lastSeq) return { ...broken(seq, 'anchor', 'an anchor names a row that is missing'), lastSeq }
  return { chainId, ok: true, rows, fromSeq, lastSeq, ...(untilAt && { untilAt }) }
}

/** Every chain that has a head or a sealed row, platform chain included. */
export async function listChains(db: Db): Promise<string[]> {
  const rows = await db.system(
    'audit.verify',
    (tx) => tx.named('audit.verify_chains')<{ chain_id: string }>`
      select chain_id from audit_chain_heads
      union
      select distinct chain_id from audit_events where seq is not null
      order by 1`,
    { name: 'audit.verify' },
  )
  return rows.map((r) => r.chain_id)
}

/** `ended` hears of each one when it is done, and not only at the end of all. */
export async function verifyAll(db: Db, ended?: (result: ChainVerifyResult) => Promise<void>): Promise<ChainVerifyResult[]> {
  const results: ChainVerifyResult[] = []
  for (const chainId of await listChains(db)) {
    const result = await verifyChain(db, chainId)
    results.push(result)
    await ended?.(result)
  }
  return results
}

export { PLATFORM_CHAIN_ID }
