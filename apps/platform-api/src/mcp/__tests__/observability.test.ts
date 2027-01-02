/**
 * HND-01 step 6 and 13: the `mcp.tool_called` event (audit.ts) and the endpoint's metrics (metrics.ts). The
 * integration run (test/mcp.integration.ts) checks the same against the database and the real `/metrics`.
 */
import { describe, expect, test } from 'bun:test'
import { OAUTH_CLIENT_KINDS } from '@nexgile/platform-client'
import { SPECS_MCP_TOOL_NAMES } from '@nexgile/platform-client/mcp-tools'
import { AUDIT_ACTIONS } from '../../audit/catalogue.ts'
import { AuditDetailsInvalidError, auditEventProblems, type AuditEventInput, type AuditSink } from '../../audit/sink.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { MetricsRegistry } from '../../observability/metrics.ts'
import { auditOutcomeOf, newCallScope, targetOf, toolCallRecorder } from '../audit.ts'
import { mcpTokenPrincipal } from '../actor.ts'
import { clientKindOf, createMcpMetrics, MCP_AUTH_FAILURE_REASONS, MCP_CLIENT_ACTIVE_MS, MCP_TOOL_OUTCOMES, methodLabelOf, toolOutcomeOf } from '../metrics.ts'
import { GRANT, ORG, principal, USER } from './helpers.ts'

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
const PROJECT = '01900000-0000-7000-8000-0000000000cc'
const TOKEN = '01900000-0000-7000-8000-0000000000dd'

/** A sink that checks each event against PLT-10's catalogue, as the real sink does outside production. */
function checkingSink(fail?: Error): AuditSink & { events: AuditEventInput[] } {
  const events: AuditEventInput[] = []
  return {
    events,
    async recordAll(all) {
      for (const one of all) await this.record(one)
    },
    async record(event) {
      const problems = auditEventProblems(AUDIT_ACTIONS[event.action], event)
      if (problems.length > 0) throw new AuditDetailsInvalidError(event.action, problems)
      if (fail) throw fail
      events.push(event as AuditEventInput)
    },
  }
}

describe('targetOf and the outcomes', () => {
  test('the target is the item, else the document, else the project the arguments name', () => {
    expect(targetOf({ item: 'NEX-2', document: 'd' })).toEqual({ type: 'work_item', id: 'NEX-2' })
    expect(targetOf({ document: 'doc-1', project: 'NEX' })).toEqual({ type: 'spec_document', id: 'doc-1' })
    expect(targetOf({ project: 'NEX', assignee: 'me' })).toEqual({ type: 'spec_project', id: 'NEX' })
    expect(targetOf({ organisation: 'acme' })).toBeUndefined()
    expect(targetOf(undefined)).toBeUndefined()
    expect(targetOf({ item: '' })).toBeUndefined()
    expect(targetOf({ item: 'x'.repeat(500) })!.id).toHaveLength(200)
  })

  test("PLT-10's outcome: denied for what the person may not see or do, failure for anything else that is not ok", () => {
    expect(auditOutcomeOf('ok')).toBe('success')
    for (const code of ['not_found', 'forbidden', 'insufficient_scope']) expect(auditOutcomeOf(code)).toBe('denied')
    for (const code of ['invalid_input', 'needs_person', 'version_conflict', 'secret_found', 'timeout', 'internal']) expect(auditOutcomeOf(code)).toBe('failure')
  })

  test("the metric's outcome tells a caller's mistake (refused) from the server's (failure)", () => {
    expect(toolOutcomeOf('ok')).toBe('success')
    for (const code of ['not_found', 'forbidden', 'insufficient_scope']) expect(toolOutcomeOf(code)).toBe('denied')
    for (const code of ['internal', 'timeout', 'unavailable']) expect(toolOutcomeOf(code)).toBe('failure')
    for (const code of ['invalid_input', 'needs_person', 'assigned_to_other', 'version_conflict', 'secret_found', 'request_id_reused', 'limit_reached']) {
      expect(toolOutcomeOf(code)).toBe('refused')
    }
  })

  test('client kinds come from the client id, never its name', () => {
    expect(clientKindOf('https://client.example/meta.json')).toBe('metadata_document')
    expect(clientKindOf('ngc_abc123')).toBe('registered')
    expect(clientKindOf('nexgile-desktop')).toBe('first_party')
    expect(clientKindOf('nexgile-specs-agent')).toBe('first_party')
    // HND-04: a personal API token's calls
    expect(clientKindOf('api_token')).toBe('api_token')
  })

  test('method labels are a fixed set', () => {
    expect(methodLabelOf({ jsonrpc: '2.0', id: 1, method: 'initialize' })).toBe('initialize')
    expect(methodLabelOf({ method: 'tools/list' })).toBe('tools/list')
    expect(methodLabelOf({ method: 'tools/call' })).toBe('tools/call')
    expect(methodLabelOf({ method: 'ping' })).toBe('ping')
    expect(methodLabelOf({ method: 'notifications/initialized' })).toBe('notification')
    expect(methodLabelOf([{ method: 'ping' }])).toBe('batch')
    expect(methodLabelOf({ method: 'resources/list' })).toBe('other')
    expect(methodLabelOf({ method: 'x'.repeat(1000) })).toBe('other')
    expect(methodLabelOf('nonsense')).toBe('other')
  })
})

