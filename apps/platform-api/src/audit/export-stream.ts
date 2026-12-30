/**
 * The streaming audit export (PLT-10 step 9): the sealed rows of one organisation's chain, in `seq` order, read in
 * pages of `AUDIT_EXPORT_PAGE_ROWS` rows, each page in its own short `withOrg` transaction.
 *
 * Before the first byte: take the organisation's export lock (`audit_export_locks`, migration 0008; 409
 * `export_running` while another export holds it), read the chain head (the header's `sealedThrough`: rows sealed
 * later are not in the file), and count the rows with their lowest and highest `seq` (409 `export_too_large` past
 * `AUDIT_EXPORT_MAX_ROWS`). Pages then walk `seq` from the lowest to the highest in windows of
 * `pageRows × AUDIT_EXPORT_SEQ_WINDOW_FACTOR` positions: each page query is a bounded range of the (chain_id, seq)
 * index whatever the planner thinks of the time range, so an export costs about one pass over its part of the chain
 * (without the windows, PostgreSQL may read the whole range and sort it for every page).
 * While streaming: each page refreshes the lock's heartbeat; a lock taken over (its heartbeat was more than a minute
 * old) ends the export with an error.
 * At the end, exactly once: the lock is released and `audit.exported` is recorded in the organisation's log, with
 * outcome `success` when the last line was produced, `failure` when the client went away (`cancel`, or the request's
 * signal) or a page failed; `audit_exports_total{format,result}` counts it. A server that dies mid-export leaves the
 * lock to expire and no `audit.exported` row.
 *
 * Bun 1.3.10 pulls a response body as fast as the server produces it, whether the client reads or not (no
 * backpressure; reported on #401), so an export is produced at database pace and held in memory until sent. The row
 * cap, one export per organisation and 5 an hour bound that.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { CsvSeparator } from '@nexgile/shared/audit/csv'
import { ApiError } from '../http/errors.ts'
import type { Logger } from '../observability/logger.ts'
import { csvEventLine, csvHeaderLine, exportEventRecord, exportFileName, exportFooterRecord, exportHeaderRecord, JsonlChain, type ExportRow } from './export-format.ts'
import { actionMatch, displayNames, filtersRecord, planWithValues, tokenNames, writtenName, type AuditFilters } from './search.ts'
import type { AuditActorType, AuditMetrics, AuditSink } from './sink.ts'

export const AUDIT_EXPORT_PAGE_ROWS = 1000
/** Each page reads at most this many chain positions (`seq`) per page row, so it is a short walk of the seq index. */
export const AUDIT_EXPORT_SEQ_WINDOW_FACTOR = 10
export const AUDIT_EXPORT_MAX_ROWS = 1_000_000
/** A lock whose heartbeat is older than this belongs to a server that stopped; the next export takes it over. */
export const AUDIT_EXPORT_LOCK_STALE_SECONDS = 60
/**
 * The table and columns each exported record carries (`readRows`), for OPS-07's list of what a data export holds
 * (privacy/export-tables.ts); the chain id is the organisation's and the previous hash the record before's `hash`.
 */
export const AUDIT_EXPORT_COLUMNS = {
  table: 'audit_events',
  columns: ['id', 'org_id', 'occurred_at', 'actor_type', 'actor_id', 'action', 'target_type', 'target_id', 'outcome', 'request_id', 'ip', 'user_agent', 'details', 'seq', 'hash'],
} as const

export type AuditExportResult = 'success' | 'aborted' | 'error'

export interface AuditExportOptions {
  db: Db
  sink: AuditSink
  metrics: AuditMetrics
  log: Logger
  orgId: string
  format: 'jsonl' | 'csv'
  /** The CSV file is for the spreadsheet of a person. */
  separator?: CsvSeparator | undefined
  filters: AuditFilters
  actor: { type: AuditActorType; id: string | null }
  request: { ip: string | null; userAgent: string | null; requestId: string | null }
  /** The service version, for the header's `app.version`. */
  version: string
  now: () => number
  /** The request's signal: an aborted request ends the export as `failure`. */
  signal?: AbortSignal
  pageRows?: number
  maxRows?: number
  /** Called once with the result, after the lock is released and `audit.exported` written (tests wait on it). */
  onFinished?: (result: AuditExportResult, rows: number) => void
}

export interface AuditExportStream {
  body: ReadableStream<Uint8Array>
  contentType: 'application/x-ndjson' | 'text/csv'
  fileName: string
  /** Rows the file will hold. */
  rows: number
}

