/** `nexgile acp`: the wire, the turn-to-update bridge, and the whole agent against a made-up ACP editor. */
import { describe, expect, it } from 'bun:test'
import type { Ask, Chat } from '../src/chat/chat'
import { AcpAgent } from '../src/acp/agent'
import { SessionBridge, unsupportedLink } from '../src/acp/bridge'
import { Peer, RPC_ERROR, RpcError } from '../src/acp/json-rpc'
import type { RequestPermissionParams, SessionUpdate } from '../src/acp/protocol'
import { MadeUpEngine } from './support/engine'

// ---- the wire: newline-delimited JSON-RPC 2.0 ----

describe('the JSON-RPC peer', () => {
  it('answers a request, reports a missing method, and carries an RpcError out', async () => {
    const sent: Array<{ jsonrpc: string; id: number; result?: unknown; error?: { code: number; message: string } }> = []
    const peer = new Peer({ send: (m) => sent.push(m as (typeof sent)[number]) })
    peer.onRequest('add', (params) => { const { a, b } = params as { a: number; b: number }; return { sum: a + b } })
    peer.onRequest('boom', () => { throw new RpcError(RPC_ERROR.invalidParams, 'nope') })
    peer.receive(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'add', params: { a: 2, b: 3 } }))
    peer.receive(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'missing' }))
    peer.receive(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'boom' }))
    await Bun.sleep(5)
    // A handler that runs a microtask later may answer out of order; match each answer to its id.
    const byId = (id: number) => sent.find((m) => m.id === id)
    expect(sent).toHaveLength(3)
    expect(byId(1)).toEqual({ jsonrpc: '2.0', id: 1, result: { sum: 5 } })
    expect(byId(2)!.error!.code).toBe(RPC_ERROR.methodNotFound)
    expect(byId(3)).toEqual({ jsonrpc: '2.0', id: 3, error: { code: RPC_ERROR.invalidParams, message: 'nope' } })
  })

  it('matches an answer to the request that is waiting, and rejects on an error answer', async () => {
    const sent: Array<{ id?: unknown }> = []
    const peer = new Peer({ send: (m) => sent.push(m) })
    const ok = peer.request('one')
    const bad = peer.request('two')
    peer.receive(JSON.stringify({ jsonrpc: '2.0', id: (sent[0] as { id: number }).id, result: { got: 1 } }))
    peer.receive(JSON.stringify({ jsonrpc: '2.0', id: (sent[1] as { id: number }).id, error: { code: -32000, message: 'no' } }))
    expect(await ok).toEqual({ got: 1 })
    await expect(bad).rejects.toThrow('no')
  })

  it('drops a line that is no JSON without throwing, and says so', () => {
    const errors: string[] = []
    const peer = new Peer({ send: () => {}, onError: (m) => errors.push(m) })
    peer.receive('this is not json')
    peer.receive('   ')
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('no JSON')
  })

  it('carries a very long line through unharmed', async () => {
    const sent: Array<{ result?: { echo?: string } }> = []
    const peer = new Peer({ send: (m) => sent.push(m as { result?: { echo?: string } }) })
    const huge = 'x'.repeat(1_000_000)
    peer.onRequest('echo', (params) => ({ echo: (params as { s: string }).s }))
    peer.receive(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'echo', params: { s: huge } }))
    await Bun.sleep(5)
    expect(sent[0]?.result?.echo).toHaveLength(1_000_000)
  })
})

// ---- the bridge: one chat's turns and asks become ACP updates ----

const toolActivity = (id: string, toolName: string, toolInput: unknown, status: string, content = '') => ({ id, type: 'tool', toolName, toolInput, status, content, timestamp: 2 })
const assistant = (turnId: string, activities: unknown[], text?: string, isStreaming = false) => ({ type: 'assistant', turnId, activities, ...(text ? { response: { text, isStreaming, messageId: `${turnId}-a` } } : {}), timestamp: 2 })