describe('the metrics', () => {
  test('one set per registry, every tool counter exported at 0, no id in any label', () => {
    const registry = new MetricsRegistry()
    const m = createMcpMetrics(registry)
    expect(createMcpMetrics(registry)).toBe(m)
    for (const tool of SPECS_MCP_TOOL_NAMES) {
      for (const outcome of MCP_TOOL_OUTCOMES) for (const client_kind of [...OAUTH_CLIENT_KINDS, 'api_token']) expect(m.toolCalls.get({ tool, outcome, client_kind })).toBe(0)
    }
    for (const reason of MCP_AUTH_FAILURE_REASONS) expect(m.authFailures.get({ reason })).toBe(0)
    m.seen(GRANT, 1_000)
    m.requests.inc({ method: 'tools/call', status: '200' })
    m.toolCalls.inc({ tool: 'get_work_item', outcome: 'success', client_kind: 'registered' })
    m.toolDuration.observe({ tool: 'get_work_item' }, 12)
    const text = registry.render()
    expect(text).toContain('mcp_requests_total{method="tools/call",status="200"} 1')
    expect(text).toContain('mcp_tool_calls_total{tool="get_work_item",outcome="success",client_kind="registered"} 1')
    expect(text).toContain('mcp_clients_active 1')
    expect(text).not.toMatch(UUID)
  })

  test('mcp_clients_active counts the grants seen in the last 15 minutes', () => {
    const m = createMcpMetrics(new MetricsRegistry())
    m.seen('g1', 0)
    m.seen('g2', 60_000)
    m.seen('g1', 120_000)
    expect(m.clientsActive.get()).toBe(2)
    m.seen('g3', 60_000 + MCP_CLIENT_ACTIVE_MS)
    // g2 was last seen 15 minutes ago; g1 (moved to the end when seen again) is still active
    expect(m.clientsActive.get()).toBe(2)
    m.seen('g3', 120_000 + MCP_CLIENT_ACTIVE_MS + 1)
    expect(m.clientsActive.get()).toBe(1)
  })
})

