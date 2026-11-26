/**
 * Audit export of sessions and tool calls (issue #81, Cowork CW-73).
 *
 * Reads what the app already keeps on disk (session JSONL files, automation history, the
 * privileged-action log) and writes one audit file:
 *
 * - JSONL: one record per line, in a SHA-256 hash chain. Each line carries `seq`, `prevHash`
 *   and `hash` = sha256(prevHash + the line's JSON without `hash`), so a removed, reordered
 *   or edited line breaks the chain (see verifyAuditJsonl).
 * - CSV: one row per record, for spreadsheets.
 *
 * Both get a `<file>.sha256` file next to them (`sha256sum -c` compatible).
 *
 * Secrets: values under secret-looking keys (token, password, api_key, authorization, …) in
 * tool input are always redacted. Message text, tool input and tool output are only included
 * when `includeContent` is on.
 */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { open, readFile, writeFile } from 'node:fs/promises'
import { hostname, platform, userInfo } from 'node:os'
import { basename, join } from 'node:path'
import type { Workspace } from '@nexgile/core/types'
import { AUTOMATIONS_HISTORY_FILE } from '../automations/constants.ts'
import { listSessions, loadSession } from '../sessions/storage.ts'
import type { StoredMessage, StoredSession } from '../sessions/types.ts'
import { redactSensitiveValues } from '../utils/redaction.ts'
import type {
  AuditCounts,
  AuditExportHeader,
  AuditExportOptions,
  AuditExportResult,
  AuditRecord,
  AuditToolCallRecord,
  AuditVerifyResult,
} from './types.ts'

export const AUDIT_GENESIS_HASH = '0'.repeat(64)

/** Longest content string per field (tool output can be huge). */
export const AUDIT_MAX_CONTENT_CHARS = 100_000

export interface AuditSources {
  workspaces: Pick<Workspace, 'id' | 'name' | 'rootPath'>[]
  /** ~/.nexgile-opencode/logs/privileged-actions.jsonl */
  privilegedActionsLog?: string
  app: { name: string; version: string }
  account?: { id: string; email?: string }
  now?: () => number
}

const iso = (ms: number | undefined): string | undefined => (ms === undefined || !Number.isFinite(ms) ? undefined : new Date(ms).toISOString())

function inRange(ms: number | undefined, options: AuditExportOptions): boolean {
  if (ms === undefined) return true
  if (options.from !== undefined && ms < options.from) return false
  if (options.to !== undefined && ms > options.to) return false
  return true
}

function clip(text: string): string {
  return text.length > AUDIT_MAX_CONTENT_CHARS ? `${text.slice(0, AUDIT_MAX_CONTENT_CHARS)}…[truncated ${text.length - AUDIT_MAX_CONTENT_CHARS} chars]` : text
}

function readJsonl(path: string): Record<string, unknown>[] {
  if (!existsSync(path)) return []
  const out: Record<string, unknown>[] = []
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line.trim()) continue
    try {
      const value = JSON.parse(line)
      if (value && typeof value === 'object') out.push(value as Record<string, unknown>)
    } catch {
      // a torn last line of a log being written: skip it
    }
  }
  return out
}

function sessionActivity(session: StoredSession): { start: number; end: number } {
  const stamps = session.messages.map(m => m.timestamp).filter((t): t is number => typeof t === 'number')
  return {
    start: Math.min(session.createdAt, ...stamps),
    end: Math.max(session.lastMessageAt ?? session.createdAt, ...stamps),
  }
}

function toolRecord(workspaceId: string, session: StoredSession, message: StoredMessage, includeContent: boolean): AuditToolCallRecord {
  const input = message.toolInput ?? {}
  const result = message.toolResult ?? ''
  return {
    type: 'tool_call',
    timestamp: iso(message.timestamp ?? session.createdAt)!,
    workspaceId,
    sessionId: session.id,
    messageId: message.id,
    toolUseId: message.toolUseId,
    toolName: message.toolName ?? 'unknown',
    parentToolUseId: message.parentToolUseId,
    status: message.toolStatus,
    isError: Boolean(message.isError || message.toolStatus === 'error'),
    durationMs: message.toolDuration,
    intent: includeContent ? message.toolIntent : undefined,
    inputKeys: Object.keys(input),
    input: includeContent ? (redactSensitiveValues(input) as Record<string, unknown>) : undefined,
    resultLength: result.length,
    result: includeContent ? clip(result) : undefined,
  }
}

/**
 * Every audit record for the options, header first and footer last.
 * Sessions are ordered by creation time; each session record is followed by its messages and
 * tool calls in transcript order.
 */
