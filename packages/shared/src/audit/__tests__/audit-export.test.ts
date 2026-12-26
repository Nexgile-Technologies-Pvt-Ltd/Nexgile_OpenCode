import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { saveSession } from '../../sessions/storage.ts'
import type { StoredSession } from '../../sessions/types.ts'
import { AUTOMATIONS_HISTORY_FILE } from '../../automations/constants.ts'
import { collectAuditRecords, verifyAuditFile, verifyAuditJsonl, writeAuditExport, type AuditSources } from '../export.ts'
import type { AuditExportOptions, AuditRecord } from '../types.ts'

const T = Date.UTC(2026, 10, 9, 12, 0, 0)

function session(rootPath: string, id: string, overrides: Partial<StoredSession> = {}): StoredSession {
  return {
    id,
    workspaceRootPath: rootPath,
    name: `Session ${id}`,
    createdAt: T,
    lastUsedAt: T + 60_000,
    lastMessageAt: T + 60_000,
    model: 'deepseek-chat',
    llmConnection: 'deepseek',
    permissionMode: 'ask',
    sessionStatus: 'todo',
    messages: [
      { id: `${id}-u1`, type: 'user', content: 'Read the payroll file', timestamp: T + 1_000, attachments: [{ name: 'payroll.csv' } as never] },
      { id: `${id}-t1`, type: 'tool', content: '', toolName: 'Read', toolUseId: `${id}-tu1`, toolInput: { file_path: '/hr/payroll.csv', api_key: 'sk-live-123' }, toolResult: 'alice,100000', toolStatus: 'completed', toolDuration: 12, timestamp: T + 2_000 },
      { id: `${id}-t2`, type: 'tool', content: '', toolName: 'Bash', toolUseId: `${id}-tu2`, toolInput: { command: 'rm -rf /' }, toolResult: 'denied', toolStatus: 'error', isError: true, timestamp: T + 3_000, parentToolUseId: `${id}-tu1` },
      { id: `${id}-s1`, type: 'status', content: 'Compacting…', timestamp: T + 3_500 },
      { id: `${id}-a1`, type: 'assistant', content: 'Alice earns 100000.', timestamp: T + 4_000, turnId: 'turn-1' },
      { id: `${id}-e1`, type: 'error', content: 'Rate limited', timestamp: T + 5_000, errorCode: 'rate_limited' },
    ],
    tokenUsage: { inputTokens: 1000, outputTokens: 200, totalTokens: 1200, contextTokens: 900, costUsd: 0.01, cacheReadTokens: 500 },
    ...overrides,
  } as StoredSession
}

let dir: string
let wsA: string
let wsB: string
let sources: AuditSources

