import { describe, expect, it } from 'bun:test'
import { signalEndpoints, type ResolvedOtelConfig } from '@nexgile/shared/telemetry/otlp'
import { AgentActivityTelemetry, MAX_CONTENT_CHARS, telemetryContext } from '../agent-activity-telemetry'

function config(overrides: Partial<ResolvedOtelConfig> = {}): ResolvedOtelConfig {
  return {
    enabled: true,
    source: 'settings',
    endpoints: signalEndpoints('http://collector:4318'),
    protocol: 'http/json',
    headers: {},
    includeContent: false,
    serviceName: 'nexgile-code',
    resourceAttributes: { department: 'eng' },
    exportIntervalMs: 5000,
    ...overrides,
  }
}

type Body = { url: string; json: any }

function setup(overrides: Partial<ResolvedOtelConfig> = {}) {
  const sent: Body[] = []
  let now = 1_000_000
  const telemetry = new AgentActivityTelemetry(
    config(overrides),
    {
      manualFlush: true,
      fetch: async (url, init) => {
        sent.push({ url, json: JSON.parse(init.body as string) })
        return { ok: true, status: 200, text: async () => '' }
      },
    },
    () => now,
    () => {},
  )
  const advance = (ms: number) => { now += ms }
  const logs = () => sent.filter(b => b.url.endsWith('/v1/logs')).flatMap(b => b.json.resourceLogs[0].scopeLogs[0].logRecords)
  const spans = () => sent.filter(b => b.url.endsWith('/v1/traces')).flatMap(b => b.json.resourceSpans[0].scopeSpans[0].spans)
  const metrics = () => sent.filter(b => b.url.endsWith('/v1/metrics')).flatMap(b => b.json.resourceMetrics[0].scopeMetrics[0].metrics)
  return { telemetry, sent, advance, logs, spans, metrics }
}

function attr(record: { attributes: Array<{ key: string; value: any }> }, key: string): unknown {
  const v = record.attributes.find(kv => kv.key === key)?.value
  if (!v) return undefined
  return v.stringValue ?? v.boolValue ?? (v.intValue !== undefined ? Number(v.intValue) : undefined) ?? v.doubleValue
}

const ctx = { sessionId: 's1', workspaceId: 'w1', model: 'deepseek-chat', connection: 'deepseek' }

function runTurn(t: AgentActivityTelemetry, advance: (ms: number) => void) {
  t.sessionStarted(ctx)
  t.turnStarted(ctx, 'Please read SECRET_FILE.txt', { attachments: 1 })
  advance(10)
  t.observe(ctx, { type: 'tool_start', toolName: 'Read', toolUseId: 'tu1', input: { file_path: '/home/me/SECRET_FILE.txt' } })
  advance(25)
  t.observe(ctx, { type: 'tool_result', toolUseId: 'tu1', toolName: 'Read', result: 'top secret contents', isError: false })
  t.observe(ctx, { type: 'tool_start', toolName: 'Task', toolUseId: 'tu2', input: { prompt: 'sub' } })
  t.observe(ctx, { type: 'tool_start', toolName: 'Bash', toolUseId: 'tu3', input: { command: 'rm -rf /tmp/x' }, parentToolUseId: 'tu2' })
  advance(5)
  t.observe(ctx, { type: 'tool_result', toolUseId: 'tu3', result: 'permission denied', isError: true, parentToolUseId: 'tu2' })
  t.observe(ctx, { type: 'tool_result', toolUseId: 'tu2', result: 'done', isError: false })
  t.toolDecision(ctx, 'Bash', 'reject', 'user')
  t.observe(ctx, { type: 'text_complete', text: 'The file says hello', isIntermediate: false })
  advance(100)
  t.observe(ctx, { type: 'complete', usage: { inputTokens: 1200, outputTokens: 300, cacheReadTokens: 50, costUsd: 0.0123 } })
}

