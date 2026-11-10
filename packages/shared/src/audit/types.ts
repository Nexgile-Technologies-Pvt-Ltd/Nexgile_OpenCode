/**
 * Audit export of sessions and tool calls (issue #81, Cowork CW-73): types shared by the
 * exporter, the app and the Settings page. Browser-safe (no Node imports).
 */

export type AuditExportFormat = 'jsonl' | 'csv'

export interface AuditExportOptions {
  /** Workspace ids to include; empty or missing means every workspace. */
  workspaceIds?: string[]
  /** Only activity at or after this time (ms since epoch). */
  from?: number
  /** Only activity at or before this time (ms since epoch). */
  to?: number
  /** Include message text and tool input and output (secrets in tool input are always redacted). */
  includeContent: boolean
  /** Include archived sessions (default true: an audit record should be complete). */
  includeArchived?: boolean
  format: AuditExportFormat
}

/** One record of the audit trail. Every record has a type and an ISO timestamp. */
export type AuditRecord =
  | AuditExportHeader
  | AuditSessionRecord
  | AuditMessageRecord
  | AuditToolCallRecord
  | AuditAutomationRunRecord
  | AuditPrivilegedActionRecord
  | AuditExportFooter

export interface AuditExportHeader {
  type: 'audit_export'
  timestamp: string
  formatVersion: 1
  app: { name: string; version: string }
  host: { hostname: string; platform: string; user: string }
  /** Signed-in Nexgile account, when there is one (#82) */
  account?: { id: string; email?: string }
  filters: {
    from?: string
    to?: string
    workspaceIds: string[]
    includeContent: boolean
    includeArchived: boolean
  }
}

export interface AuditSessionRecord {
  type: 'session'
  timestamp: string
  workspaceId: string
  workspaceName: string
  sessionId: string
  name?: string
  createdAt: string
  lastMessageAt?: string
  model?: string
  llmConnection?: string
  permissionMode?: string
  status?: string
  labels?: string[]
  archived: boolean
  flagged: boolean
  parentSessionId?: string
  workingDirectory?: string
  triggeredBy?: { automationId?: string; automationName?: string; event?: string }
  tokens: { input: number; output: number; cacheRead: number; cacheCreation: number; costUsd: number }
  messageCount: number
  toolCallCount: number
}

export interface AuditMessageRecord {
  type: 'message'
  timestamp: string
  workspaceId: string
  sessionId: string
  messageId: string
  role: string
  turnId?: string
  contentLength: number
  content?: string
  attachments?: string[]
  /** Error and info messages */
  level?: string
  errorCode?: string
}

export interface AuditToolCallRecord {
  type: 'tool_call'
  timestamp: string
  workspaceId: string
  sessionId: string
  messageId: string
  toolUseId?: string
  toolName: string
  parentToolUseId?: string
  status?: string
  isError: boolean
  durationMs?: number
  intent?: string
  /** Names of the input parameters (always present) */
  inputKeys: string[]
  /** Input with secret-looking fields redacted (content only) */
  input?: Record<string, unknown>
  resultLength: number
  result?: string
}

export interface AuditAutomationRunRecord {
  type: 'automation_run'
  timestamp: string
  workspaceId: string
  automationId: string
  ok: boolean
  sessionId?: string
  error?: string
  skipped?: string
  webhook?: { method?: string; url?: string; statusCode?: number; durationMs?: number }
  prompt?: string
}

export interface AuditPrivilegedActionRecord {
  type: 'privileged_action'
  timestamp: string
  event: string
  sessionId?: string
  details: Record<string, unknown>
}

export interface AuditExportFooter {
  type: 'audit_export_end'
  timestamp: string
  counts: AuditCounts
}

export interface AuditCounts {
  workspaces: number
  sessions: number
  messages: number
  toolCalls: number
  automationRuns: number
  privilegedActions: number
}

/** What the export returns to the app. */
export interface AuditExportResult {
  canceled?: boolean
  filePath?: string
  format?: AuditExportFormat
  counts?: AuditCounts
  /** SHA-256 of the exported file (also written next to it as <file>.sha256) */
  sha256?: string
  /** JSONL only: hash of the last record of the chain */
  chainHead?: string
}

export interface AuditVerifyResult {
  canceled?: boolean
  filePath?: string
  ok: boolean
  records: number
  /** 1-based line where the chain breaks */
  brokenAtLine?: number
  error?: string
  /** The .sha256 file next to it matches (undefined when there is none) */
  fileHashMatches?: boolean
  /** The file could not be read or checked at all: `error` says why, and nothing is known about its contents */
  couldNotCheck?: boolean
}