beforeEach(async () => {
  dir = join(tmpdir(), `audit-export-${Date.now()}-${Math.random().toString(36).slice(2)}`)
  wsA = join(dir, 'ws-a')
  wsB = join(dir, 'ws-b')
  mkdirSync(wsA, { recursive: true })
  mkdirSync(wsB, { recursive: true })
  await saveSession(session(wsA, 's1'))
  await saveSession(session(wsA, 's2', { isArchived: true, createdAt: T + 100_000, lastMessageAt: T + 100_000, messages: [] }))
  await saveSession(session(wsB, 's3', { createdAt: T - 10 * 86_400_000, lastMessageAt: T - 10 * 86_400_000, messages: [{ id: 'old', type: 'user', content: 'old', timestamp: T - 10 * 86_400_000 }] }))
  writeFileSync(join(wsA, AUTOMATIONS_HISTORY_FILE), [
    JSON.stringify({ id: 'daily-report', ts: T + 7_000, ok: true, sessionId: 's1', prompt: 'Write the daily report' }),
    JSON.stringify({ id: 'notify', ts: T + 8_000, ok: false, webhook: { method: 'POST', url: 'https://hooks.example/x', statusCode: 500, durationMs: 30, error: 'HTTP 500' } }),
    '{"torn": ',
  ].join('\n'))
  const privileged = join(dir, 'privileged-actions.jsonl')
  writeFileSync(privileged, [
    JSON.stringify({ timestamp: new Date(T + 9_000).toISOString(), event: 'privileged_approved', sessionId: 's1', requestId: 'r1', password: 'hunter2' }),
    JSON.stringify({ timestamp: new Date(T + 9_500).toISOString(), event: 'privileged_denied', sessionId: 's3', requestId: 'r2' }),
  ].join('\n'))
  sources = {
    workspaces: [{ id: 'A', name: 'Alpha', rootPath: wsA }, { id: 'B', name: 'Beta', rootPath: wsB }],
    privilegedActionsLog: privileged,
    app: { name: 'Nexgile Code', version: '1.2.3' },
    now: () => T + 86_400_000,
  }
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

const all = (options: Partial<AuditExportOptions> = {}): AuditRecord[] =>
  [...collectAuditRecords(sources, { includeContent: false, format: 'jsonl', ...options })]

describe('collectAuditRecords', () => {
  it('records sessions, messages, tool calls, automation runs and privileged actions with a header and footer', () => {
    const records = all()
    expect(records[0]!.type).toBe('audit_export')
    expect(records.at(-1)!.type).toBe('audit_export_end')
    const end = records.at(-1) as Extract<AuditRecord, { type: 'audit_export_end' }>
    expect(end.counts).toEqual({ workspaces: 2, sessions: 3, messages: 4, toolCalls: 2, automationRuns: 2, privilegedActions: 2 })

    const s1 = records.find(r => r.type === 'session' && r.sessionId === 's1') as Extract<AuditRecord, { type: 'session' }>
    expect(s1).toMatchObject({
      workspaceId: 'A', workspaceName: 'Alpha', name: 'Session s1', model: 'deepseek-chat', llmConnection: 'deepseek',
      permissionMode: 'ask', archived: false, messageCount: 3, toolCallCount: 2,
      tokens: { input: 1000, output: 200, cacheRead: 500, cacheCreation: 0, costUsd: 0.01 },
      createdAt: new Date(T).toISOString(),
    })
    const tools = records.filter(r => r.type === 'tool_call' && r.sessionId === 's1') as Extract<AuditRecord, { type: 'tool_call' }>[]
    expect(tools.map(t => [t.toolName, t.isError, t.status])).toEqual([['Read', false, 'completed'], ['Bash', true, 'error']])
    expect(tools[0]).toMatchObject({ inputKeys: ['file_path', 'api_key'], resultLength: 12, durationMs: 12, toolUseId: 's1-tu1' })
    expect(tools[1]!.parentToolUseId).toBe('s1-tu1')
    // Transcript order: session, then its messages and tool calls
    const order = records.filter(r => 'sessionId' in r && r.sessionId === 's1' && r.type !== 'automation_run' && r.type !== 'privileged_action').map(r => r.type)
    expect(order).toEqual(['session', 'message', 'tool_call', 'tool_call', 'message', 'message'])
    const error = records.find(r => r.type === 'message' && r.role === 'error') as Extract<AuditRecord, { type: 'message' }>
    expect(error.errorCode).toBe('rate_limited')
    const user = records.find(r => r.type === 'message' && r.role === 'user' && r.sessionId === 's1') as Extract<AuditRecord, { type: 'message' }>
    expect(user.attachments).toEqual(['payroll.csv'])
    const webhook = records.find(r => r.type === 'automation_run' && r.automationId === 'notify') as Extract<AuditRecord, { type: 'automation_run' }>
    expect(webhook).toMatchObject({ ok: false, error: 'HTTP 500', webhook: { statusCode: 500 } })
  })

  it('leaves out content unless asked, and always redacts secrets', () => {
    const without = JSON.stringify(all())
    for (const secret of ['payroll file', 'alice,100000', 'rm -rf', 'Alice earns', 'Write the daily report', 'sk-live-123', 'hunter2']) {
      expect(without).not.toContain(secret)
    }
    const withContent = all({ includeContent: true })
    const text = JSON.stringify(withContent)
    for (const shown of ['Read the payroll file', 'alice,100000', 'rm -rf /', 'Alice earns 100000.', 'Write the daily report', '/hr/payroll.csv']) {
      expect(text).toContain(shown)
    }
    expect(text).not.toContain('sk-live-123')
    expect(text).not.toContain('hunter2')
    expect(text).toContain('[REDACTED]')
  })

  /**
   * A file with the login of a database in it was read, edited and named in the chat: the export with content held
   * the password twelve times, since only values under a key such as `password` were redacted (#1120, E12).
   */
  it('redacts a credential inside any text: a command, a file\'s content, an output, a message, a prompt', async () => {
    const uri = 'mongodb://things:Pa55-w0rd!@10.0.0.7:27017/things'
    const bearer = ['ey', 'JhbGciOi', 'abcdefghijklmnop'].join('')
    // The password begins before the longest content of a field ends, and goes on after it
    const long = `${'x'.repeat(99_970)} ${uri} the end`
    await saveSession(session(wsB, 's4', { name: 'Things DB 数据库', messages: [
      { id: 'm1', type: 'user', content: `Why does ${uri} time out? 为什么`, timestamp: T + 1_000 },
      { id: 'm2', type: 'tool', content: '', toolName: 'Edit', toolUseId: 'u2', toolIntent: `Move ${uri} out`, toolInput: { file_path: '/app/db.py', edits: [{ old_string: `MONGO = "${uri}"`, new_string: 'MONGO = os.environ["MONGO"]' }], replace_all: false, limit: 3 }, toolResult: `- MONGO = "${uri}"`, toolStatus: 'completed', timestamp: T + 2_000 },
      { id: 'm3', type: 'tool', content: '', toolName: 'Bash', toolUseId: 'u3', toolInput: { command: `curl -H "Authorization: Bearer ${bearer}" https://api.example.test/things?limit=5` }, toolResult: long, toolStatus: 'completed', timestamp: T + 3_000 },
      { id: 'm4', type: 'assistant', content: `Moved. It was ${uri}.`, timestamp: T + 4_000 },
    ] as never }))
    writeFileSync(join(wsB, AUTOMATIONS_HISTORY_FILE), JSON.stringify({ id: 'ping', ts: T + 5_000, ok: false, prompt: `Ping ${uri}`, error: `cannot reach ${uri}` }))
    writeFileSync(sources.privilegedActionsLog!, JSON.stringify({ timestamp: new Date(T + 6_000).toISOString(), event: 'privileged_approved', sessionId: 's4', command: `mongosh ${uri}` }))

    const records = all({ includeContent: true, workspaceIds: ['B'] })
    const text = JSON.stringify(records)
    expect(text).not.toContain('Pa55')
    expect(text).not.toContain('w0rd')
    expect(text).not.toContain(bearer)
    // What an auditor reads stays: who, where, and the text around it
    const of = (id: string) => records.find(r => 'messageId' in r && r.messageId === id) as unknown as Record<string, unknown>
    expect(of('m1').content).toBe('Why does mongodb://things:[REDACTED]@10.0.0.7:27017/things time out? 为什么')
    expect(of('m2')).toMatchObject({
      intent: 'Move mongodb://things:[REDACTED]@10.0.0.7:27017/things out',
      input: { file_path: '/app/db.py', edits: [{ new_string: 'MONGO = os.environ["MONGO"]' }], replace_all: false, limit: 3 },
      resultLength: uri.length + 12,
    })
    expect((of('m3').input as { command: string }).command).toContain('https://api.example.test/things?limit=5')
    expect(of('m3').resultLength).toBe(long.length)
    expect(String(of('m3').result)).toStartWith('xxx')
    expect(records.find(r => r.type === 'automation_run')).toMatchObject({ prompt: 'Ping mongodb://things:[REDACTED]@10.0.0.7:27017/things' })
    expect(records.find(r => r.type === 'privileged_action')).toMatchObject({ details: { command: 'mongosh mongodb://things:[REDACTED]@10.0.0.7:27017/things' } })
  })

  it('filters by time range, workspace and archive state', () => {
    const recent = all({ from: T - 86_400_000 })
    expect(recent.filter(r => r.type === 'session').map(r => (r as { sessionId: string }).sessionId)).toEqual(['s1', 's2'])
    expect(recent.some(r => r.type === 'privileged_action' && r.sessionId === 's1')).toBe(true)

    const onlyB = all({ workspaceIds: ['B'] })
    expect(onlyB.filter(r => r.type === 'session').map(r => (r as { sessionId: string }).sessionId)).toEqual(['s3'])
    expect(onlyB.filter(r => r.type === 'automation_run')).toHaveLength(0)
    // Privileged actions only for that workspace's sessions
    expect(onlyB.filter(r => r.type === 'privileged_action').map(r => (r as { sessionId?: string }).sessionId)).toEqual(['s3'])

    const noArchived = all({ includeArchived: false })
    expect(noArchived.some(r => r.type === 'session' && r.sessionId === 's2')).toBe(false)

    // Messages outside the window are left out of a session that overlaps it
    const window = all({ from: T + 1_500, to: T + 3_000 })
    const s1Types = window.filter(r => 'sessionId' in r && r.sessionId === 's1' && (r.type === 'message' || r.type === 'tool_call')).map(r => r.type)
    expect(s1Types).toEqual(['tool_call', 'tool_call'])
  })

  it('describes the export in the header', () => {
    const header = all({ from: T, includeContent: true })[0] as Extract<AuditRecord, { type: 'audit_export' }>
    expect(header).toMatchObject({
      formatVersion: 1,
      app: { name: 'Nexgile Code', version: '1.2.3' },
      filters: { from: new Date(T).toISOString(), workspaceIds: ['A', 'B'], includeContent: true, includeArchived: true },
    })
    expect(header.host.hostname).toBeString()
  })
})

describe('writeAuditExport / verify', () => {
  it('writes a hash-chained JSONL file that verifies, and a .sha256 file', async () => {
    const file = join(dir, 'audit.jsonl')
    const result = await writeAuditExport(file, sources, { includeContent: false, format: 'jsonl' })
    expect(result.counts?.sessions).toBe(3)
    const text = readFileSync(file, 'utf8')
    const lines = text.trim().split('\n').map(l => JSON.parse(l))
    expect(lines[0]).toMatchObject({ seq: 1, type: 'audit_export', prevHash: '0'.repeat(64) })
    expect(lines[1].prevHash).toBe(lines[0].hash)
    expect(lines.at(-1).hash).toBe(result.chainHead)
    expect(createHash('sha256').update(text).digest('hex')).toBe(result.sha256!)
    expect(readFileSync(`${file}.sha256`, 'utf8')).toBe(`${result.sha256}  audit.jsonl\n`)
    expect(await verifyAuditFile(file)).toMatchObject({ ok: true, records: lines.length, fileHashMatches: true })
  })

  it('detects an edited, removed or truncated record', async () => {
    const file = join(dir, 'audit.jsonl')
    await writeAuditExport(file, sources, { includeContent: true, format: 'jsonl' })
    const lines = readFileSync(file, 'utf8').trim().split('\n')

    const edited = [...lines]
    edited[3] = edited[3]!.replace('"isError":true', '"isError":false').replace('"toolName":"Read"', '"toolName":"Glob"')
    expect(edited[3]).not.toBe(lines[3])
    expect(verifyAuditJsonl(edited.join('\n'))).toMatchObject({ ok: false, brokenAtLine: 4, error: 'record was changed' })

    const removed = lines.filter((_, i) => i !== 2)
    expect(verifyAuditJsonl(removed.join('\n'))).toMatchObject({ ok: false, brokenAtLine: 3 })

    expect(verifyAuditJsonl(lines.slice(0, -1).join('\n'))).toMatchObject({ ok: false, error: 'export is incomplete (no end record)' })

    writeFileSync(file, edited.join('\n') + '\n')
    expect(await verifyAuditFile(file)).toMatchObject({ ok: false, fileHashMatches: false })
  })

  it('writes CSV with one row per record and formula injection neutralized', async () => {
    await saveSession(session(wsA, 's4', { name: '=HYPERLINK("http://evil")', messages: [] }))
    const file = join(dir, 'audit.csv')
    const result = await writeAuditExport(file, sources, { includeContent: true, format: 'csv' })
    const text = readFileSync(file, 'utf8')
    const rows = text.trim().split('\n')
    expect(rows[0]).toBe('seq,type,timestamp,workspace_id,session_id,session_name,role,tool_name,tool_use_id,status,is_error,duration_ms,model,content_length,content,details')
    expect(rows[1]!.split(',')[1]).toBe('audit_export')
    expect(rows.at(-1)!.split(',')[1]).toBe('audit_export_end')
    expect(text).toContain(`"'=HYPERLINK(""http://evil"")"`)
    expect(text).toContain('Read the payroll file')
    expect(result.chainHead).toBeUndefined()
    expect(readFileSync(`${file}.sha256`, 'utf8').startsWith(result.sha256!)).toBe(true)
  })
})