function fakeChat(): { chat: Chat; calls: unknown[][]; turns: unknown[]; asks: Ask[] } {
  const box = { turns: [] as unknown[], asks: [] as Ask[], calls: [] as unknown[][] }
  const chat = {
    get turns() { return box.turns },
    get asks() { return box.asks },
    session: { permissionMode: 'ask' },
    allow: (...a: unknown[]) => { box.calls.push(['allow', ...a]); return Promise.resolve() },
    command: (c: unknown) => { box.calls.push(['command', c]); return Promise.resolve() },
    send: (t: unknown) => { box.calls.push(['send', t]); return Promise.resolve() },
    leavePlan: (id: unknown) => { box.calls.push(['leavePlan', id]) },
  } as unknown as Chat
  return { chat, calls: box.calls, turns: box.turns, asks: box.asks }
}

describe('the turn-to-update bridge', () => {
  it('sends the agent\'s words once and a step as a tool_call with its diff', () => {
    const updates: SessionUpdate[] = []
    const peer = { notify: (_m: string, p: { update: SessionUpdate }) => updates.push(p.update), request: () => new Promise(() => {}) } as unknown as Peer
    const { chat, turns } = fakeChat()
    const bridge = new SessionBridge(peer, 'chat-1', chat)

    turns.push(assistant('t', [toolActivity('s1', 'Edit', { file_path: '/work/a.ts', old_string: 'one', new_string: 'two' }, 'completed')], 'All done.'))
    bridge.sync()
    const call = updates.find((u) => u.sessionUpdate === 'tool_call') as Extract<SessionUpdate, { sessionUpdate: 'tool_call' }>
    expect(call).toBeTruthy()
    expect(call.kind).toBe('edit')
    expect(call.content).toEqual([{ type: 'diff', path: '/work/a.ts', oldText: 'one', newText: 'two' }])
    expect(updates.find((u) => u.sessionUpdate === 'agent_message_chunk')).toMatchObject({ content: { type: 'text', text: 'All done.' } })

    // A second sync with nothing new says nothing.
    const before = updates.length
    bridge.sync()
    expect(updates.length).toBe(before)
  })

  it('streams only what is new of the answer, and updates a step that changed', () => {
    const updates: SessionUpdate[] = []
    const peer = { notify: (_m: string, p: { update: SessionUpdate }) => updates.push(p.update), request: () => new Promise(() => {}) } as unknown as Peer
    const { chat, turns } = fakeChat()
    const bridge = new SessionBridge(peer, 'chat-1', chat)
    turns.push(assistant('t', [toolActivity('s1', 'Bash', { command: 'npm test' }, 'running')]))
    bridge.sync()
    turns.splice(0, 1, assistant('t', [toolActivity('s1', 'Bash', { command: 'npm test' }, 'completed', 'ok')], 'The test'))
    bridge.sync()
    turns.splice(0, 1, assistant('t', [toolActivity('s1', 'Bash', { command: 'npm test' }, 'completed', 'ok')], 'The test passes.'))
    bridge.sync()
    const chunks = updates.filter((u) => u.sessionUpdate === 'agent_message_chunk') as Array<Extract<SessionUpdate, { sessionUpdate: 'agent_message_chunk' }>>
    expect(chunks.map((c) => (c.content as { text: string }).text)).toEqual(['The test', ' passes.'])
    const firstCall = updates.filter((u) => u.sessionUpdate === 'tool_call')
    const laterUpdate = updates.filter((u) => u.sessionUpdate === 'tool_call_update') as Array<Extract<SessionUpdate, { sessionUpdate: 'tool_call_update' }>>
    expect(firstCall).toHaveLength(1)
    expect(laterUpdate.at(-1)?.status).toBe('completed')
  })

  it('asks the client for a yes on a step that waits, and gives the chat the answer', async () => {
    let seen: RequestPermissionParams | null = null
    let answer!: (r: unknown) => void
    const peer = {
      notify: () => {},
      request: (_m: string, p: unknown) => { seen = p as RequestPermissionParams; return new Promise((res) => { answer = res }) },
    } as unknown as Peer
    const { chat, calls, asks } = fakeChat()
    const bridge = new SessionBridge(peer, 'chat-1', chat)
    asks.push({ kind: 'permission', id: 'p1', request: { requestId: 'p1', toolName: 'Bash', command: 'git push', description: '' } } as unknown as Ask)
    bridge.sync()
    expect(seen!.options.map((o) => o.optionId)).toEqual(['allow', 'allow_always', 'reject'])
    answer({ outcome: { outcome: 'selected', optionId: 'allow' } })
    await Bun.sleep(5)
    expect(calls).toContainEqual(['allow', 'p1', true])
    // It does not ask twice for the same thing.
    seen = null
    bridge.sync()
    expect(seen).toBeNull()
  })
})