/** An export's range always has an end (the route requires `to`). */
function rangeEnd(f: AuditFilters): string {
  if (f.to === null) throw new TypeError('audit export: the range has no end')
  return f.to
}

const exportRunning = () => new ApiError('conflict', 'An export of this organisation is running; try again when it has finished.', { details: { reason: 'export_running' } })

/**
 * Up to `limit` sealed rows of the chain with `afterSeq < seq <= untilSeq`, in the range and matching the filters.
 * The columns are those of `CHAIN_ROW_COLUMNS` (canonical.ts), so each record carries what the chain hashed.
 */
async function readRows(tx: OrgTx, f: AuditFilters, page: { afterSeq: number; untilSeq: number; limit: number }): Promise<ExportRow[]> {
  const m = actionMatch(f.actions)
  const to = rangeEnd(f)
  return tx.named('audit.export_page')<ExportRow>`
    select e.id, e.org_id, to_char(e.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as ts, e.actor_type, e.actor_id,
      e.action, e.target_type, e.target_id, e.outcome, e.request_id, host(e.ip) as ip, e.user_agent, e.details,
      e.seq::text as seq_text, e.hash, null::text as display_name
    from audit_events e
    where e.chain_id = ${tx.orgId} and e.org_id = ${tx.orgId}
      and e.seq > ${page.afterSeq}::bigint and e.seq <= ${page.untilSeq}::bigint
      and e.occurred_at >= ${f.from}::timestamptz and e.occurred_at < ${to}::timestamptz
      and (${m.one}::text is null or e.action = ${m.one}::text)
      and (not ${m.set}::boolean or e.action = any(${m.exact}::text[])
           or exists (select 1 from unnest(${m.prefixes}::text[]) as pre(p) where starts_with(e.action, pre.p)))
      and (${f.actorType}::text is null or e.actor_type = ${f.actorType}::text)
      and (${f.actorId}::text is null or e.actor_id = ${f.actorId}::text)
      and (${f.targetType}::text is null or e.target_type = ${f.targetType}::text)
      and (${f.targetId}::text is null or e.target_id = ${f.targetId}::text)
      and (${f.outcome}::text is null or e.outcome = ${f.outcome}::text)
    order by e.seq
    limit ${page.limit}`
}

/**
 * Rows an export of `f` would hold, counting at most `cap` (enough to tell "too large"), and their lowest and highest
 * `seq` (exact whenever the count is within the cap).
 */
async function countRows(tx: OrgTx, f: AuditFilters, throughSeq: number, cap: number): Promise<{ rows: number; firstSeq: number; lastSeq: number }> {
  const m = actionMatch(f.actions)
  const to = rangeEnd(f)
  const [row] = await tx.named('audit.export_count')<{ n: string; lo: string | null; hi: string | null }>`
    select count(*)::text as n, min(x.seq)::text as lo, max(x.seq)::text as hi from (
      select e.seq from audit_events e
      where e.chain_id = ${tx.orgId} and e.org_id = ${tx.orgId}
        and e.seq > 0 and e.seq <= ${throughSeq}::bigint
        and e.occurred_at >= ${f.from}::timestamptz and e.occurred_at < ${to}::timestamptz
        and (${m.one}::text is null or e.action = ${m.one}::text)
        and (not ${m.set}::boolean or e.action = any(${m.exact}::text[])
             or exists (select 1 from unnest(${m.prefixes}::text[]) as pre(p) where starts_with(e.action, pre.p)))
        and (${f.actorType}::text is null or e.actor_type = ${f.actorType}::text)
        and (${f.actorId}::text is null or e.actor_id = ${f.actorId}::text)
        and (${f.targetType}::text is null or e.target_type = ${f.targetType}::text)
        and (${f.targetId}::text is null or e.target_id = ${f.targetId}::text)
        and (${f.outcome}::text is null or e.outcome = ${f.outcome}::text)
      limit ${cap + 1}
    ) x`
  return { rows: Number(row?.n ?? 0), firstSeq: Number(row?.lo ?? 0), lastSeq: Number(row?.hi ?? 0) }
}

/**
 * Take the lock, check the size and return the stream (the caller answers with it). Throws 409 `export_running` or
 * `export_too_large` before anything is streamed; the lock is released on every path.
 */
