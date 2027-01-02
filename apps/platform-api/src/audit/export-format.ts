/**
 * The lines of an audit export (PLT-10 step 9), without any I/O, so `export-format.test.ts` checks them from rows.
 *
 * JSON Lines: an `audit_export` header, one `platform_event` per sealed row in chain order, then `audit_export_end`
 * with `counts.platformEvents`. Every line is `{ seq, prevHash, …record, hash }` built by `chainedLine`, exactly as
 * the desktop export writes its files, so `verifyAuditJsonl` (and the desktop "Verify a file…") accepts the file.
 * The file's chain is its own (`seq` 1..n from the genesis hash); each event also carries the database chain's
 * `chainSeq` and `chainHash`, and its other fields are the ones the database chain hashes (`canonical.ts`), so an
 * unfiltered export can be checked row by row against the chain too.
 *
 * CSV: a line of column names, then one line per event; every cell goes through `csvCell` (a cell starting with
 * `=`, `+`, `-`, `@`, tab or CR gets a leading `'`). The `details` cell is the details as JSON with the same guard on
 * every string inside it, so a value such as `=HYPERLINK(…)` reads `'=HYPERLINK(…)` in the cell. The page asks for the
 * separator of the person's spreadsheet (`separator`), and the file then begins with the mark by which Excel knows UTF-8. CSV is for
 * spreadsheets; JSON Lines is the format that proves anything.
 */
import { AUDIT_GENESIS_HASH, chainedLine } from '@nexgile/shared/audit/chain'
import { CSV_BEGIN, csvCell, csvLines, type CsvSeparator, csvTimeHead, csvTimes } from '@nexgile/shared/audit/csv'
import type { AuditExportScope, AuditPlatformEventRecord, AuditPlatformExportFooter, AuditPlatformExportHeader } from '@nexgile/shared/audit/types'
import { sortKeysDeep, type ChainRow } from './canonical.ts'

export const EXPORT_APP_NAME = 'nexgile-platform-api'

/** A sealed row as the export reads it: the chain's columns, its place in the chain, and the actor's name. */
export interface ExportRow extends ChainRow {
  seq_text: string
  hash: string
  /** For the CSV `actor_name` column (current members only, see search.ts). */
  display_name: string | null
  /** For the CSV `target_name` column: what the target was called then (named.ts). Null: it has no name for whoever asked. */
  target_name: string | null
}

export function exportEventRecord(row: ExportRow): AuditPlatformEventRecord {
  return {
    type: 'platform_event',
    timestamp: row.ts,
    id: row.id,
    orgId: row.org_id ?? null,
    actor: { type: row.actor_type, id: row.actor_id ?? null },
    action: row.action,
    target: row.target_type !== null && row.target_id !== null ? { type: row.target_type, id: row.target_id } : null,
    outcome: row.outcome as AuditPlatformEventRecord['outcome'],
    requestId: row.request_id ?? null,
    ip: row.ip ?? null,
    userAgent: row.user_agent ?? null,
    details: sortKeysDeep(row.details ?? {}) as Record<string, unknown>,
    chainSeq: Number(row.seq_text),
    chainHash: row.hash,
  }
}

export interface ExportHeaderInput {
  timestamp: string
  version: string
  scope: AuditExportScope
  requestedBy: { type: string; id: string | null }
  filters: Record<string, unknown>
  sealedThrough: { seq: number; at: string } | null
}

export function exportHeaderRecord(h: ExportHeaderInput): AuditPlatformExportHeader {
  return {
    type: 'audit_export',
    timestamp: h.timestamp,
    formatVersion: 1,
    app: { name: EXPORT_APP_NAME, version: h.version },
    scope: h.scope,
    requestedBy: h.requestedBy,
    filters: h.filters,
    sealedThrough: h.sealedThrough,
  }
}

export function exportFooterRecord(timestamp: string, platformEvents: number): AuditPlatformExportFooter {
  return { type: 'audit_export_end', timestamp, counts: { platformEvents } }
}

/** Chains the lines of one JSON Lines file. */
export class JsonlChain {
  private seq = 0
  private prevHash = AUDIT_GENESIS_HASH

  /** The next line of the file, with its newline. */
  line(record: object): string {
    this.seq++
    const { line, hash } = chainedLine(this.seq, this.prevHash, record as Record<string, unknown>)
    this.prevHash = hash
    return `${line}\n`
  }

  /** Lines written so far. */
  get lines(): number {
    return this.seq
  }

  /** The hash of the last line (the file's chain head). */
  get head(): string {
    return this.prevHash
  }
}

export const CSV_COLUMNS = [
  'seq',
  'timestamp',
  'actor_type',
  'actor_id',
  'actor_name',
  'action',
  'target_type',
  'target_id',
  'outcome',
  'ip',
  'user_agent',
  'request_id',
  'details',
  'chain_seq',
  'chain_hash',
  // At the end: programs may count the columns
  'target_name',
] as const

const csvLine = (cells: readonly unknown[], separator?: CsvSeparator): string => (separator ? csvLines([cells], separator) : `${cells.map(csvCell).join(',')}\n`)

/** `separator`: the file is for the spreadsheet of a person. Without one it is for programs. `timeZone`: the clock of its times. */
export const csvHeaderLine = (separator?: CsvSeparator, timeZone?: string): string =>
  (separator ? CSV_BEGIN : '') + csvLine(CSV_COLUMNS.map((column) => (column === 'timestamp' ? csvTimeHead(column, timeZone) : column)), separator)

const FORMULA_START = /^[=+\-@\t\r]/

/** `value` with `'` before every string (keys too) that a spreadsheet would read as a formula, at every depth. */
export function guardFormulaStrings(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return FORMULA_START.test(value) ? `'${value}` : value
  if (depth > 32 || value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map((v) => guardFormulaStrings(v, depth + 1))
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[guardFormulaStrings(k) as string] = guardFormulaStrings(v, depth + 1)
  return out
}

/** One CSV line (with its newline) for the `n`th event of the file. */
export function csvEventLine(n: number, row: ExportRow, separator?: CsvSeparator, timeZone?: string): string {
  const cells: Record<(typeof CSV_COLUMNS)[number], unknown> = {
    seq: n,
    timestamp: csvTimes(timeZone)(row.ts),
    actor_type: row.actor_type,
    actor_id: row.actor_id,
    actor_name: row.display_name,
    action: row.action,
    target_type: row.target_type,
    target_id: row.target_id,
    outcome: row.outcome,
    ip: row.ip,
    user_agent: row.user_agent,
    request_id: row.request_id,
    details: JSON.stringify(guardFormulaStrings(sortKeysDeep(row.details ?? {}))),
    chain_seq: Number(row.seq_text),
    chain_hash: row.hash,
    target_name: row.target_name,
  }
  return csvLine(CSV_COLUMNS.map((column) => cells[column]), separator)
}

/** `audit-<slug>-<from>-<to>.<ext>` with the UTC dates of the range (`audit-acme-2026-11-01-2026-11-29.jsonl`). */
export function exportFileName(slug: string, from: string, to: string, format: 'jsonl' | 'csv'): string {
  const day = (iso: string) => iso.slice(0, 10)
  const safeSlug = /^[a-z0-9-]{1,40}$/.test(slug) ? slug : 'org'
  return `audit-${safeSlug}-${day(from)}-${day(to)}.${format}`
}
