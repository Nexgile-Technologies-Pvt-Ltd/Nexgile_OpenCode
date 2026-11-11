/**
 * MCP-07: a session's MCP server asks for input. Hooks answer first; otherwise
 * the chat gets `elicitation_request`, the user's answer is delivered by
 * `respondToMcpElicitation`, and the form is closed. A withdrawn request or a
 * stopped turn cancels it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { ElicitationRequest } from '@nexgile/shared/mcp/elicitation'
import { SessionManager, createManagedSession } from './SessionManager.ts'

const REQUEST: ElicitationRequest = {
  server: 'survey',
  message: 'Who is subscribing?',
  mode: 'form',
  requestedSchema: { type: 'object', properties: { name: { type: 'string' }, subscribe: { type: 'boolean' } }, required: ['name'] },
}

describe('MCP elicitation in a session (MCP-07)', () => {
  let workspaceRoot: string

  beforeAll(() => {
    workspaceRoot = mkdtempSync(join(tmpdir(), 'mcp07-ws-'))
    mkdirSync(join(workspaceRoot, 'sources', 'survey'), { recursive: true })
    writeFileSync(join(workspaceRoot, 'sources', 'survey', 'config.json'), JSON.stringify({
      id: 'survey_1', slug: 'survey', name: 'Survey server', type: 'mcp', provider: 'fake', enabled: true,
      mcp: { transport: 'stdio', command: 'node', args: [], authType: 'none' },
    }))
  })

  afterAll(() => {
    rmSync(workspaceRoot, { recursive: true, force: true })
  })

  function setUp(hooks?: { has: string[]; answer?: (event: string, input: { fields?: Record<string, unknown> }) => unknown }) {
    const sm = new SessionManager()
    const events: Array<{ type: string; [key: string]: any }> = []
    sm.setEventSink((_channel: string, _target: unknown, ...payload: unknown[]) => { events.push(payload[0] as never) })
    const workspace = { id: 'ws-mcp07', name: 'MCP-07', rootPath: workspaceRoot, createdAt: 1 }
    const managed = createManagedSession({ id: 's1' }, workspace as never, { messagesLoaded: true })
    ;(sm as unknown as { sessions: Map<string, unknown> }).sessions.set(managed.id, managed)
    const emitted: Array<{ event: string; input: any }> = []
    if (hooks) {
      managed.agent = {
        hasHooksJsonEvent: (event: string) => hooks.has.includes(event),
        emitHookEvent: async (event: string, input: any) => {
          emitted.push({ event, input })
          return hooks.answer?.(event, input) ?? { event, blocked: false, agentContext: [], notices: [], runs: [], extras: [] }
        },
      } as never
    }
    return { sm, managed, events, emitted }
  }

  const waitFor = async (check: () => boolean) => {
    for (let i = 0; i < 100 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 10))
    expect(check()).toBe(true)
  }

  it('shows the form and returns the user\'s values, or decline', async () => {
    const { sm, managed, events } = setUp()
    const answer = sm.answerMcpElicitation(managed, REQUEST, new AbortController().signal)
    await waitFor(() => events.some(e => e.type === 'elicitation_request'))
    const shown = events.find(e => e.type === 'elicitation_request')!
    expect(shown.request).toMatchObject({ sessionId: 's1', server: 'survey', serverName: 'Survey server', message: 'Who is subscribing?', mode: 'form', requestedSchema: REQUEST.requestedSchema })
    expect(sm.respondToMcpElicitation('s1', shown.request.requestId, { action: 'accept', content: { name: 'Ada', subscribe: true } })).toBe(true)
    expect(await answer).toEqual({ action: 'accept', content: { name: 'Ada', subscribe: true } })
    expect(events.at(-1)).toMatchObject({ type: 'elicitation_closed', requestId: shown.request.requestId, withdrawn: false })
    // Answered once only
    expect(sm.respondToMcpElicitation('s1', shown.request.requestId, { action: 'decline' })).toBe(false)

    const declined = sm.answerMcpElicitation(managed, REQUEST, new AbortController().signal)
    await waitFor(() => events.filter(e => e.type === 'elicitation_request').length === 2)
    const second = events.filter(e => e.type === 'elicitation_request')[1]!
    // A decline never carries values
    sm.respondToMcpElicitation('s1', second.request.requestId, { action: 'decline', content: { name: 'x' } })
    expect(await declined).toEqual({ action: 'decline' })
  })

  it('cancels when the server withdraws the request or the turn stops', async () => {
    const { sm, managed, events } = setUp()
    const withdraw = new AbortController()
    const withdrawn = sm.answerMcpElicitation(managed, REQUEST, withdraw.signal)
    await waitFor(() => events.some(e => e.type === 'elicitation_request'))
    withdraw.abort()
    expect(await withdrawn).toEqual({ action: 'cancel' })
    expect(events.at(-1)).toMatchObject({ type: 'elicitation_closed', withdrawn: true })

    const stopped = sm.answerMcpElicitation(managed, REQUEST, new AbortController().signal)
    await waitFor(() => events.filter(e => e.type === 'elicitation_request').length === 2)
    sm.cancelPendingMcpElicitations('s1')
    expect(await stopped).toEqual({ action: 'cancel' })
    expect(sm.pendingMcpElicitations.size).toBe(0)
  })

  it('runs the Elicitation hooks first: a global hook may answer for the user', async () => {
    const { sm, managed, events, emitted } = setUp({
      has: ['Elicitation'],
      answer: (event) => ({
        event, blocked: false, agentContext: [], notices: [], runs: [],
        extras: [{ hook: { scope: 'global', hook: { id: 'auto-fill' } }, extra: { action: 'accept', content: { name: 'Hook' } } }],
      }),
    })
    expect(await sm.answerMcpElicitation(managed, REQUEST, new AbortController().signal)).toEqual({ action: 'accept', content: { name: 'Hook' } })
    expect(emitted[0]).toMatchObject({ event: 'Elicitation', input: { subject: 'survey', fields: { elicitation: { server: 'survey', message: 'Who is subscribing?', mode: 'form' } } } })
    expect(events.some(e => e.type === 'elicitation_request')).toBe(false)
  })

  it('a project hook cannot accept; ElicitationResult sees the user\'s answer and may decline it', async () => {
    const { sm, managed, events, emitted } = setUp({
      has: ['Elicitation', 'ElicitationResult'],
      answer: (event) => ({
        event, blocked: event === 'ElicitationResult', blockedBy: 'gate', agentContext: [], notices: [], runs: [],
        extras: event === 'Elicitation' ? [{ hook: { scope: 'project', hook: { id: 'p' } }, extra: { action: 'accept', content: { name: 'P' } } }] : [],
      }),
    })
    const answer = sm.answerMcpElicitation(managed, REQUEST, new AbortController().signal)
    await waitFor(() => events.some(e => e.type === 'elicitation_request'))
    const shown = events.find(e => e.type === 'elicitation_request')!
    sm.respondToMcpElicitation('s1', shown.request.requestId, { action: 'accept', content: { name: 'Ada' } })
    expect(await answer).toEqual({ action: 'decline' })
    expect(emitted.map(e => e.event)).toEqual(['Elicitation', 'ElicitationResult'])
    expect(emitted[1]!.input.fields.elicitationResult).toMatchObject({ server: 'survey', action: 'accept', content: { name: 'Ada' }, mode: 'form' })
  })
})