describe('AgentActivityTelemetry', () => {
  it('does nothing when export is off', async () => {
    const off = new AgentActivityTelemetry(config({ enabled: false }), { manualFlush: true, fetch: async () => { throw new Error('must not send') } })
    expect(off.enabled).toBe(false)
    off.turnStarted(ctx, 'hi')
    off.observe(ctx, { type: 'complete' })
    expect(await off.flush()).toEqual([])
  })

  it('exports events, a trace per turn with tool spans, and metrics', async () => {
    const { telemetry, advance, logs, spans, metrics, sent } = setup()
    runTurn(telemetry, advance)
    await telemetry.flush()

    // Resource
    const resource = sent[0]!.json.resourceLogs?.[0]?.resource ?? sent[0]!.json.resourceSpans?.[0]?.resource ?? sent[0]!.json.resourceMetrics[0].resource
    expect(attr(resource, 'service.name')).toBe('nexgile-code')
    expect(attr(resource, 'department')).toBe('eng')
    expect(attr(resource, 'os.type')).toBeString()

    const events = logs()
    expect(events.map((e: any) => e.eventName)).toEqual([
      'nexgile.session_start',
      'nexgile.user_prompt',
      'nexgile.tool_result',
      'nexgile.tool_result',
      'nexgile.tool_result',
      'nexgile.tool_decision',
      'nexgile.api_request',
    ])
    for (const e of events) {
      expect(attr(e, 'session.id')).toBe('s1')
      expect(attr(e, 'workspace.id')).toBe('w1')
      expect(attr(e, 'model')).toBe('deepseek-chat')
    }
    const prompt = events[1]
    expect(attr(prompt, 'prompt_length')).toBe('Please read SECRET_FILE.txt'.length)
    expect(attr(prompt, 'attachments')).toBe(1)
    const read = events[2]
    expect(attr(read, 'tool_name')).toBe('Read')
    expect(attr(read, 'success')).toBe(true)
    expect(attr(read, 'duration_ms')).toBe(25)
    const bash = events[3]
    expect(attr(bash, 'success')).toBe(false)
    expect(bash.severityText).toBe('WARN')
    expect(attr(events[5], 'decision')).toBe('reject')
    const request = events[6]
    expect(attr(request, 'input_tokens')).toBe(1200)
    expect(attr(request, 'output_tokens')).toBe(300)
    expect(attr(request, 'cost_usd')).toBe(0.0123)
    expect(attr(request, 'tool_calls')).toBe(3)
    expect(attr(request, 'outcome')).toBe('success')
    expect(attr(request, 'duration_ms')).toBe(140)

    // Trace: one turn span, tool spans under it, the subagent's call under its Task call
    const all = spans()
    const turn = all.find((s: any) => s.name === 'nexgile.turn')
    expect(turn).toBeDefined()
    const byUse = (id: string) => all.find((s: any) => attr(s, 'tool.use_id') === id)
    expect(byUse('tu1').parentSpanId).toBe(turn.spanId)
    expect(byUse('tu2').parentSpanId).toBe(turn.spanId)
    expect(byUse('tu3').parentSpanId).toBe(byUse('tu2').spanId)
    expect(byUse('tu3').status.code).toBe(2)
    for (const s of all) expect(s.traceId).toBe(turn.traceId)
    expect(prompt.traceId).toBe(turn.traceId)
    expect(attr(turn, 'turn.tool_errors')).toBe(1)

    // Metrics
    const names = metrics().map((m: any) => m.name).sort()
    expect(names).toEqual(['nexgile.cost.usage', 'nexgile.session.count', 'nexgile.token.usage', 'nexgile.tool_call.count', 'nexgile.turn.count'])
    const tokens = metrics().find((m: any) => m.name === 'nexgile.token.usage')
    const byType = Object.fromEntries(tokens.sum.dataPoints.map((p: any) => [attr(p, 'type'), p.asDouble]))
    expect(byType).toEqual({ input: 1200, output: 300, cacheRead: 50 })
  })

  it('never exports prompt, response or tool content unless content capture is on', async () => {
    const { telemetry, advance, sent } = setup()
    runTurn(telemetry, advance)
    await telemetry.flush()
    const everything = JSON.stringify(sent.map(b => b.json))
    for (const secret of ['SECRET_FILE', 'top secret contents', 'rm -rf', 'permission denied', 'The file says hello']) {
      expect(everything).not.toContain(secret)
    }
  })

  it('exports content when content capture is on, truncated', async () => {
    const { telemetry, advance, logs } = setup({ includeContent: true })
    runTurn(telemetry, advance)
    telemetry.turnStarted(ctx, 'x'.repeat(MAX_CONTENT_CHARS + 10))
    await telemetry.flush()
    const events = logs()
    expect(attr(events[1], 'prompt')).toBe('Please read SECRET_FILE.txt')
    expect(attr(events[2], 'tool_input')).toContain('SECRET_FILE.txt')
    expect(attr(events[2], 'tool_output')).toBe('top secret contents')
    expect(attr(events[6], 'response')).toBe('The file says hello')
    const long = events.filter((e: any) => e.eventName === 'nexgile.user_prompt').at(-1)
    expect(String(attr(long, 'prompt'))).toContain('[truncated 10 chars]')
  })

  it('redacts the credentials in the content it exports, also one the truncation would cut in two (#1120)', async () => {
    const { telemetry, advance, sent, logs } = setup({ includeContent: true })
    const uri = 'mongodb://things:Pa55-w0rd!@10.0.0.7:27017/things'
    telemetry.turnStarted(ctx, `Why does ${uri} time out?`)
    telemetry.observe(ctx, { type: 'tool_start', toolName: 'Bash', toolUseId: 'tu9', input: { command: `mongosh ${uri}`, env: { DB_PASSWORD: 'Pa55-w0rd!' }, timeout: 5 } })
    telemetry.observe(ctx, { type: 'tool_result', toolUseId: 'tu9', toolName: 'Bash', result: `${'x'.repeat(MAX_CONTENT_CHARS - 24)}${uri}`, isError: true })
    telemetry.observe(ctx, { type: 'text_complete', text: `The login ${uri} is refused.` })
    advance(10)
    telemetry.observe(ctx, { type: 'complete' })
    await telemetry.flush()
    const everything = JSON.stringify(sent.map(b => b.json))
    expect(everything).not.toContain('Pa55')
    const events = logs()
    const of = (name: string) => events.find((e: any) => e.eventName === name)
    expect(attr(of('nexgile.user_prompt'), 'prompt')).toBe('Why does mongodb://things:[REDACTED]@10.0.0.7:27017/things time out?')
    expect(JSON.parse(String(attr(of('nexgile.tool_result'), 'tool_input')))).toEqual({ command: 'mongosh mongodb://things:[REDACTED]@10.0.0.7:27017/things', env: { DB_PASSWORD: '[REDACTED]' }, timeout: 5 })
    expect(attr(of('nexgile.api_request'), 'response')).toBe('The login mongodb://things:[REDACTED]@10.0.0.7:27017/things is refused.')
  })

  it('reports API errors and marks the turn as failed', async () => {
    const { telemetry, logs, spans } = setup()
    telemetry.turnStarted(ctx, 'hi')
    telemetry.observe(ctx, { type: 'error', message: '401 invalid api key' })
    telemetry.observe(ctx, { type: 'complete' })
    await telemetry.flush()
    const error = logs().find((e: any) => e.eventName === 'nexgile.api_error')
    expect(attr(error, 'error')).toBe('401 invalid api key')
    expect(error.severityText).toBe('ERROR')
    expect(attr(logs().find((e: any) => e.eventName === 'nexgile.api_request'), 'outcome')).toBe('error')
    expect(spans().find((s: any) => s.name === 'nexgile.turn').status.code).toBe(2)
  })

  it('closes a turn that a new message supersedes, with its open tool calls', async () => {
    const { telemetry, spans } = setup()
    telemetry.turnStarted(ctx, 'first')
    telemetry.observe(ctx, { type: 'tool_start', toolName: 'Bash', toolUseId: 'open', input: {} })
    telemetry.turnStarted(ctx, 'second')
    await telemetry.flush()
    const turns = spans().filter((s: any) => s.name === 'nexgile.turn')
    expect(turns).toHaveLength(1)
    expect(attr(turns[0], 'turn.outcome')).toBe('superseded')
    const open = spans().find((s: any) => attr(s, 'tool.use_id') === 'open')
    expect(attr(open, 'tool.finished')).toBe(false)
  })

  it('adds identity attributes to every event', async () => {
    const { telemetry, logs } = setup()
    telemetry.setIdentity({ 'user.account_id': 'acct_1', 'user.email': 'a@b.c' })
    telemetry.turnStarted(ctx, 'hi')
    await telemetry.flush()
    expect(attr(logs()[0], 'user.account_id')).toBe('acct_1')
  })

  it('builds the context from a managed session', () => {
    expect(telemetryContext({ id: 's', workspace: { id: 'w' }, model: 'm', llmConnection: 'c' })).toEqual({ sessionId: 's', workspaceId: 'w', model: 'm', connection: 'c' })
  })

  it('sends a test event on demand', async () => {
    const { telemetry, logs } = setup()
    const results = await telemetry.sendTestEvent()
    expect(results[0]!.ok).toBe(true)
    expect(logs()[0].eventName).toBe('nexgile.test')
  })
})