describe('toolCallRecorder', () => {
  const meta = { requestId: 'req-1', ip: '203.0.113.7', userAgent: 'agent/1.0' }

  test('one mcp.tool_called event per call, with the person, the client, the outcome and no argument text', async () => {
    const sink = checkingSink()
    const metrics = createMcpMetrics(new MetricsRegistry())
    const { logger, entries } = createCapturingLogger()
    const record = toolCallRecorder({ auditSink: sink }, metrics, { principal: principal(), client: { name: 'Claude Code', version: '2.1.0' }, meta, log: logger })
    const scope = { orgId: ORG, projectId: PROJECT }
    await record({ tool: 'add_comment', code: 'ok', durationMs: 41.6, input: { item: 'NEX-2', body: 'The secret plan is in the brief' }, scope })
    await record({ tool: 'get_work_item', code: 'not_found', durationMs: 3, input: { item: 'NEX-9' }, scope: newCallScope() })
    await record({ tool: 'update_work_item_status', code: 'needs_person', durationMs: 5, input: { item: 'NEX-2', status: 'done', note: 'merged it' }, scope })

    expect(sink.events).toHaveLength(3)
    expect(sink.events[0]).toEqual({
      action: 'mcp.tool_called',
      orgId: ORG,
      actor: { type: 'user', id: USER },
      target: { type: 'work_item', id: 'NEX-2' },
      outcome: 'success',
      details: {
        tool: 'add_comment',
        code: 'ok',
        durationMs: 42,
        clientId: 'client-1',
        clientName: 'Claude Code',
        clientVersion: '2.1.0',
        grantId: GRANT,
        projectId: PROJECT,
      },
      ip: '203.0.113.7',
      userAgent: 'agent/1.0',
      requestId: 'req-1',
    })
    expect(sink.events[1]).toMatchObject({ orgId: null, outcome: 'denied', details: { tool: 'get_work_item', code: 'not_found' } })
    expect((sink.events[1]!.details as Record<string, unknown>).projectId).toBeUndefined()
    expect(sink.events[2]).toMatchObject({ outcome: 'failure', details: { code: 'needs_person' } })
    expect(JSON.stringify(sink.events)).not.toContain('secret plan')
    expect(JSON.stringify(sink.events)).not.toContain('merged it')

    expect(metrics.toolCalls.get({ tool: 'add_comment', outcome: 'success', client_kind: 'first_party' })).toBe(1)
    expect(metrics.toolCalls.get({ tool: 'get_work_item', outcome: 'denied', client_kind: 'first_party' })).toBe(1)
    expect(metrics.toolCalls.get({ tool: 'update_work_item_status', outcome: 'refused', client_kind: 'first_party' })).toBe(1)
    const failed = entries().filter((e) => e.event === 'mcp.tool_failed')
    expect(failed.map((e) => [e.tool, e.code])).toEqual([
      ['get_work_item', 'not_found'],
      ['update_work_item_status', 'needs_person'],
    ])
  })

  test("a personal API token's call (HND-04): the actor is the token, client id api_token, no grant, the token's name before an initialize", async () => {
    const sink = checkingSink()
    const metrics = createMcpMetrics(new MetricsRegistry())
    const token = mcpTokenPrincipal({ kind: 'api_token', tokenId: TOKEN, orgId: ORG, tokenKind: 'personal', userId: USER, scopes: ['specs:read'], serviceRole: null }, "Dana's laptop")
    const log = createCapturingLogger().logger
    await toolCallRecorder({ auditSink: sink }, metrics, { principal: token, client: { name: 'Cursor', version: '1.7.0' }, meta, log })({
      tool: 'get_work_item',
      code: 'ok',
      durationMs: 7,
      input: { item: 'NEX-2' },
      scope: { orgId: ORG, projectId: PROJECT },
    })
    await toolCallRecorder({ auditSink: sink }, metrics, { principal: token, client: null, meta, log })({ tool: 'whoami', code: 'ok', durationMs: 1, input: {}, scope: { orgId: ORG, projectId: null } })
    expect(sink.events[0]).toMatchObject({
      orgId: ORG,
      actor: { type: 'api_token', id: TOKEN },
      details: { clientId: 'api_token', clientName: 'Cursor', clientVersion: '1.7.0', grantId: null, projectId: PROJECT },
    })
    expect(sink.events[1]).toMatchObject({ actor: { type: 'api_token', id: TOKEN }, details: { clientName: "Dana's laptop", clientVersion: null, grantId: null } })
    expect(metrics.toolCalls.get({ tool: 'get_work_item', outcome: 'success', client_kind: 'api_token' })).toBe(1)
  })

  test("without an initialize, the token's client name stands in and the version is null", async () => {
    const sink = checkingSink()
    const record = toolCallRecorder({ auditSink: sink }, createMcpMetrics(new MetricsRegistry()), { principal: principal(), client: null, meta: {}, log: createCapturingLogger().logger })
    await record({ tool: 'whoami', code: 'ok', durationMs: 1, input: {}, scope: newCallScope() })
    expect(sink.events[0]).toMatchObject({ orgId: null, details: { clientName: 'Test MCP client', clientVersion: null }, ip: null, userAgent: null, requestId: null })
    expect(sink.events[0]!.target).toBeUndefined()
  })

  test("a database failure is logged and does not fail the call; a catalogue mismatch does (it is the code's bug)", async () => {
    const { logger, entries } = createCapturingLogger()
    const metrics = createMcpMetrics(new MetricsRegistry())
    const down = toolCallRecorder({ auditSink: checkingSink(new Error('connection refused')) }, metrics, { principal: principal(), client: null, meta, log: logger })
    await down({ tool: 'whoami', code: 'ok', durationMs: 1, input: {}, scope: newCallScope() })
    expect(entries().some((e) => e.event === 'mcp_audit_failed' && e.tool === 'whoami')).toBe(true)

    const strict = toolCallRecorder({ auditSink: checkingSink() }, metrics, { principal: principal(), client: null, meta, log: logger })
    await expect(strict({ tool: 'Not A Tool', code: 'ok', durationMs: 1, input: {}, scope: newCallScope() })).rejects.toBeInstanceOf(AuditDetailsInvalidError)
  })
})