export function* collectAuditRecords(sources: AuditSources, options: AuditExportOptions): Generator<AuditRecord> {
  const now = sources.now ?? Date.now
  const includeArchived = options.includeArchived ?? true
  const wanted = options.workspaceIds?.length ? new Set(options.workspaceIds) : null
  const workspaces = sources.workspaces.filter(w => !wanted || wanted.has(w.id))
  const counts: AuditCounts = { workspaces: workspaces.length, sessions: 0, messages: 0, toolCalls: 0, automationRuns: 0, privilegedActions: 0 }

  let user = ''
  try { user = userInfo().username } catch { /* no user name on this system */ }
  const header: AuditExportHeader = {
    type: 'audit_export',
    timestamp: new Date(now()).toISOString(),
    formatVersion: 1,
    app: sources.app,
    host: { hostname: hostname(), platform: platform(), user },
    ...(sources.account ? { account: sources.account } : {}),
    filters: {
      from: iso(options.from),
      to: iso(options.to),
      workspaceIds: workspaces.map(w => w.id),
      includeContent: options.includeContent,
      includeArchived,
    },
  }
  yield header

  const exportedSessions = new Set<string>()
  for (const workspace of workspaces) {
    const sessions: StoredSession[] = []
    for (const meta of listSessions(workspace.rootPath)) {
      const session = loadSession(workspace.rootPath, meta.id)
      if (!session) continue
      if (session.isArchived && !includeArchived) continue
      const activity = sessionActivity(session)
      if (options.from !== undefined && activity.end < options.from) continue
      if (options.to !== undefined && activity.start > options.to) continue
      sessions.push(session)
    }
    sessions.sort((a, b) => a.createdAt - b.createdAt)

    for (const session of sessions) {
      // Transient progress lines (status) are not part of the record
      const messages = session.messages.filter(m => m.type !== 'status' && inRange(m.timestamp, options))
      const tools = messages.filter(m => m.type === 'tool')
      counts.sessions++
      exportedSessions.add(session.id)
      yield {
        type: 'session',
        timestamp: iso(session.createdAt)!,
        workspaceId: workspace.id,
        workspaceName: workspace.name,
        sessionId: session.id,
        name: session.name,
        createdAt: iso(session.createdAt)!,
        lastMessageAt: iso(session.lastMessageAt),
        model: session.model,
        llmConnection: session.llmConnection,
        permissionMode: session.permissionMode,
        status: session.sessionStatus,
        labels: session.labels,
        archived: Boolean(session.isArchived),
        flagged: Boolean(session.isFlagged),
        parentSessionId: session.parentSessionId,
        workingDirectory: session.workingDirectory,
        triggeredBy: session.triggeredBy
          ? { automationId: session.triggeredBy.automationId, automationName: session.triggeredBy.automationName, event: session.triggeredBy.event }
          : undefined,
        tokens: {
          input: session.tokenUsage?.inputTokens ?? 0,
          output: session.tokenUsage?.outputTokens ?? 0,
          cacheRead: session.tokenUsage?.cacheReadTokens ?? 0,
          cacheCreation: session.tokenUsage?.cacheCreationTokens ?? 0,
          costUsd: session.tokenUsage?.costUsd ?? 0,
        },
        messageCount: messages.length - tools.length,
        toolCallCount: tools.length,
      }

      for (const message of messages) {
        if (message.type === 'tool') {
          counts.toolCalls++
          yield toolRecord(workspace.id, session, message, options.includeContent)
          continue
        }
        counts.messages++
        yield {
          type: 'message',
          timestamp: iso(message.timestamp ?? session.createdAt)!,
          workspaceId: workspace.id,
          sessionId: session.id,
          messageId: message.id,
          role: message.type,
          turnId: message.turnId,
          contentLength: message.content?.length ?? 0,
          content: options.includeContent ? clip(message.content ?? '') : undefined,
          attachments: message.attachments?.length ? message.attachments.map(a => a.name) : undefined,
          level: message.infoLevel,
          errorCode: message.errorCode,
        }
      }
    }

    for (const run of readJsonl(join(workspace.rootPath, AUTOMATIONS_HISTORY_FILE))) {
      const ts = typeof run.ts === 'number' ? run.ts : undefined
      if (!inRange(ts, options)) continue
      const webhook = run.webhook && typeof run.webhook === 'object' ? run.webhook as Record<string, unknown> : undefined
      counts.automationRuns++
      yield {
        type: 'automation_run',
        timestamp: iso(ts) ?? header.timestamp,
        workspaceId: workspace.id,
        automationId: String(run.id ?? ''),
        ok: Boolean(run.ok),
        sessionId: typeof run.sessionId === 'string' ? run.sessionId : undefined,
        error: typeof run.error === 'string' ? run.error : (typeof webhook?.error === 'string' ? webhook.error : undefined),
        skipped: typeof run.skipped === 'string' ? run.skipped : undefined,
        webhook: webhook
          ? { method: webhook.method as string | undefined, url: webhook.url as string | undefined, statusCode: webhook.statusCode as number | undefined, durationMs: webhook.durationMs as number | undefined }
          : undefined,
        prompt: options.includeContent && typeof run.prompt === 'string' ? run.prompt : undefined,
      }
    }
  }

  if (sources.privilegedActionsLog) {
    for (const entry of readJsonl(sources.privilegedActionsLog)) {
      const ms = typeof entry.timestamp === 'string' ? Date.parse(entry.timestamp) : undefined
      if (!inRange(ms, options)) continue
      const { timestamp: _t, event, sessionId, ...details } = entry
      // Limited to some workspaces: only actions of their sessions
      if (wanted && !(typeof sessionId === 'string' && exportedSessions.has(sessionId))) continue
      counts.privilegedActions++
      yield {
        type: 'privileged_action',
        timestamp: iso(ms) ?? header.timestamp,
        event: String(event ?? 'unknown'),
        sessionId: typeof sessionId === 'string' ? sessionId : undefined,
        details: redactSensitiveValues(details),
      }
    }
  }

  yield { type: 'audit_export_end', timestamp: new Date(now()).toISOString(), counts }
}

