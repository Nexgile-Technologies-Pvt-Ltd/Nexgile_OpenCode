/**
 * The hash chain of an audit file, shared by the desktop export (`export.ts`) and the cloud export (PLT-10,
 * apps/platform-api): each JSON Lines record carries `seq`, `prevHash` and `hash` = sha256(prevHash + the line's JSON
 * without `hash`), so a removed, reordered or edited line breaks the chain.
 *
 * Imports only `node:crypto`, so a server can import it without the desktop session storage that `export.ts` pulls in
 * (`@nexgile/shared/audit/chain`).
 */

import { createHash } from 'node:crypto'
import type { AuditVerifyResult } from './types.ts'

/** The `prevHash` of the first record of every chain: 64 zeros. */
export const AUDIT_GENESIS_HASH = '0'.repeat(64)

/** SHA-256 (hex) of the previous record's hash followed by this record's line without its `hash` field. */
export function chainHash(prevHash: string, unhashedLine: string): string {
  return createHash('sha256').update(prevHash).update(unhashedLine).digest('hex')
}

/**
 * Check a JSON Lines audit file's hash chain: `seq` counts from 1, every `prevHash` is the previous record's `hash`,
 * every `hash` matches its line, the first record is the `audit_export` header and the last the `audit_export_end`
 * footer. `brokenAtLine` is the 1-based line where the chain breaks.
 */
export function verifyAuditJsonl(text: string): AuditVerifyResult {
  const lines = text.split('\n')
  if (lines.at(-1) === '') lines.pop()
  let prevHash = AUDIT_GENESIS_HASH
  for (let i = 0; i < lines.length; i++) {
    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(lines[i]!)
    } catch {
      return { ok: false, records: i, brokenAtLine: i + 1, error: 'not JSON' }
    }
    const { hash, ...rest } = parsed
    if (rest.seq !== i + 1) return { ok: false, records: i, brokenAtLine: i + 1, error: 'sequence number out of order' }
    if (rest.prevHash !== prevHash) return { ok: false, records: i, brokenAtLine: i + 1, error: 'previous hash does not match' }
    if (chainHash(prevHash, JSON.stringify(rest)) !== hash) return { ok: false, records: i, brokenAtLine: i + 1, error: 'record was changed' }
    prevHash = hash as string
    if (i === 0 && rest.type !== 'audit_export') return { ok: false, records: i, brokenAtLine: 1, error: 'missing export header' }
    if (i === lines.length - 1 && rest.type !== 'audit_export_end') return { ok: false, records: i + 1, brokenAtLine: i + 1, error: 'export is incomplete (no end record)' }
  }
  if (lines.length === 0) return { ok: false, records: 0, error: 'empty file' }
  return { ok: true, records: lines.length }
}

/**
 * One chained JSON Lines line for `record`, exactly as the desktop export writes it: `{ seq, prevHash, …record }`
 * with `,"hash":"…"` appended inside the object. Returns the line (without its newline) and its hash, the `prevHash`
 * of the next record.
 */
export function chainedLine(seq: number, prevHash: string, record: Record<string, unknown>): { line: string; hash: string } {
  const unhashed = JSON.stringify({ seq, prevHash, ...record })
  const hash = chainHash(prevHash, unhashed)
  return { line: `${unhashed.slice(0, -1)},"hash":"${hash}"}`, hash }
}
