/**
 * The canonical line of a sealed audit row (PLT-10 step 5): the exact text the database chain hashes, rebuilt the same
 * way by the sealer, `verify` and the export's cross-check. Keys come in one fixed order, `details` keys are sorted at
 * every depth (PostgreSQL `jsonb` does not keep key order), missing values are `null`, and `timestamp` is ISO 8601 UTC
 * with milliseconds (the database keeps microseconds; the chain uses the millisecond text SQL gives).
 */
import { chainHash } from '@nexgile/shared/audit/chain'

/** The chain of events that belong to no organisation (sign-ins, refusals of outsiders). */
export const PLATFORM_CHAIN_ID = '00000000-0000-0000-0000-000000000000'

/** A row as the chain reads it (see `CHAIN_ROW_COLUMNS`). */
export interface ChainRow {
  id: string
  org_id: string | null
  /** `to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`. */
  ts: string
  actor_type: string
  actor_id: string | null
  action: string
  target_type: string | null
  target_id: string | null
  outcome: string
  request_id: string | null
  ip: string | null
  user_agent: string | null
  details: unknown
}

/**
 * The columns of `ChainRow`, for a `select … from audit_events` (one place, so the sealer and the verifier read rows
 * the same way). `host(ip)` gives the address without a prefix length.
 */
export const CHAIN_ROW_COLUMNS = `id, org_id, to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as ts, actor_type, actor_id,
  action, target_type, target_id, outcome, request_id, host(ip) as ip, user_agent, details`

/** `value` with object keys sorted at every depth (arrays keep their order). */
export function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeysDeep)
  if (value === null || typeof value !== 'object') return value
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(value as Record<string, unknown>).sort()) out[key] = sortKeysDeep((value as Record<string, unknown>)[key])
  return out
}

/** The canonical line of `row` at chain position `seq` after `prevHash`. */
export function canonicalAuditLine(row: ChainRow, seq: number, prevHash: string): string {
  return JSON.stringify({
    seq,
    prevHash,
    type: 'platform_event',
    id: row.id,
    orgId: row.org_id ?? null,
    timestamp: row.ts,
    actor: { type: row.actor_type, id: row.actor_id ?? null },
    action: row.action,
    target: row.target_type !== null && row.target_id !== null ? { type: row.target_type, id: row.target_id } : null,
    outcome: row.outcome,
    requestId: row.request_id ?? null,
    ip: row.ip ?? null,
    userAgent: row.user_agent ?? null,
    details: sortKeysDeep(row.details ?? {}),
  })
}

/** The hash of `row` at `seq` after `prevHash`: sha256(prevHash + canonical line). */
export function rowHash(row: ChainRow, seq: number, prevHash: string): string {
  return chainHash(prevHash, canonicalAuditLine(row, seq, prevHash))
}