// ---- the whole agent against a made-up ACP editor ----

/** Two peers wired to each other over JSON, the way stdin and stdout join an editor to the agent. */
function wire(engine: MadeUpEngine, env: Record<string, string> = {}) {
  let client!: Peer
  const agentPeer = new Peer({ send: (m) => queueMicrotask(() => client.receive(JSON.stringify(m))) })
  client = new Peer({ send: (m) => queueMicrotask(() => agentPeer.receive(JSON.stringify(m))) })
  const agent = new AcpAgent(agentPeer, { engine: engine.connection, workspaceId: 'w', configDir: '/tmp/acp', env, version: '1.0.0-test', appUrl: () => undefined })
  return { client, agent }
}

describe('the acp agent', () => {
  it('initializes, opens a session, and lists its modes and options', async () => {
    const { client } = wire(new MadeUpEngine())
    const init = await client.request<{ protocolVersion: number; agentCapabilities: { loadSession?: boolean }; authMethods: unknown[] }>('initialize', { protocolVersion: 1, clientCapabilities: {} })
    expect(init.protocolVersion).toBe(1)
    expect(init.agentCapabilities.loadSession).toBe(true)
    expect(init.authMethods).toHaveLength(1)
    const made = await client.request<{ sessionId: string; modes: { availableModes: Array<{ id: string }> }; configOptions: Array<{ id: string }> }>('session/new', { cwd: '/work/shop' })
    expect(made.sessionId).toBe('chat-1')
    expect(made.modes.availableModes.map((m) => m.id)).toContain('auto')
    expect(made.configOptions.map((o) => o.id).sort()).toEqual(['effort', 'mode', 'model'])
  })

  it('carries a turn through: the words, the step, and end_turn', async () => {
    const engine = new MadeUpEngine()
    const { client } = wire(engine)
    await client.request('initialize', { protocolVersion: 1 })
    const updates: SessionUpdate[] = []
    client.onNotify('session/update', (p) => { updates.push((p as { update: SessionUpdate }).update) })
    const { sessionId } = await client.request<{ sessionId: string }>('session/new', { cwd: '/work/shop' })
    const turn = client.request<{ stopReason: string }>('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'Repair the test' }] })
    await Bun.sleep(20)
    // The engine echoes the person's message back as it starts to work (this is what turns the chat "working").
    engine.say({ type: 'user_message', message: { id: 'u1', role: 'user', content: 'Repair the test', timestamp: 5 }, status: 'processing' })
    engine.say({ type: 'tool_start', toolUseId: 'x', toolName: 'Read', toolInput: { file_path: '/work/shop/a.ts' }, turnId: 't1' })
    engine.say({ type: 'tool_result', toolUseId: 'x', toolName: 'Read', result: 'ok', turnId: 't1' })
    engine.say({ type: 'text_complete', text: 'The test passes now.', turnId: 't1', timestamp: 7 })
    engine.say({ type: 'complete' })
    const result = await turn
    expect(result.stopReason).toBe('end_turn')
    expect(engine.called('sendMessage')[0]?.[1]).toBe('Repair the test')
    expect(updates.some((u) => u.sessionUpdate === 'tool_call' && (u as { name?: string }).name === 'Read')).toBe(true)
    expect(updates.some((u) => u.sessionUpdate === 'agent_message_chunk' && ((u as { content: { text: string } }).content.text === 'The test passes now.'))).toBe(true)
  })

  it('asks the editor for permission and passes the answer to the engine', async () => {
    const engine = new MadeUpEngine()
    const { client } = wire(engine)
    await client.request('initialize', { protocolVersion: 1 })
    client.onRequest('session/request_permission', () => ({ outcome: { outcome: 'selected', optionId: 'allow' } }))
    const { sessionId } = await client.request<{ sessionId: string }>('session/new', { cwd: '/work/shop' })
    const turn = client.request<{ stopReason: string }>('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'Push it' }] })
    await Bun.sleep(20)
    engine.say({ type: 'user_message', message: { id: 'u1', role: 'user', content: 'Push it', timestamp: 5 }, status: 'processing' })
    engine.say({ type: 'tool_start', toolUseId: 'x', toolName: 'Bash', toolInput: { command: 'git push' }, turnId: 't1' })
    engine.say({ type: 'permission_request', request: { requestId: 'p1', sessionId: 'chat-1', toolName: 'Bash', command: 'git push', description: '' } })
    await Bun.sleep(20)
    engine.say({ type: 'permission_answered', requestId: 'p1' })
    engine.say({ type: 'complete' })
    await turn
    expect(engine.called('respondToPermission')).toEqual([['chat-1', 'p1', true, false, undefined]])
  })

  it('refuses a command the editor rejects', async () => {
    const engine = new MadeUpEngine()
    const { client } = wire(engine)
    await client.request('initialize', { protocolVersion: 1 })
    client.onRequest('session/request_permission', () => ({ outcome: { outcome: 'selected', optionId: 'reject' } }))
    const { sessionId } = await client.request<{ sessionId: string }>('session/new', { cwd: '/work/shop' })
    const turn = client.request<{ stopReason: string }>('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'Delete it' }] })
    await Bun.sleep(20)
    engine.say({ type: 'user_message', message: { id: 'u1', role: 'user', content: 'Delete it', timestamp: 5 }, status: 'processing' })
    engine.say({ type: 'tool_start', toolUseId: 'x', toolName: 'Bash', toolInput: { command: 'rm -rf /' }, turnId: 't1' })
    engine.say({ type: 'permission_request', request: { requestId: 'p1', sessionId: 'chat-1', toolName: 'Bash', command: 'rm -rf /', description: '' } })
    await Bun.sleep(20)
    engine.say({ type: 'permission_answered', requestId: 'p1' })
    engine.say({ type: 'complete' })
    await turn
    expect(engine.called('respondToPermission')).toEqual([['chat-1', 'p1', false, false, undefined]])
  })

  it('loads a session again and replays what the person said', async () => {
    const engine = new MadeUpEngine()
    engine.sessions.set('s-old', { id: 's-old', messages: [{ id: 'm1', role: 'user', content: 'Earlier question', timestamp: 1 }], isProcessing: false, lastMessageAt: 1 } as never)
    const { client } = wire(engine)
    await client.request('initialize', { protocolVersion: 1 })
    const replayed: SessionUpdate[] = []
    client.onNotify('session/update', (p) => { replayed.push((p as { update: SessionUpdate }).update) })
    const loaded = await client.request<{ modes: { availableModes: unknown[] }; configOptions: unknown[] }>('session/load', { sessionId: 's-old', cwd: '/work/shop' })
    expect(loaded.modes.availableModes.length).toBeGreaterThan(0)
    expect(loaded.configOptions.length).toBeGreaterThan(0)
    expect(replayed.some((u) => u.sessionUpdate === 'user_message_chunk' && (u as { content: { text: string } }).content.text === 'Earlier question')).toBe(true)
  })

  it('stops a turn when the editor cancels', async () => {
    const engine = new MadeUpEngine()
    const { client } = wire(engine)
    await client.request('initialize', { protocolVersion: 1 })
    const { sessionId } = await client.request<{ sessionId: string }>('session/new', { cwd: '/work/shop' })
    const turn = client.request<{ stopReason: string }>('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'A long job' }] })
    await Bun.sleep(20)
    engine.say({ type: 'user_message', message: { id: 'u1', role: 'user', content: 'A long job', timestamp: 5 }, status: 'processing' })
    engine.say({ type: 'tool_start', toolUseId: 'x', toolName: 'Bash', toolInput: { command: 'sleep 1000' }, turnId: 't1' })
    client.notify('session/cancel', { sessionId })
    const result = await turn
    expect(result.stopReason).toBe('cancelled')
    expect(engine.called('cancelProcessing')).toEqual([['chat-1']])
  })

  it('changes the mode and the effort the editor chose', async () => {
    const engine = new MadeUpEngine()
    const { client } = wire(engine)
    await client.request('initialize', { protocolVersion: 1 })
    const { sessionId } = await client.request<{ sessionId: string }>('session/new', { cwd: '/work/shop' })
    await client.request('session/set_mode', { sessionId, modeId: 'plan' })
    await client.request('session/set_config_option', { sessionId, configId: 'effort', value: 'high' })
    const commands = engine.called('sessionCommand').map((c) => c[1])
    expect(commands).toContainEqual({ type: 'setPermissionMode', mode: 'safe' })
    expect(commands).toContainEqual({ type: 'setThinkingLevel', level: 'high' })
  })

  it('refuses to prompt with no model set up', async () => {
    const engine = new MadeUpEngine()
    engine.answers.listLlmConnectionsWithStatus = async () => []
    const { client } = wire(engine)
    await client.request('initialize', { protocolVersion: 1 })
    const { sessionId } = await client.request<{ sessionId: string }>('session/new', { cwd: '/work/shop' })
    await expect(client.request('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'Do it' }] })).rejects.toThrow(/model/i)
  })

  it('keeps two sessions apart in one process', async () => {
    const { client } = wire(new MadeUpEngine())
    await client.request('initialize', { protocolVersion: 1 })
    const one = await client.request<{ sessionId: string }>('session/new', { cwd: '/work/one' })
    const two = await client.request<{ sessionId: string }>('session/new', { cwd: '/work/two' })
    expect(one.sessionId).not.toBe(two.sessionId)
    // Each still answers its own mode change.
    await client.request('session/set_mode', { sessionId: two.sessionId, modeId: 'plan' })
    expect(client.request('session/set_mode', { sessionId: 'no-such', modeId: 'plan' })).rejects.toThrow(/no session/i)
  })

  it('takes a Windows path and turns a relative one away', async () => {
    const { client } = wire(new MadeUpEngine())
    await client.request('initialize', { protocolVersion: 1 })
    const made = await client.request<{ sessionId: string }>('session/new', { cwd: 'C:\\Users\\dev\\shop' })
    expect(made.sessionId).toBeTruthy()
    await expect(client.request('session/new', { cwd: 'relative/path' })).rejects.toThrow(/absolute/i)
  })

  it('answers an older client at version 1', async () => {
    const { client } = wire(new MadeUpEngine())
    const init = await client.request<{ protocolVersion: number }>('initialize', { protocolVersion: 0, clientCapabilities: {} })
    expect(init.protocolVersion).toBe(1)
  })
})

describe('unsupported content', () => {
  it('becomes a link that opens the app or the web', () => {
    const link = unsupportedLink('A recording', 'https://app.nexgile.test/r/1')
    expect(link).toMatchObject({ type: 'resource_link', name: 'A recording', uri: 'https://app.nexgile.test/r/1' })
  })
})