export async function startAuditExport(o: AuditExportOptions): Promise<AuditExportStream> {
  const pageRows = o.pageRows ?? AUDIT_EXPORT_PAGE_ROWS
  const maxRows = o.maxRows ?? AUDIT_EXPORT_MAX_ROWS
  const exportId = Bun.randomUUIDv7()
  const f = o.filters
  rangeEnd(f)

  const acquired = await o.db.withOrg(
    o.orgId,
    (tx) => tx.named('audit.export_lock')<{ export_id: string }>`
      insert into audit_export_locks (org_id, export_id, format) values (${tx.orgId}, ${exportId}, ${o.format})
      on conflict (org_id) do update set export_id = excluded.export_id, format = excluded.format, started_at = now(), heartbeat_at = now()
        where audit_export_locks.heartbeat_at < now() - ${AUDIT_EXPORT_LOCK_STALE_SECONDS}::int * interval '1 second'
      returning export_id`,
    { name: 'audit.export_lock' },
  )
  if (acquired.length === 0) {
    o.metrics.exports.inc({ format: o.format, result: 'running' })
    throw exportRunning()
  }

  const release = () =>
    o.db.withOrg(o.orgId, (tx) => tx.named('audit.export_unlock')`delete from audit_export_locks where org_id = ${tx.orgId} and export_id = ${exportId}`, { name: 'audit.export_unlock' })

  let prepared: { slug: string; sealedThrough: { seq: number; at: string } | null; rows: number; firstSeq: number; lastSeq: number }
  try {
    prepared = await o.db.withOrg(
      o.orgId,
      async (tx) => {
        await planWithValues(tx)
        const [org] = await tx.named('audit.export_org')<{ slug: string }>`select slug from organizations where id = ${tx.orgId}`
        const [head] = await tx.named('audit.export_head')<{ seq: string; at: Date }>`
          select h.seq::text as seq, coalesce(e.sealed_at, h.updated_at) as at
          from audit_chain_heads h left join audit_events e on e.chain_id = h.chain_id and e.seq = h.seq
          where h.chain_id = ${tx.orgId}`
        const throughSeq = head ? Number(head.seq) : 0
        const sealedThrough = head && throughSeq > 0 ? { seq: throughSeq, at: head.at.toISOString() } : null
        const counted = throughSeq > 0 ? await countRows(tx, f, throughSeq, maxRows) : { rows: 0, firstSeq: 0, lastSeq: 0 }
        return { slug: org?.slug ?? 'org', sealedThrough, ...counted }
      },
      { name: 'audit.export_prepare' },
    )
  } catch (err) {
    await release().catch(() => undefined)
    throw err
  }
  if (prepared.rows > maxRows) {
    await release().catch(() => undefined)
    o.metrics.exports.inc({ format: o.format, result: 'too_large' })
    throw new ApiError('conflict', `The export would hold more than ${maxRows.toLocaleString('en-US')} rows; narrow the range or the filters.`, {
      details: { reason: 'export_too_large', maxRows },
    })
  }

  // The rows lie in firstSeq..lastSeq (none when rows is 0); pages walk that span in windows.
  const lastSeq = prepared.rows > 0 ? prepared.lastSeq : 0
  const seqWindow = Math.max(1, pageRows * AUDIT_EXPORT_SEQ_WINDOW_FACTOR)
  const encoder = new TextEncoder()
  const chain = new JsonlChain()
  const iso = () => new Date(o.now()).toISOString()
  let afterSeq = prepared.rows > 0 ? prepared.firstSeq - 1 : 0
  let written = 0
  let phase: 'header' | 'rows' | 'footer' | 'done' = 'header'
  let finished = false

  const finish = async (result: AuditExportResult, err?: unknown): Promise<void> => {
    if (finished) return
    finished = true
    o.signal?.removeEventListener('abort', onAbort)
    try {
      await release()
    } catch (e) {
      o.log.error('Audit export: the export lock was not released (it expires in a minute)', { event: 'audit_export_unlock_failed', error: (e as Error).message })
    }
    try {
      await o.db.withOrg(
        o.orgId,
        (tx) =>
          o.sink.record(
            {
              action: 'audit.exported',
              orgId: o.orgId,
              actor: o.actor,
              target: { type: 'organization', id: o.orgId },
              outcome: result === 'success' ? 'success' : 'failure',
              details: { format: o.format, from: f.from, to: rangeEnd(f), filters: filtersRecord(f), rows: written },
              ip: o.request.ip,
              userAgent: o.request.userAgent,
              requestId: o.request.requestId,
            },
            tx,
          ),
        { name: 'audit.export_record' },
      )
    } catch (e) {
      o.log.error('Audit export: audit.exported was not recorded', { event: 'audit_export_unrecorded', result, rows: written, error: (e as Error).message })
    }
    o.metrics.exports.inc({ format: o.format, result })
    const fields = { event: 'audit_export', result, format: o.format, rows: written, expected_rows: prepared.rows }
    if (result === 'error') o.log.error('Audit export failed', { ...fields, error: err instanceof Error ? err.message : String(err) })
    else o.log.info('Audit export ended', fields)
    o.onFinished?.(result, written)
  }
  let controllerOf: ReadableStreamDefaultController<Uint8Array> | null = null
  // The request went away while the body was still open: end it (a pull after this never runs) and record the failure.
  const onAbort = () => {
    void finish('aborted')
    try {
      controllerOf?.error(new Error('the request was aborted'))
    } catch {
      // already closed
    }
  }
  if (o.signal?.aborted) {
    await finish('aborted')
    throw new ApiError('unavailable', 'The request was cancelled.')
  }
  o.signal?.addEventListener('abort', onAbort, { once: true })

  const readPage = () =>
    o.db.withOrg(
      o.orgId,
      async (tx) => {
        const beat = await tx.named('audit.export_heartbeat')`
          update audit_export_locks set heartbeat_at = now() where org_id = ${tx.orgId} and export_id = ${exportId} returning 1`
        if (beat.length === 0) throw new Error('the export lock was taken over by another export')
        await planWithValues(tx)
        const rows = await readRows(tx, f, { afterSeq, untilSeq: Math.min(afterSeq + seqWindow, lastSeq), limit: pageRows })
        // Names only for the CSV's actor_name column (JSON Lines holds ids only).
        if (o.format === 'csv' && rows.length > 0) {
          const [names, tokens] = [await displayNames(tx, rows), await tokenNames(tx, rows)]
          for (const row of rows) row.display_name = writtenName(names, tokens, row)
        }
        return rows
      },
      { name: 'audit.export_read' },
    )

  const body = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        controllerOf = controller
      },
      // Each pull enqueues something or closes the stream: a pull that returned with nothing would never be called
      // again while a read waits (a page of rows that the filters leave empty goes straight on to the footer).
      async pull(controller) {
        if (finished) return
        try {
          for (;;) {
            if (phase === 'header') {
              phase = 'rows'
              if (o.format === 'csv') controller.enqueue(encoder.encode(csvHeaderLine(o.separator)))
              else {
                const header = exportHeaderRecord({
                  timestamp: iso(),
                  version: o.version,
                  scope: { kind: 'organization', orgId: o.orgId, orgSlug: prepared.slug },
                  requestedBy: o.actor,
                  filters: { from: f.from, to: rangeEnd(f), ...filtersRecord(f) },
                  sealedThrough: prepared.sealedThrough,
                })
                controller.enqueue(encoder.encode(chain.line(header)))
              }
              return
            }
            if (phase === 'rows') {
              if (afterSeq >= lastSeq) {
                phase = 'footer'
                continue
              }
              const windowEnd = Math.min(afterSeq + seqWindow, lastSeq)
              const rows = await readPage()
              if (finished) return
              // A full page may leave rows in the window; otherwise the window is done.
              afterSeq = rows.length === pageRows ? Number(rows[rows.length - 1]!.seq_text) : windowEnd
              if (rows.length === 0) continue
              let text = ''
              for (const row of rows) {
                written++
                text += o.format === 'csv' ? csvEventLine(written, row, o.separator) : chain.line(exportEventRecord(row))
              }
              controller.enqueue(encoder.encode(text))
              return
            }
            if (phase === 'footer') {
              phase = 'done'
              if (o.format === 'jsonl') controller.enqueue(encoder.encode(chain.line(exportFooterRecord(iso(), written))))
              controller.close()
              await finish('success')
            }
            return
          }
        } catch (err) {
          if (finished) return
          try {
            controller.error(err)
          } catch {
            // already closed by the client
          }
          await finish('error', err)
        }
      },
      async cancel() {
        await finish('aborted')
      },
    },
    { highWaterMark: 1 },
  )

  return {
    body,
    contentType: o.format === 'csv' ? 'text/csv' : 'application/x-ndjson',
    fileName: exportFileName(prepared.slug, f.from, rangeEnd(f), o.format),
    rows: prepared.rows,
  }
}