// ============================================================================
// Writing
// ============================================================================

/** Drop undefined fields so lines are compact and stable. */
function compact<T extends object>(record: T): T {
  return JSON.parse(JSON.stringify(record)) as T
}

export function chainHash(prevHash: string, unhashedLine: string): string {
  return createHash('sha256').update(prevHash).update(unhashedLine).digest('hex')
}

const CSV_COLUMNS = [
  'seq', 'type', 'timestamp', 'workspace_id', 'session_id', 'session_name', 'role', 'tool_name', 'tool_use_id',
  'status', 'is_error', 'duration_ms', 'model', 'content_length', 'content', 'details',
] as const

function csvCell(value: unknown): string {
  if (value === undefined || value === null) return ''
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  // Neutralize spreadsheet formulas (CSV injection) and quote when needed
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

function csvRow(seq: number, record: AuditRecord): string {
  const r = record as Record<string, any>
  const known = new Set(['type', 'timestamp', 'workspaceId', 'sessionId', 'name', 'role', 'toolName', 'toolUseId', 'status', 'isError', 'durationMs', 'model', 'contentLength', 'content', 'result', 'resultLength'])
  const details: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(r)) if (!known.has(k) && v !== undefined) details[k] = v
  const row = {
    seq,
    type: r.type,
    timestamp: r.timestamp,
    workspace_id: r.workspaceId,
    session_id: r.sessionId,
    session_name: r.type === 'session' ? r.name : undefined,
    role: r.role,
    tool_name: r.toolName,
    tool_use_id: r.toolUseId,
    status: r.type === 'session' ? r.status : r.status ?? (r.type === 'automation_run' ? (r.ok ? 'ok' : 'failed') : undefined),
    is_error: r.isError,
    duration_ms: r.durationMs,
    model: r.model,
    content_length: r.contentLength ?? r.resultLength,
    content: r.content ?? r.result,
    details: Object.keys(details).length > 0 ? details : undefined,
  }
  return CSV_COLUMNS.map(c => csvCell(row[c])).join(',')
}

/** Write the audit file (and `<file>.sha256`). */
export async function writeAuditExport(filePath: string, sources: AuditSources, options: AuditExportOptions): Promise<AuditExportResult> {
  const fileHash = createHash('sha256')
  const handle = await open(filePath, 'w')
  let counts: AuditCounts | undefined
  let prevHash = AUDIT_GENESIS_HASH
  let seq = 0
  try {
    const write = async (text: string) => {
      fileHash.update(text)
      await handle.write(text)
    }
    if (options.format === 'csv') await write(`${CSV_COLUMNS.join(',')}\n`)
    for (const raw of collectAuditRecords(sources, options)) {
      const record = compact(raw)
      seq++
      if (record.type === 'audit_export_end') counts = record.counts
      if (options.format === 'csv') {
        await write(`${csvRow(seq, record)}\n`)
      } else {
        const unhashed = JSON.stringify({ seq, prevHash, ...record })
        const hash = chainHash(prevHash, unhashed)
        await write(`${unhashed.slice(0, -1)},"hash":"${hash}"}\n`)
        prevHash = hash
      }
    }
  } finally {
    await handle.close()
  }
  const sha256 = fileHash.digest('hex')
  await writeFile(`${filePath}.sha256`, `${sha256}  ${basename(filePath)}\n`, 'utf8')
  return { filePath, format: options.format, counts, sha256, chainHead: options.format === 'jsonl' ? prevHash : undefined }
}

/** Check a JSONL audit file's hash chain (and its .sha256 file when there is one). */
export async function verifyAuditFile(filePath: string): Promise<AuditVerifyResult> {
  const text = await readFile(filePath, 'utf8')
  const result = verifyAuditJsonl(text)
  const shaPath = `${filePath}.sha256`
  if (existsSync(shaPath)) {
    const expected = readFileSync(shaPath, 'utf8').trim().split(/\s+/)[0]
    result.fileHashMatches = createHash('sha256').update(text).digest('hex') === expected
    if (!result.fileHashMatches) result.ok = false
  }
  return { filePath, ...result }
}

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
