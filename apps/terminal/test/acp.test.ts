/** `nexgile acp` against a strict made-up editor: every message of these tests is checked against the published schema. */
import { afterEach, describe, expect, it } from 'bun:test'
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join as inFolder, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CLIENT_EDITOR_READ, CLIENT_EDITOR_TERMINAL, CLIENT_EDITOR_WRITE } from '@nexgile/server-core/transport/client'
import { EditorTerminals } from '@nexgile/shared/agent/editor'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { Peer, RPC_ERROR, RpcError } from '../src/acp/json-rpc'
import { expectStrict, type MadeUpEditor } from './support/acp/editor'
import { join, lively, until, type Joined, type JoinOptions } from './support/acp/join'
import { MadeUpEngine } from './support/engine'

const folders: string[] = []
function folder(files: Record<string, string> = {}): string {
  const at = realpathSync(mkdtempSync(inFolder(tmpdir(), 'acp-')))
  folders.push(at)
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(inFolder(at, name, '..'), { recursive: true })
    writeFileSync(inFolder(at, name), text)
  }
  return at
}
afterEach(() => {
  for (const one of folders.splice(0)) rmSync(one, { recursive: true, force: true })
  expectStrict()
})

async function begun(options: JoinOptions = {}, cwd = '/work/shop') {
  const joined = join(options)
  await joined.editor.start()
  return { ...joined, ...await joined.editor.begin(cwd) }
}

/** The engine works on what was sent, and says what the test tells it to. */
async function works({ engine }: Joined, text: string, id = 'chat-1'): Promise<void> {
  await until(`the engine has "${text}"`, () => engine.called('sendMessage').some(([chat, said]) => chat === id && said === text))
}

const ask = (requestId: string, more: Record<string, unknown>) => ({ type: 'permission_request' as const, request: { requestId, sessionId: 'chat-1', toolName: 'Bash', description: '', ...more } })
const done = (engine: MadeUpEngine, id = 'chat-1') => engine.say({ type: 'complete' }, id)

// ---- the line ----

describe('the line between an editor and the program', () => {
  const made = () => {
    const sent: Array<Record<string, unknown>> = []
    const errors: string[] = []
    const peer = new Peer({ send: (message) => sent.push(message as Record<string, unknown>), onError: (message) => errors.push(message) })
    return { peer, sent, errors }
  }

  it('answers a request, names a missing method, and carries an error out', async () => {
    const { peer, sent } = made()
    peer.onRequest('add', (params) => { const { a, b } = params as { a: number; b: number }; return { sum: a + b } })
    peer.onRequest('boom', () => { throw new RpcError(RPC_ERROR.invalidParams, 'nope', { why: 'so' }) })
    peer.onRequest('crash', () => { throw new Error('broken') })
    for (const [id, method, params] of [[1, 'add', { a: 2, b: 3 }], ['two', 'missing', {}], [3, 'boom', {}], [4, 'crash', {}]] as const) peer.receive(JSON.stringify({ jsonrpc: '2.0', id, method, params }))
    await Bun.sleep(5)
    const byId = (id: unknown) => sent.find((message) => message.id === id)
    expect(sent).toHaveLength(4)
    expect(byId(1)).toEqual({ jsonrpc: '2.0', id: 1, result: { sum: 5 } })
    expect(byId('two')).toMatchObject({ error: { code: RPC_ERROR.methodNotFound } })
    expect(byId(3)).toEqual({ jsonrpc: '2.0', id: 3, error: { code: RPC_ERROR.invalidParams, message: 'nope', data: { why: 'so' } } })
    expect(byId(4)).toEqual({ jsonrpc: '2.0', id: 4, error: { code: RPC_ERROR.internal, message: 'broken' } })
  })

  it('gives each answer to the question that waits for it, and an error as an error', async () => {
    const { peer, sent, errors } = made()
    const [good, bad] = [peer.request('one'), peer.request('two')]
    peer.receive(JSON.stringify({ jsonrpc: '2.0', id: sent[1]!.id, error: { code: -32000, message: 'no' } }))
    peer.receive(JSON.stringify({ jsonrpc: '2.0', id: sent[0]!.id, result: { got: 1 } }))
    expect(await good).toEqual({ got: 1 })
    await expect(bad).rejects.toThrow('no')
    peer.receive(JSON.stringify({ jsonrpc: '2.0', id: 99, result: {} }))
    expect(errors).toHaveLength(1)
  })

  it('answers what is no JSON and what is no message with the errors of JSON-RPC, and repeats nothing of it in the log', () => {
    const { peer, sent, errors } = made()
    for (const line of ['{"secret": "words of a person', '   ', '[]', '{"jsonrpc":"2.0","id":7}', '{"jsonrpc":"2.0","id":{},"method":"x"}', '"text"', 'null']) peer.receive(line)
    expect(sent.map(({ id, error }) => [id, (error as { code: number }).code])).toEqual([[null, -32700], [null, -32600], [7, -32600], [null, -32600], [null, -32600], [null, -32600]])
    expect(errors.join()).not.toContain('secret')
  })

  it('takes a question back in both directions', async () => {
    const { peer, sent, errors } = made()
    const stop = new AbortController()
    const asked = peer.request('slow', {}, stop.signal)
    stop.abort()
    await expect(asked).rejects.toMatchObject({ code: RPC_ERROR.cancelled })
    expect(sent[1]).toEqual({ jsonrpc: '2.0', method: '$/cancel_request', params: { requestId: sent[0]!.id } })
    // The other side answers all the same, and that is no mistake
    peer.receive(JSON.stringify({ jsonrpc: '2.0', id: sent[0]!.id, result: {} }))
    expect(errors).toEqual([])
    let isTold = false
    peer.onRequest('work', (_params, signal) => new Promise((resolve) => { signal.addEventListener('abort', () => { isTold = true; resolve({ stopped: true }) }) }))
    peer.receive(JSON.stringify({ jsonrpc: '2.0', id: 'w', method: 'work' }))
    peer.receive(JSON.stringify({ jsonrpc: '2.0', method: '$/cancel_request', params: { requestId: 'w' } }))
    await Bun.sleep(5)
    expect(isTold).toBe(true)
    expect(sent.at(-1)).toEqual({ jsonrpc: '2.0', id: 'w', result: { stopped: true } })
  })

  it('carries a very long line unharmed, and ends every question when it is closed', async () => {
    const { peer, sent } = made()
    peer.onRequest('echo', (params) => params)
    const long = 'ä'.repeat(1_000_000)
    peer.receive(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'echo', params: { long } }))
    await Bun.sleep(5)
    expect((sent[0]!.result as { long: string }).long).toHaveLength(1_000_000)
    const open = peer.request('never')
    peer.close()
    await expect(open).rejects.toThrow(/closed/)
    await expect(peer.request('later')).rejects.toThrow(/closed/)
  })
})

// ---- the beginning ----

describe('the beginning', () => {
  it('says what it can do, and answers an editor of another version with its own', async () => {
    const { editor } = join()
    const answer = await editor.start()
    expect(answer).toMatchObject({ protocolVersion: 1, agentInfo: { name: 'nexgile' }, agentCapabilities: { loadSession: true, mcpCapabilities: { http: true, sse: false }, promptCapabilities: { image: true, embeddedContext: true }, sessionCapabilities: { list: {}, resume: {}, close: {} } } })
    for (const protocolVersion of [0, 2]) expect(await editor.request('initialize', { protocolVersion })).toMatchObject({ protocolVersion: 1 })
  })

  it('does nothing before the first message was "initialize"', async () => {
    const { editor, engine } = join()
    await expect(editor.request('session/new', { cwd: '/work', mcpServers: [] })).rejects.toMatchObject({ code: RPC_ERROR.invalidRequest })
    expect(engine.called('createSession')).toEqual([])
  })

  it('offers the sign-in in a terminal only to an editor that has one for it', async () => {
    const plain = join()
    expect((await plain.editor.start()).authMethods).toEqual([expect.objectContaining({ id: 'login' })])
    const able = join({ hasTerminalLogin: true })
    expect((await able.editor.start()).authMethods).toEqual([expect.objectContaining({ id: 'login', type: 'terminal', args: ['login'] })])
  })

  it('opens a chat in the folder, with what can be chosen, and tells the commands once the editor knows it', async () => {
    const { editor, engine, id, shown } = await begun({ wishes: { mode: 'safe', costLimitUsd: 2 } })
    expect(id).toBe('chat-1')
    expect(engine.called('createSession')[0]![1]).toMatchObject({ workingDirectory: '/work/shop', permissionMode: 'safe', costLimitUsd: 2, codingMode: true })
    expect(shown.mode).toBe('plan')
    expect(shown.options.map((one) => one.id)).toEqual(['mode', 'model', 'effort'])
    await until('the commands', () => shown.commands.length)
    const names = shown.commands.map((one) => one.name)
    expect(names).toContain('compact')
    expect(names).toContain('release-notes')
    for (const not of ['quit', 'new', 'resume', 'copy', 'model']) expect(names).not.toContain(not)
    // The commands of the agent see the environment of the editor's program, and the work ends with it
    expect(engine.called(RPC_CHANNELS.terminalProgram.SHELL)).toEqual([['chat-1', {}, { endsWithClient: true }]])
    expect(editor.questions).toEqual([])
  })

  it('takes a path of Windows, and turns away a relative one and what it did not offer', async () => {
    const { editor } = join()
    await editor.start()
    for (const cwd of ['C:\\Users\\dev\\My shop', '\\\\server\\share\\shop', '/work/a shop/ü']) expect((await editor.begin(cwd)).id).toBeTruthy()
    await expect(editor.request('session/new', { cwd: 'relative/path', mcpServers: [] })).rejects.toMatchObject({ code: RPC_ERROR.invalidParams, message: expect.stringContaining('absolute') })
    await expect(editor.request('session/new', { mcpServers: [] }, { isChecked: false })).rejects.toMatchObject({ code: RPC_ERROR.invalidParams })
    await expect(editor.request('session/new', { cwd: '/work', mcpServers: [], additionalDirectories: ['/other'] })).rejects.toThrow(/one folder/)
    const gone = join({ folderOf: () => { throw new Error('There is no folder /gone.') } })
    await gone.editor.start()
    await expect(gone.editor.request('session/new', { cwd: '/gone', mcpServers: [] })).rejects.toThrow('There is no folder /gone.')
  })

  it('says that no model is set up, opens the chat all the same, and works once there is one', async () => {
    const engine = lively(new MadeUpEngine())
    engine.answers.listLlmConnectionsWithStatus = async () => []
    const { editor, id, ...rest } = await begun({ engine })
    await expect(editor.prompt(id, 'Do it')).rejects.toMatchObject({ code: RPC_ERROR.authRequired, message: expect.stringContaining('nexgile login') })
    await expect(editor.request('authenticate', { methodId: 'login' })).rejects.toMatchObject({ code: RPC_ERROR.authRequired })
    delete engine.answers.listLlmConnectionsWithStatus
    await editor.request('authenticate', { methodId: 'login' })
    const turn = editor.prompt(id, 'Do it')
    await works({ ...rest, engine, editor }, 'Do it')
    done(engine)
    expect(await turn).toBe('end_turn')
  })
})

// ---- what the editor sees ----

describe('a turn', () => {
  it('is told as it happens: words while they are written, thoughts, steps, the list of what is to do', async () => {
    const { engine, editor, id, shown, ...rest } = await begun()
    const turn = editor.prompt(id, 'Repair the test')
    await works({ ...rest, engine, editor }, 'Repair the test')
    engine.say({ type: 'text_delta', delta: 'I look at ', turnId: 't1' })
    await until('the first words', () => shown.text() === 'I look at')
    engine.say({ type: 'text_delta', delta: 'the test.', turnId: 't1' })
    // Once it is whole the engine gives it a name of its own
    engine.say({ type: 'text_complete', text: 'I look at the test.', isIntermediate: true, turnId: 't1', messageId: 'engine-1' })
    engine.say({ type: 'tool_start', toolUseId: 'r', toolName: 'Read', toolInput: { file_path: 'src/a.ts', offset: 12 }, turnId: 't1' })
    await until('the step', () => shown.steps.get('r')?.status === 'in_progress')
    expect(shown.steps.get('r')).toMatchObject({ kind: 'read', locations: [{ path: resolve('/work/shop/src/a.ts'), line: 12 }] })
    engine.say({ type: 'tool_result', toolUseId: 'r', toolName: 'Read', result: 'const a = 1', turnId: 't1' })
    engine.say({ type: 'tool_start', toolUseId: 'w', toolName: 'TodoWrite', toolInput: { todos: [{ content: 'Find it', status: 'completed', activeForm: 'Finding' }, { content: 'Repair it', status: 'in_progress', activeForm: 'Repairing' }] }, turnId: 't1' })
    engine.say({ type: 'tool_result', toolUseId: 'w', toolName: 'TodoWrite', result: 'ok', turnId: 't1' })
    engine.say({ type: 'tool_start', toolUseId: 'b', toolName: 'Bash', toolInput: { command: 'npm test', description: 'Runs the tests' }, turnId: 't1' })
    engine.say({ type: 'tool_result', toolUseId: 'b', toolName: 'Bash', result: '12 *pass* `all`', turnId: 't1' })
    engine.say({ type: 'text_delta', delta: 'It **passes** now.', turnId: 't2' })
    await until('the last words', () => shown.text().endsWith('It **passes** now.'))
    engine.say({ type: 'text_complete', text: 'It **passes** now.', turnId: 't2', messageId: 'engine-2' })
    done(engine)
    expect(await turn).toBe('end_turn')
    expect(shown.said.filter((one) => one.kind === 'agent').map((one) => one.text.trim())).toEqual(['I look at the test.', 'It **passes** now.'])
    expect(shown.plan).toEqual([{ content: 'Find it', status: 'completed', priority: 'medium' }, { content: 'Repair it', status: 'in_progress', priority: 'medium' }] as never)
    expect(shown.steps.get('r')!.status).toBe('completed')
    // The command is the title, and what it wrote stands there sign by sign
    expect(shown.steps.get('b')).toMatchObject({ title: 'npm test', kind: 'execute', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: '```\n12 *pass* `all`\n```' } }] })
    // What was written in the editor is not said to it again
    expect(shown.text('user')).toBe('')
    // In order: the words before the steps, the answer behind them
    const kinds = shown.updates.map((one) => one.sessionUpdate)
    expect(kinds.indexOf('agent_message_chunk')).toBeLessThan(kinds.indexOf('tool_call'))
    expect(kinds.lastIndexOf('agent_message_chunk')).toBeGreaterThan(kinds.lastIndexOf('tool_call_update'))
  })

  it('shows a change with the whole file before and after, and a new file as new', async () => {
    const at = folder({ 'total.ts': 'one\ntwo\nthree\n' })
    const engine = lively(new MadeUpEngine())
    engine.answers.getTurnReview = async (_id: string, [call]: string[]) => ({ files: [call === 'e'
      ? { filePath: inFolder(at, 'total.ts'), reviewable: true, baselineExisted: true, baselineContent: 'one\ntwo\nthree\n' }
      : { filePath: inFolder(at, 'new.ts'), reviewable: true, baselineExisted: false, baselineContent: '' }] })
    const { editor, id, shown, ...rest } = await begun({ engine }, at)
    const turn = editor.prompt(id, 'Change it')
    await works({ ...rest, engine, editor }, 'Change it')
    engine.say({ type: 'tool_start', toolUseId: 'e', toolName: 'Edit', toolInput: { file_path: inFolder(at, 'total.ts'), old_string: 'two', new_string: 'zwei' }, turnId: 't' })
    await until('the change before it is made', () => shown.steps.get('e')?.content.length)
    expect(shown.steps.get('e')!.content).toEqual([{ type: 'diff', path: inFolder(at, 'total.ts'), oldText: 'two', newText: 'zwei' }])
    engine.say({ type: 'tool_result', toolUseId: 'e', toolName: 'Edit', result: 'ok', turnId: 't' })
    engine.say({ type: 'tool_start', toolUseId: 'n', toolName: 'Write', toolInput: { file_path: inFolder(at, 'new.ts'), content: 'new\n' }, turnId: 't' })
    engine.say({ type: 'tool_result', toolUseId: 'n', toolName: 'Write', result: 'ok', turnId: 't' })
    done(engine)
    await turn
    expect(shown.steps.get('e')).toMatchObject({ kind: 'edit', status: 'completed', content: [{ type: 'diff', path: inFolder(at, 'total.ts'), oldText: 'one\ntwo\nthree\n', newText: 'one\nzwei\nthree\n' }] })
    expect(shown.steps.get('n')!.content).toEqual([{ type: 'diff', path: inFolder(at, 'new.ts'), oldText: null, newText: 'new\n' }])
    // Each message says what kind of step it is about: one editor shows a step without it as something else
    const told = shown.updates.filter((one) => one.sessionUpdate === 'tool_call' || one.sessionUpdate === 'tool_call_update')
    expect(told.length).toBeGreaterThan(4)
    expect(told.filter((one) => !('kind' in one) || !('title' in one))).toEqual([])
  })

  it('shows what helpers do, what failed, and what the program itself says', async () => {
    const { engine, editor, id, shown, ...rest } = await begun()
    const turn = editor.prompt(id, 'Look around')
    await works({ ...rest, engine, editor }, 'Look around')
    engine.say({ type: 'tool_start', toolUseId: 'h', toolName: 'Task', toolInput: { description: 'Reads the code', prompt: 'x' }, turnId: 't' })
    engine.say({ type: 'tool_start', toolUseId: 'g', toolName: 'Grep', toolInput: { pattern: 'total' }, parentToolUseId: 'h', turnId: 't' })
    engine.say({ type: 'tool_result', toolUseId: 'g', toolName: 'Grep', result: 'a.ts:1', parentToolUseId: 'h', turnId: 't' })
    engine.say({ type: 'tool_result', toolUseId: 'h', toolName: 'Task', result: 'Found **it**.', turnId: 't' })
    engine.say({ type: 'tool_start', toolUseId: 'f', toolName: 'Bash', toolInput: { command: 'false\necho two' }, turnId: 't' })
    engine.say({ type: 'tool_result', toolUseId: 'f', toolName: 'Bash', result: 'Exit code 1', isError: true, turnId: 't' })
    engine.say({ type: 'info', message: 'The chat was <compacted>.' })
    engine.say({ type: 'text_complete', text: 'Done.', turnId: 't3' })
    done(engine)
    await turn
    expect(shown.steps.get('g')).toMatchObject({ kind: 'search', status: 'completed', title: expect.stringMatching(/^↳ /) })
    expect(shown.steps.get('h')!.content).toEqual([{ type: 'content', content: { type: 'text', text: 'Found **it**.' } }])
    expect(shown.steps.get('f')).toMatchObject({ status: 'failed', title: 'false …' })
    expect(JSON.stringify(shown.steps.get('f')!.content)).toContain('false\\necho two')
    expect(JSON.stringify(shown.steps.get('f')!.content)).toContain('Exit code 1')
    expect(shown.text()).toContain('The chat was \\<compacted\\>.')
  })

  it('leads to our app where an editor can show nothing: a creation, a recording, the work in another chat', async () => {
    const { engine, editor, id, shown, ...rest } = await begun()
    const turn = editor.prompt(id, 'Draw it')
    await works({ ...rest, engine, editor }, 'Draw it')
    for (const [toolUseId, toolName, result, more] of [
      ['a', 'mcp__session__create_artifact', 'ok', { artifact: { id: 'art 1', version: 1, action: 'created', name: 'The plan' } }],
      ['v', 'mcp__session__browser_tool', 'Saved to /tmp/walk.webm', {}],
      ['s', 'mcp__session__start_thread', 'Started.', {}],
    ] as const) {
      engine.say({ type: 'tool_start', toolUseId, toolName, toolInput: {}, turnId: 't' })
      engine.say({ type: 'tool_result', toolUseId, toolName, result, turnId: 't', ...more })
    }
    done(engine)
    await turn
    const links = (step: string) => shown.steps.get(step)!.content.map((one) => one.content as { type: string; uri?: string }).filter((one) => one.type === 'resource_link').map((one) => one.uri)
    expect(links('a')).toEqual(['nexgilecode://workspace/workspace/artifacts/art%201'])
    expect(links('v')).toEqual(['nexgilecode://workspace/workspace/allSessions/session/chat-1'])
    expect(links('s')).toEqual(['nexgilecode://workspace/workspace/allSessions/session/chat-1'])
  })

  it('ends with the words of what went wrong, and once only', async () => {
    const { engine, editor, id, shown, ...rest } = await begun()
    const turn = editor.prompt(id, 'Go')
    turn.catch(() => {})
    await works({ ...rest, engine, editor }, 'Go')
    engine.say({ type: 'error', error: 'The provider does not answer.' })
    done(engine)
    await expect(turn).rejects.toMatchObject({ code: RPC_ERROR.internal, message: 'The provider does not answer.' })
    expect(shown.text()).not.toContain('provider')
    // What could not even be sent is a failure as well
    engine.answers.sendMessage = async () => { throw new Error('The chat is full.') }
    await expect(editor.prompt(id, 'Again')).rejects.toThrow('The chat is full.')
    expect(shown.text()).not.toContain('provider')
  })

  it('goes on while the engine works on by itself, and ends when it rests', async () => {
    const { engine, editor, id, shown, ...rest } = await begun()
    let isOver = false
    const turn = editor.prompt(id, 'Go').finally(() => { isOver = true })
    await works({ ...rest, engine, editor }, 'Go')
    done(engine)
    await Bun.sleep(60)
    // A hook, a goal, a queued message: the next turn begins at once
    engine.say({ type: 'user_message', message: { id: 'next', role: 'user', content: 'Go on', hidden: true, timestamp: Date.now() }, status: 'processing' })
    await Bun.sleep(300)
    expect(isOver).toBe(false)
    engine.say({ type: 'text_complete', text: 'Now it is done.', turnId: 't9' })
    done(engine)
    expect(await turn).toBe('end_turn')
    expect(shown.text()).toContain('Now it is done.')
  })

  it('is stopped, also by taking the request back, and is over only when the engine is', async () => {
    const { engine, editor, id, shown, ...rest } = await begun()
    for (const how of ['cancel', 'take back'] as const) {
      const { answer, takeBack } = editor.asking('session/prompt', { sessionId: id, prompt: [{ type: 'text', text: how }] })
      await works({ ...rest, engine, editor }, how)
      engine.say({ type: 'tool_start', toolUseId: how, toolName: 'Bash', toolInput: { command: 'sleep 1000' }, turnId: how })
      await until('the step', () => shown.steps.get(how))
      if (how === 'cancel') editor.cancel(id)
      else takeBack()
      expect((await answer).stopReason).toBe('cancelled')
      expect(['failed', 'completed']).toContain(shown.steps.get(how)!.status)
    }
    expect(engine.called('cancelProcessing')).toEqual([['chat-1'], ['chat-1']])
    // Nothing runs: nothing is stopped
    editor.cancel(id)
    await Bun.sleep(30)
    expect(engine.called('cancelProcessing')).toHaveLength(2)
  })

  it('takes one prompt at a time', async () => {
    const { engine, editor, id, ...rest } = await begun()
    const turn = editor.prompt(id, 'First')
    await works({ ...rest, engine, editor }, 'First')
    await expect(editor.prompt(id, 'Second')).rejects.toMatchObject({ code: RPC_ERROR.invalidRequest })
    done(engine)
    expect(await turn).toBe('end_turn')
  })

  it('keeps its message while the engine is gone, and sends it once', async () => {
    const { engine, editor, id, ...rest } = await begun()
    engine.end()
    const turn = editor.prompt(id, 'While it is gone')
    await Bun.sleep(300)
    expect(engine.called('sendMessage')).toEqual([])
    engine.sessions.get('chat-1')!.messages = []
    engine.comeBack()
    await works({ ...rest, engine, editor }, 'While it is gone')
    done(engine)
    expect(await turn).toBe('end_turn')
    expect(engine.called('sendMessage')).toHaveLength(1)
  })
})

// ---- what the person sends ----

describe('a prompt', () => {
  it('holds files, parts of files and pictures in their order', async () => {
    const at = folder({ 'src/a b.ts': 'x', 'src/c.ts': 'y' })
    const { engine, editor, id, ...rest } = await begun({}, at)
    const uri = (name: string) => pathToFileURL(inFolder(at, name)).href
    const turn = editor.prompt(id, [
      { type: 'text', text: 'Compare' },
      { type: 'resource_link', uri: uri('src/a b.ts'), name: 'a b.ts' },
      { type: 'text', text: 'with @src/c.ts and ' },
      { type: 'resource_link', uri: `${uri('src/c.ts')}#L3-9`, name: 'c.ts' },
      { type: 'resource', resource: { uri: `${uri('src/c.ts')}#L1`, text: 'not ``` saved @src/c.ts' } },
      { type: 'resource_link', uri: 'https://shop.test/help', name: 'The help' },
      { type: 'image', data: 'aGk=', mimeType: 'image/png' },
    ])
    await until('the message', () => engine.called('sendMessage').length)
    const [, text, files, stored] = engine.called('sendMessage')[0] as [string, string, Array<Record<string, unknown>>, unknown]
    expect(text).toContain('Compare [file:src/a b.ts] with [file:src/c.ts] and [file:src/c.ts] (lines 3 to 9)')
    expect(text).toContain('src/c.ts (line 1), as the editor sent it:\n\n````\nnot ``` saved @src/c.ts\n````')
    expect(text).toContain('[The help](https://shop.test/help)')
    expect(files).toEqual([{ type: 'image', path: 'picture-1.png', name: 'picture-1.png', mimeType: 'image/png', base64: 'aGk=', size: 3, storedPath: '/kept/picture-1.png' }])
    expect(stored).toHaveLength(1)
    await works({ ...rest, engine, editor }, text)
    done(engine)
    await turn
  })

  it('sends a long text as a file, and refuses what the agent cannot read', async () => {
    const { engine, editor, id } = await begun()
    const turn = editor.prompt(id, [{ type: 'resource', resource: { uri: 'file:///work/shop/big.log', text: 'x'.repeat(70_000) } }])
    await until('the message', () => engine.called('sendMessage').length)
    const [, text, files] = engine.called('sendMessage')[0] as [string, string, Array<Record<string, unknown>>]
    expect(text).toBe('big.log (in the file 1-big.log.txt that comes with this message)')
    expect(files[0]).toMatchObject({ type: 'text', name: '1-big.log.txt', size: 70_000 })
    done(engine)
    await turn
    for (const prompt of [[], [{ type: 'text', text: '  ' }], [{ type: 'audio', data: 'aGk=', mimeType: 'audio/wav' }], [{ type: 'image', data: 'aGk=', mimeType: 'image/tiff' }], [{ type: 'resource', resource: { uri: 'file:///a.zip', blob: 'aGk=' } }]]) {
      await expect(editor.prompt(id, prompt)).rejects.toMatchObject({ code: RPC_ERROR.invalidParams })
    }
  })

  it('reads the addresses of files as each system writes them', async () => {
    const { fileOf } = await import('../src/acp/content')
    expect(fileOf('file:///C:/Users/dev/My%20shop/a.ts#L10:20')).toEqual({ path: 'C:\\Users\\dev\\My shop\\a.ts', lines: 'lines 10 to 20' })
    expect(fileOf('file://server/share/a.ts')).toEqual({ path: '\\\\server\\share\\a.ts', lines: null })
    expect(fileOf('file:///work/%C3%BC.ts#L4')).toEqual({ path: '/work/ü.ts', lines: 'line 4' })
    expect(fileOf('/work/a.ts')).toEqual({ path: '/work/a.ts', lines: null })
    expect(fileOf('zed:///agent/thread/1')).toBeNull()
  })

  it('may be one of our commands: its answer is words, a list is numbers, and what the editor does itself is left to it', async () => {
    const { engine, editor, id, shown } = await begun()
    expect(await editor.prompt(id, '/limit 2')).toBe('end_turn')
    expect(engine.called('sessionCommand').map((one) => one[1])).toContainEqual({ type: 'setCostLimit', usd: 2 })
    expect(shown.text()).toContain('2.00')
    expect(await editor.prompt(id, '/new')).toBe('end_turn')
    expect(shown.text()).toContain('The editor itself does')
    expect(await editor.prompt(id, '/nonsense')).toBe('end_turn')
    expect(shown.text()).toContain('There is no command /nonsense')
    expect(engine.called('sendMessage')).toEqual([])
    engine.answers.getSources = async () => [{ config: { slug: 'wiki', name: 'Wiki', type: 'mcp' } }, { config: { slug: 'db', name: 'Database', type: 'mcp' } }]
    expect(await editor.prompt(id, '/sources')).toBe('end_turn')
    expect(shown.read()).toContain('1. Wiki')
    expect(await editor.prompt(id, '2')).toBe('end_turn')
    expect(engine.called('sessionCommand').map((one) => one[1])).toContainEqual({ type: 'setSources', sourceSlugs: ['db'] })
    // Something else than a number closes the list, and is a message again
    await editor.prompt(id, '/sources')
    const turn = editor.prompt(id, 'Never mind, go on')
    await until('the message', () => engine.called('sendMessage').length)
    done(engine)
    expect(await turn).toBe('end_turn')
    expect(engine.called('sendMessage')[0]![1]).toBe('Never mind, go on')
  })
})

// ---- what waits for the person ----

describe('a question for permission', () => {
  const asked = async (options: JoinOptions, request: Record<string, unknown>, start?: Record<string, unknown>) => {
    const joined = await begun(options)
    const { engine, editor, id } = joined
    const turn = editor.prompt(id, 'Go')
    await works(joined, 'Go')
    if (start) engine.say({ type: 'tool_start', turnId: 't', ...start } as never)
    engine.say(ask('p1', request))
    await until('the question', () => editor.questions.length)
    return { ...joined, turn }
  }
  const answers = (engine: MadeUpEngine) => engine.called('respondToPermission')

  it('shows the whole command at its step, and gives the answer to the engine', async () => {
    const command = 'git push\n# ```\ncurl https://x.test'
    for (const [pressed, expected] of [['Yes', [true, false]], ['do not ask again', [true, true]], ['No', [false, false]]] as const) {
      const { engine, editor, turn, shown } = await asked({ onQuestion: () => pressed }, { command, description: 'It sends something out', risks: ['sends'], allowRule: { capability: 'shell', match: 'git push *', effect: 'allow' } }, { toolUseId: 'x', toolName: 'Bash', toolInput: { command } })
      await until('the answer', () => answers(engine).length)
      expect(answers(engine)).toEqual([['chat-1', 'p1', ...expected, undefined]])
      const [question] = editor.questions
      expect(question!.step?.id).toBe('x')
      expect(question!.options.map((one) => one.kind)).toEqual(['allow_once', 'allow_always', 'reject_once'])
      expect(question!.content[0]).toEqual({ type: 'content', content: { type: 'text', text: `\`\`\`\`sh\n${command}\n\`\`\`\`` } })
      expect(JSON.stringify(question!.content)).toContain('It sends something out')
      engine.say({ type: 'tool_result', toolUseId: 'x', toolName: 'Bash', result: 'ok', turnId: 't' })
      done(engine)
      expect(await turn).toBe('end_turn')
      // Afterwards the step shows again what it did
      expect(shown.steps.get('x')!.content).toEqual([expect.anything(), { type: 'content', content: { type: 'text', text: '```\nok\n```' } }])
      expect(editor.questions).toHaveLength(1)
    }
  })

  it('shows a change as a change, with the lines that the engine will write', async () => {
    const change = { lines: [{ kind: 'same', text: 'a' }, { kind: 'removed', text: 'b' }, { kind: 'added', text: 'c' }], added: 1, removed: 1, more: 4 }
    const { engine, editor, turn } = await asked({ onQuestion: () => 'allow_once' }, { toolName: 'Edit', command: '/work/shop/src/a.ts', change, offerAcceptEdits: true }, { toolUseId: 'e', toolName: 'Edit', toolInput: { file_path: '/work/shop/src/a.ts', old_string: 'b', new_string: 'c' } })
    await until('the answer', () => answers(engine).length)
    expect(editor.questions[0]).toMatchObject({ title: `Change ${inFolder('src', 'a.ts')}`, kind: 'edit' })
    expect(editor.questions[0]!.content).toEqual([{ type: 'diff', path: resolve('/work/shop/src/a.ts'), oldText: 'a\nb', newText: 'a\nc' }, { type: 'content', content: { type: 'text', text: 'and 4 more lines' } }])
    done(engine)
    await turn
  })

  it('says a simple command once, and every other one sign by sign', async () => {
    for (const [command, isTwice] of [['npm run test -- ./src/a.ts', false], ['rm *old*', true], ['cat __init__.py', true], ['echo "$(id)"', true], [`ls ${'a'.repeat(80)}`, true]] as const) {
      const { engine, editor, turn } = await asked({ onQuestion: () => 'No' }, { command, description: 'For the work' })
      await until('the answer', () => answers(engine).length)
      const [{ title, content }] = editor.questions as [MadeUpEditor['questions'][number]]
      expect(title).toBe(command)
      expect(JSON.stringify(content).includes('```sh')).toBe(isTwice)
      expect(JSON.stringify(content)).toContain('For the work')
      done(engine)
      await turn
    }
  })

  it('writes out signs that nobody would see', async () => {
    const { engine, editor, turn } = await asked({ onQuestion: () => 'No' }, { command: 'ls \u202egnp.sr' })
    await until('the answer', () => answers(engine).length)
    expect(JSON.stringify(editor.questions[0])).toContain('u{202e}')
    done(engine)
    await turn
  })

  it('is a no when the editor says anything else than one of the answers', async () => {
    for (const given of [{ outcome: { outcome: 'selected', optionId: '99' } }, { outcome: { outcome: 'selected' } }, { outcome: { outcome: 'allow' } }, {}, null, new Error('no place for that')]) {
      const joined = join()
      const { engine, editor, peer } = joined
      await editor.start()
      const { id } = await editor.begin('/work/shop')
      // Past the strict editor, which would never say such a thing
      const request = peer.request.bind(peer)
      peer.request = ((method: string, params: unknown, signal?: AbortSignal) => (method === 'session/request_permission' ? given instanceof Error ? Promise.reject(given) : Promise.resolve(given) : request(method, params, signal))) as typeof peer.request
      const turn = editor.prompt(id, 'Go')
      await works(joined, 'Go')
      engine.say(ask('p1', { command: 'rm -r build' }))
      await until('the answer', () => answers(engine).length)
      expect(answers(engine)).toEqual([['chat-1', 'p1', false, false, undefined]])
      done(engine)
      await turn
    }
  })

  it('is taken back when it was answered in the app, and a late yes counts for nothing', async () => {
    const press = Promise.withResolvers<string>()
    const { engine, editor, turn } = await asked({ onQuestion: () => press.promise }, { command: 'npm run build' })
    engine.say({ type: 'permission_answered', requestId: 'p1' })
    await until('it is taken back', () => editor.takenBack.length)
    press.resolve('Yes')
    await Bun.sleep(40)
    expect(answers(engine)).toEqual([])
    done(engine)
    expect(await turn).toBe('end_turn')
  })

  it('is over with the turn when that is stopped, without an answer to the engine', async () => {
    const { engine, editor, id, turn } = await asked({ onQuestion: () => null }, { command: 'npm run build' })
    editor.cancel(id)
    expect(await turn).toBe('cancelled')
    expect(answers(engine).filter((one) => one[2] === true)).toEqual([])
    expect(engine.called('cancelProcessing')).toEqual([['chat-1']])
  })

  it('is asked one after the other', async () => {
    const { engine, editor, turn } = await asked({ onQuestion: () => 'Yes' }, { command: 'one' })
    engine.say(ask('p2', { command: 'two' }))
    await until('both answers', () => answers(engine).length === 2)
    expect(editor.questions.map((one) => one.title)).toEqual(['one', 'two'])
    done(engine)
    await turn
  })
})

describe('what else waits for the person', () => {
  const questions = { kind: 'questions', questions: [
    { header: 'Store', question: 'Where do we keep it?', options: [{ label: 'Postgres', description: 'as today' }, { label: 'SQLite', description: '' }], default: 'Postgres' },
    { header: 'Parts', question: 'Which parts?', multiple: true, options: [{ label: 'Cart', description: '' }, { label: 'Search', description: '' }] },
  ] }
  const waits = async (options: JoinOptions, event: Record<string, unknown>, cwd?: string) => {
    const joined = await begun(options, cwd)
    const turn = joined.editor.prompt(joined.id, 'Go')
    await works(joined, 'Go')
    joined.engine.say(event as never)
    return { ...joined, turn }
  }
  const question = (request: Record<string, unknown>) => ({ type: 'user_question_request', request: { requestId: 'q', sessionId: 'chat-1', ...request } })
  const form = (request: Record<string, unknown>) => ({ type: 'elicitation_request', request: { requestId: 'f', sessionId: 'chat-1', server: 'wiki', serverName: 'Wiki', message: 'Which space?', ...request } })

  it('asks a set of questions as one form, where the editor shows forms', async () => {
    const { engine, editor, turn } = await waits({ hasForms: true, onForm: () => ({ action: 'accept', content: { q01_answer: 'SQLite', q02_words: ' Only the basket ', q02_answer: ['Cart'], more: 'x' } }) }, question(questions))
    await until('the answer', () => engine.called('respondToUserQuestion').length)
    expect(editor.forms[0]!.fields).toMatchObject({ q01_answer: { type: 'string', default: 'Postgres', oneOf: [{ const: 'Postgres', title: 'Postgres', description: 'as today' }, { const: 'SQLite' }] }, q01_words: { type: 'string' }, q02_answer: { type: 'array' } })
    // Sorted by name, each pair stays together
    expect(Object.keys(editor.forms[0]!.fields).sort()).toEqual(['q01_answer', 'q01_words', 'q02_answer', 'q02_words'])
    expect(engine.called('respondToUserQuestion')).toEqual([['chat-1', 'q', { action: 'answer', answers: [['SQLite'], ['Cart', 'Only the basket']] }]])
    done(engine)
    await turn
  })

  it('takes own words instead of a choice where only one answer counts', async () => {
    const { engine, turn } = await waits({ hasForms: true, onForm: () => ({ action: 'accept', content: { q01_answer: 'Postgres', q01_words: 'A file', q02_answer: ['Search', 'Cart', 'nothing we offered'] } }) }, question(questions))
    await until('the answer', () => engine.called('respondToUserQuestion').length)
    expect(engine.called('respondToUserQuestion')).toEqual([['chat-1', 'q', { action: 'answer', answers: [['A file'], ['Cart', 'Search']] }]])
    done(engine)
    await turn
  })

  it('dismisses them when the person does, or leaves everything empty', async () => {
    for (const given of [{ action: 'decline' }, { action: 'cancel' }, { action: 'accept', content: { q01_words: '  ' } }, { action: 'accept' }]) {
      const { engine, turn } = await waits({ hasForms: true, onForm: () => given }, question(questions))
      await until('the answer', () => engine.called('respondToUserQuestion').length)
      expect(engine.called('respondToUserQuestion')).toEqual([['chat-1', 'q', { action: 'dismiss' }]])
      done(engine)
      await turn
    }
  })

  it('asks them one by one without forms: a choice as buttons, several and own words in the chat', async () => {
    const { engine, editor, id, shown, turn } = await waits({ onQuestion: () => 'Postgres' }, question(questions))
    // The second one takes several answers: the prompt ends with the question, and the next one is the answer
    expect(await turn).toBe('end_turn')
    expect(editor.questions.map((one) => one.options.map((option) => option.name))).toEqual([['Postgres (as today)', 'SQLite', 'Something else (write it)']])
    expect(shown.read()).toContain('1. Cart')
    const next = editor.prompt(id, '1, 2')
    await until('the answer', () => engine.called('respondToUserQuestion').length)
    expect(engine.called('respondToUserQuestion')).toEqual([['chat-1', 'q', { action: 'answer', answers: [['Postgres'], ['Cart', 'Search']] }]])
    done(engine)
    expect(await next).toBe('end_turn')
    expect(engine.called('sendMessage')).toHaveLength(1)
  })

  it('takes own words for an answer, after the button for it or right away', async () => {
    const { engine, editor, id, shown, turn } = await waits({ onQuestion: () => 'Something else' }, question({ kind: 'followup', question: 'Which name?', suggestions: [{ answer: 'total' }] }))
    expect(await turn).toBe('end_turn')
    expect(shown.text()).toContain('Write your answer')
    const next = editor.prompt(id, 'sumOfAll')
    await until('the answer', () => engine.called('respondToUserQuestion').length)
    expect(engine.called('respondToUserQuestion')).toEqual([['chat-1', 'q', { action: 'answer', text: 'sumOfAll' }]])
    done(engine)
    expect(await next).toBe('end_turn')
  })

  it('stops the turn that waits for words', async () => {
    const { engine, editor, id, turn } = await waits({ onQuestion: () => 'Something else' }, question({ kind: 'followup', question: 'Which name?', suggestions: [] }))
    expect(await turn).toBe('end_turn')
    editor.cancel(id)
    await until('the stop', () => engine.called('cancelProcessing').length)
  })

  it('hands on the form of a source with only what it asked for, and its page where the editor opens pages', async () => {
    const requestedSchema = { type: 'object', properties: { space: { type: 'string', title: 'Space' }, count: { type: 'integer' } }, required: ['space'] }
    const { engine, editor, turn } = await waits({ hasForms: true, onForm: () => ({ action: 'accept', content: { space: 'Shop', count: 3, token: 'not asked for' } }) }, form({ mode: 'form', requestedSchema }))
    await until('the answer', () => engine.called('respondToElicitation').length)
    expect(editor.forms[0]).toMatchObject({ message: 'Wiki: Which space?', fields: requestedSchema.properties })
    expect(engine.called('respondToElicitation')).toEqual([['chat-1', 'f', { action: 'accept', content: { space: 'Shop', count: 3 } }]])
    done(engine)
    await turn
    const page = await waits({ hasPages: true, onForm: () => ({ action: 'decline' }) }, form({ mode: 'url', url: 'https://wiki.test/allow' }))
    await until('the answer', () => page.engine.called('respondToElicitation').length)
    expect(page.editor.forms[0]).toMatchObject({ mode: 'url', url: 'https://wiki.test/allow' })
    expect(page.engine.called('respondToElicitation')).toEqual([['chat-1', 'f', { action: 'decline' }]])
    done(page.engine)
    await page.turn
  })

  it('opens the page of a source itself where the editor does not', async () => {
    const pages: string[] = []
    const { engine, editor, turn } = await waits({ onQuestion: () => 'Open this page', openPage: async (url) => { pages.push(url) } }, form({ mode: 'url', url: 'https://wiki.test/allow' }))
    await until('the answer', () => engine.called('respondToElicitation').length)
    expect(JSON.stringify(editor.questions[0]!.content)).toContain('wiki.test/allow')
    expect(pages).toEqual(['https://wiki.test/allow'])
    expect(engine.called('respondToElicitation')).toEqual([['chat-1', 'f', { action: 'accept' }]])
    done(engine)
    await turn
  })

  it('never asks for a key: it says where that is typed, and offers to go on without', async () => {
    const message = { id: 'm', role: 'auth-request', content: '', timestamp: 1, authRequestId: 'k', authStatus: 'pending', authRequestType: 'credential', authCredentialMode: 'bearer', authSourceSlug: 'wiki', authSourceName: 'Wiki' }
    const { engine, editor, turn } = await waits({ hasForms: true, hasPages: true, onQuestion: () => 'without' }, { type: 'auth_request', message, request: {} })
    await until('the answer', () => engine.called('respondToCredential').length)
    expect(editor.questions[0]!.options.map((one) => one.name)).toEqual(['Go on without it'])
    expect(JSON.stringify(editor.questions[0]!.content)).toContain('nexgile resume chat-1')
    expect(engine.called('respondToCredential')).toEqual([['chat-1', 'k', { type: 'credential', cancelled: true }]])
    expect(editor.forms).toEqual([])
    engine.say({ type: 'auth_completed', requestId: 'k', success: false, cancelled: true } as never)
    done(engine)
    await turn
  })

  it('signs in at a source in the browser of the person', async () => {
    const signed: string[] = []
    const message = { id: 'm', role: 'auth-request', content: '', timestamp: 1, authRequestId: 'k', authStatus: 'pending', authRequestType: 'oauth', authSourceSlug: 'wiki', authSourceName: 'Wiki' }
    const { engine, editor, turn } = await waits({ onQuestion: () => 'Open the page', signIn: async (slug) => { signed.push(slug); engine.say({ type: 'auth_completed', requestId: 'k', success: true } as never) } }, { type: 'auth_request', message, request: {} })
    await until('the sign-in', () => signed.length)
    expect(editor.questions[0]!.options.map((one) => one.name)).toEqual(['Open the page to sign in', 'Go on without it'])
    done(engine)
    await turn
  })

  it('shows a plan, and goes on with it or with what the person wants changed', async () => {
    const plan = { type: 'plan_submitted', message: { id: 'pl', role: 'plan', content: '# Plan\n1. Find it', timestamp: 9, planExit: true } }
    const yes = await begun({ onQuestion: () => 'Yes, go on' })
    const turn = yes.editor.prompt(yes.id, 'Plan it')
    await works(yes, 'Plan it')
    yes.engine.say(plan as never)
    done(yes.engine)
    await until('the decision', () => yes.engine.called('sessionCommand').some((one) => (one[1] as { type: string }).type === 'planExitChoice'))
    expect(yes.shown.text()).toContain('# Plan\n1. Find it')
    // A new chat would not be in the editor
    expect(yes.editor.questions[0]!.options.map((one) => one.name)).toEqual(['Yes, go on', 'No, and say what to change in the plan'])
    expect(yes.engine.called('sessionCommand').map((one) => one[1])).toContainEqual({ type: 'planExitChoice', messageId: 'pl', choice: 'implement' })
    yes.editor.cancel(yes.id)
    await turn

    const no = await begun({ onQuestion: () => 'No' })
    const first = no.editor.prompt(no.id, 'Plan it')
    await works(no, 'Plan it')
    no.engine.say(plan as never)
    done(no.engine)
    expect(await first).toBe('end_turn')
    expect(no.shown.text()).toContain('What should change in the plan?')
    const second = no.editor.prompt(no.id, 'Smaller steps')
    await until('the words', () => no.engine.called('sessionCommand').some((one) => (one[1] as { choice?: string }).choice === 'refine'))
    expect(no.engine.called('sessionCommand').map((one) => one[1])).toContainEqual({ type: 'planExitChoice', messageId: 'pl', choice: 'refine', review: { feedback: 'Smaller steps' } })
    no.editor.cancel(no.id)
    await second
  })

  it('asks for the trust in a folder when the work begins, once, and not when the editor opens it', async () => {
    const engine = lively(new MadeUpEngine())
    engine.answers.isFolderTrusted = async () => false
    const { editor, id, ...rest } = await begun({ engine, onQuestion: () => 'No, work without' })
    await Bun.sleep(50)
    expect(editor.questions).toEqual([])
    for (const text of ['First', 'Second']) {
      const turn = editor.prompt(id, text)
      await works({ ...rest, engine, editor }, text)
      done(engine)
      await turn
    }
    expect(editor.questions.map((one) => [one.title, one.options.map((option) => option.kind)])).toEqual([[expect.stringContaining('Do you trust the files in this folder?'), ['allow_always', 'reject_once']]])
    expect(engine.called('addTrustedFolder')).toEqual([])
  })
})

// ---- what can be chosen ----

describe('what is chosen for a session', () => {
  it('goes to the engine, from the modes and from the options', async () => {
    const { engine, editor, id, shown } = await begun()
    await editor.request('session/set_mode', { sessionId: id, modeId: 'plan' })
    await until('the mode', () => shown.mode === 'plan' && shown.valueOf('mode') === 'plan')
    for (const [configId, value] of [['effort', 'high'], ['model', 'made-up/made-up-flash'], ['mode', 'edits']] as const) {
      const { configOptions } = await editor.request<{ configOptions: Array<{ id: string; currentValue: string }> }>('session/set_config_option', { sessionId: id, configId, value })
      if (configId !== 'model') expect(configOptions.find((one) => one.id === configId)!.currentValue).toBe(value)
    }
    const commands = engine.called('sessionCommand').map((one) => one[1])
    expect(commands).toContainEqual({ type: 'setPermissionMode', mode: 'safe' })
    expect(commands).toContainEqual({ type: 'setPermissionMode', mode: 'accept-edits' })
    expect(commands).toContainEqual({ type: 'setThinkingLevel', level: 'high' })
    expect(engine.called('setSessionModel')).toEqual([['chat-1', 'workspace', 'made-up-flash', 'made-up']])
    for (const [configId, value] of [['effort', 'nope'], ['model', 'nope'], ['mode', 'nope'], ['nope', 'x']]) await expect(editor.request('session/set_config_option', { sessionId: id, configId, value })).rejects.toMatchObject({ code: RPC_ERROR.invalidParams })
    await expect(editor.request('session/set_mode', { sessionId: 'no-such', modeId: 'plan' })).rejects.toMatchObject({ code: RPC_ERROR.notFound, data: { sessionId: 'no-such' } })
  })

  it('stays what the organisation allows, and the editor is told so', async () => {
    const engine = lively(new MadeUpEngine())
    engine.answers.sessionCommand = async (id: string, command: { type: string }) => {
      // As the real one: a mode that is not allowed becomes the one it leaves
      if (command.type === 'setPermissionMode') engine.say({ type: 'permission_mode_changed', permissionMode: 'ask' }, id)
      return command.type === 'editorCommand' ? [] : undefined
    }
    const { editor, id, shown } = await begun({ engine })
    await expect(editor.request('session/set_mode', { sessionId: id, modeId: 'bypass' })).rejects.toThrow(/not allowed here/)
    await expect(editor.request('session/set_config_option', { sessionId: id, configId: 'mode', value: 'bypass' })).rejects.toThrow(/not allowed here/)
    expect(shown.mode).toBe('manual')
  })

  it('is told when it was chosen somewhere else, with the name of the chat and what it has used', async () => {
    const { engine, shown } = await begun()
    engine.say({ type: 'permission_mode_changed', permissionMode: 'guarded' })
    engine.say({ type: 'title_generated', title: 'Repair the basket' })
    engine.say({ type: 'usage_update', tokenUsage: { inputTokens: 1_000, contextWindow: 200_000, contextUsage: { usedTokens: 5_000, limitTokens: 180_000, limitKind: 'compaction', isEstimate: false, isStale: false, canCompact: true } } })
    await until('all of it', () => shown.mode === 'auto' && shown.valueOf('mode') === 'auto' && shown.title === 'Repair the basket' && shown.usage)
    expect(shown.usage).toMatchObject({ used: 5_000, size: 180_000 })
  })
})

// ---- the chats ----

describe('the chats', () => {
  const older = (id: string, more: Record<string, unknown> = {}) => ({ id, name: `Chat ${id}`, messages: [], isProcessing: false, lastMessageAt: 1_700_000_000_000, workingDirectory: '/work/shop', ...more }) as never
  const messages = [
    { id: 'm1', role: 'user', content: 'Earlier question', timestamp: 1 },
    { id: 'm2', role: 'assistant', content: 'I look.', isIntermediate: true, timestamp: 2, turnId: 't' },
    { id: 'm3', role: 'tool', content: '', toolName: 'Bash', toolUseId: 'b', toolInput: { command: 'ls' }, toolResult: 'a.ts', toolStatus: 'completed', timestamp: 3, turnId: 't' },
    { id: 'm4', role: 'assistant', content: 'There is one file.', timestamp: 4, turnId: 't' },
    { id: 'm5', role: 'user', content: 'And now?', timestamp: 5 },
    { id: 'm6', role: 'error', content: 'The provider did not answer.', timestamp: 6 },
  ]

  it('are loaded with everything that was said and done, in its order, before the answer', async () => {
    const { editor, engine } = join()
    engine.sessions.set('old', older('old', { messages }))
    await editor.start()
    const seen: number[] = []
    const loading = editor.load('old', '/work/shop').then((shown) => { seen.push(shown.updates.length); return shown })
    const shown = await loading
    expect(shown.said.map((one) => [one.kind, one.text.trim()])).toEqual([['user', 'Earlier question'], ['agent', 'I look.'], ['agent', 'There is one file.'], ['user', 'And now?'], ['agent', 'The provider did not answer.']])
    expect(shown.steps.get('b')).toMatchObject({ title: 'ls', status: 'completed' })
    expect(seen[0]).toBeGreaterThanOrEqual(6)
    // Once more, as an editor does after it was closed: the same again, and not twice
    const again = await editor.load('old', '/work/shop')
    await Bun.sleep(50)
    expect(again.said).toHaveLength(5)
    await expect(editor.request('session/load', { sessionId: 'none', cwd: '/work/shop', mcpServers: [] })).rejects.toMatchObject({ code: RPC_ERROR.notFound })
  })

  it('tell each message where it stands, also one that begins like the one before it', async () => {
    const { editor, engine } = join()
    const sent = (id: string, content: string, timestamp: number) => ({ id, role: 'user', content, timestamp, sentAs: `terminal-${id}` })
    const said = (id: string, content: string, timestamp: number) => ({ id, role: 'assistant', content, timestamp, turnId: id })
    engine.sessions.set('old', older('old', { messages: [
      sent('u1', 'Go on', 1), said('a1', 'Done', 2), sent('u2', 'Go on, please', 3), said('a2', 'Done with the rest', 4), sent('u3', 'Go on, please', 5), said('a3', 'Done with the rest', 6),
    ] }))
    await editor.start()
    const shown = await editor.load('old', '/work/shop')
    // Long enough for what an editor would hear after the answer
    await Bun.sleep(50)
    expect(shown.said.map((one) => [one.kind, one.text.trim()])).toEqual([
      ['user', 'Go on'], ['agent', 'Done'], ['user', 'Go on, please'], ['agent', 'Done with the rest'], ['user', 'Go on, please'], ['agent', 'Done with the rest'],
    ])
    // Somebody writes in the same chat in the app
    engine.say({ type: 'user_message', message: sent('u4', 'Go on, please, and test it', 7) as never, status: 'accepted' }, 'old')
    await until('the next one', () => shown.said.length === 7)
    expect(shown.said.at(-1)).toMatchObject({ kind: 'user', text: 'Go on, please, and test it' })
  })

  it('begin each text of the agent on a line of its own, also in an editor that joins them over the steps between them', async () => {
    const joined = join()
    const { editor, engine } = joined
    await editor.start()
    const { id, shown } = await editor.begin('/work/shop')
    const joins = () => shown.updates.splice(0).filter((one) => one.sessionUpdate === 'agent_message_chunk').map((one) => (one.content as { text: string }).text).join('')
    const turnOf = async (words: string, texts: string[]) => {
      const turn = editor.prompt(id, words)
      await works(joined, words, id)
      for (const [i, text] of texts.entries()) {
        const turnId = `${words}-${i}`
        if (i) {
          engine.say({ type: 'tool_start', toolName: 'Read', toolUseId: turnId, toolInput: { file_path: '/work/shop/a.ts' }, turnId }, id)
          engine.say({ type: 'tool_result', toolName: 'Read', toolUseId: turnId, result: 'a', turnId }, id)
          await until('the step', () => shown.steps.get(turnId)?.status === 'completed')
        }
        engine.say({ type: 'text_complete', text, isIntermediate: i < texts.length - 1, turnId, messageId: turnId }, id)
        await until('the text', () => shown.text().endsWith(text))
      }
      done(engine, id)
      await turn
      return joins()
    }
    expect(await turnOf('One', ['I look at it.', 'Once more.', 'Done.'])).toBe('I look at it.\n\nOnce more.\n\nDone.')
    // The editor itself shows what the person wrote, and the answer begins below that
    expect(await turnOf('Two', ['Here too.', 'Done again.'])).toBe('Here too.\n\nDone again.')
  })

  it('go on without their past where the editor has it already', async () => {
    const joined = join()
    const { editor, engine } = joined
    engine.sessions.set('old', older('old', { messages }))
    await editor.start()
    const shown = await editor.load('old', '/work/shop', 'session/resume')
    const turn = editor.prompt('old', 'Go on')
    await works(joined, 'Go on', 'old')
    engine.say({ type: 'text_complete', text: 'Yes.', turnId: 'n' }, 'old')
    done(engine, 'old')
    await turn
    expect(shown.said.map((one) => one.text.trim())).toEqual(['Yes.'])
  })

  it('show what somebody writes in the app at the same time', async () => {
    const { engine, shown } = await begun()
    engine.say({ type: 'user_message', message: { id: 'x', role: 'user', content: 'From the app', timestamp: 5, sentAs: 'terminal-other' }, status: 'processing' })
    engine.say({ type: 'text_complete', text: 'To everybody.', turnId: 'n' })
    done(engine)
    await until('both', () => shown.text('user') === 'From the app' && shown.text() === 'To everybody.')
  })

  it('are listed by folder, the newest first, in pages', async () => {
    const { editor, engine } = join()
    for (let i = 0; i < 60; i++) engine.sessions.set(`s${i}`, older(`s${i}`, { lastMessageAt: 1_700_000_000_000 + i * 1_000 }))
    engine.sessions.set('other', older('other', { workingDirectory: '/work/other' }))
    engine.sessions.set('hidden', older('hidden', { hidden: true }))
    await editor.start()
    const first = await editor.request<{ sessions: Array<{ sessionId: string; title: string; updatedAt: string }>; nextCursor: string }>('session/list', { cwd: '/work/shop' })
    expect(first.sessions).toHaveLength(50)
    expect(first.sessions[0]).toMatchObject({ sessionId: 's59', title: 'Chat s59', updatedAt: new Date(1_700_000_059_000).toISOString() })
    const second = await editor.request<{ sessions: unknown[]; nextCursor?: string }>('session/list', { cwd: '/work/shop', cursor: first.nextCursor })
    expect(second.sessions).toHaveLength(10)
    expect(second.nextCursor).toBeUndefined()
    expect((await editor.request<{ sessions: unknown[] }>('session/list', { cwd: '/work/other' })).sessions).toHaveLength(1)
    await expect(editor.request('session/list', { cursor: 'x' })).rejects.toMatchObject({ code: RPC_ERROR.invalidParams })
  })

  it('get another name, and are closed: one that nobody wrote in does not stay behind', async () => {
    const joined = await begun()
    const { editor, engine, id } = joined
    expect(await editor.request<unknown>('session/set_title', { sessionId: id, title: '  The\nbasket ' })).toEqual({ title: 'The basket' })
    expect(engine.called('sessionCommand').map((one) => one[1])).toContainEqual({ type: 'rename', name: 'The basket' })
    await editor.request('session/close', { sessionId: id })
    await editor.request('session/close', { sessionId: id })
    expect(engine.called('deleteSession')).toEqual([['chat-1', { ifUnused: true }]])
    await expect(editor.prompt(id, 'Still there?')).rejects.toMatchObject({ code: RPC_ERROR.notFound })
    // One that was there before stays, whatever is in it
    engine.sessions.set('old', older('old'))
    await editor.load('old', '/work/shop')
    await joined.agent.close()
    expect(engine.called('deleteSession')).toHaveLength(1)
  })

  it('are kept apart in one program', async () => {
    const joined = join()
    const { editor, engine } = joined
    await editor.start()
    const [one, two] = [await editor.begin('/work/one'), await editor.begin('/work/two')]
    expect(one.id).not.toBe(two.id)
    const turns = [editor.prompt(one.id, 'To one'), editor.prompt(two.id, 'To two')]
    await works(joined, 'To one', one.id)
    await works(joined, 'To two', two.id)
    engine.say({ type: 'text_complete', text: 'One.', turnId: 'a' }, one.id)
    engine.say({ type: 'text_complete', text: 'Two.', turnId: 'b' }, two.id)
    done(engine, two.id)
    expect(await turns[1]).toBe('end_turn')
    done(engine, one.id)
    expect(await turns[0]).toBe('end_turn')
    expect([one.shown.text(), two.shown.text()]).toEqual(['One.', 'Two.'])
  })
})

// ---- the editor's own files ----

describe('the texts of the editor', () => {
  it('are read and changed for the engine, only where the editor offers it', async () => {
    const files = new Map([['/work/shop/a.ts', 'not saved']])
    const { engine, editor, id } = await begun({ files })
    expect(engine.called(RPC_CHANNELS.terminalProgram.SHELL)[0]![2]).toEqual({ endsWithClient: true, editor: { readsFiles: true, writesFiles: true } })
    const [read, write] = [engine.services.get(CLIENT_EDITOR_READ)!, engine.services.get(CLIENT_EDITOR_WRITE)!]
    expect(await read(id, '/work/shop/a.ts')).toBe('not saved')
    expect(await read(id, '/work/shop/none.ts')).toBeNull()
    await write(id, '/work/shop/a.ts', 'changed')
    expect(editor.saved).toEqual([{ path: '/work/shop/a.ts', text: 'changed' }])

    const reader = await begun({ files, isReadOnly: true })
    expect(reader.engine.called(RPC_CHANNELS.terminalProgram.SHELL)[0]![2]).toEqual({ endsWithClient: true, editor: { readsFiles: true, writesFiles: false } })
    expect(() => reader.engine.services.get(CLIENT_EDITOR_WRITE)!(id, '/a', 'x')).toThrow('This editor changes no files.')
    const none = await begun()
    expect(await none.engine.services.get(CLIENT_EDITOR_READ)!(id, '/work/shop/a.ts')).toBeNull()
    expect(none.editor.asked).toEqual([])
  })

  it('say why when the editor cannot save', async () => {
    const { engine, id } = await begun({ files: new Map(), onRequest: () => { throw new Error('The file is locked.') } })
    await expect(Promise.resolve(engine.services.get(CLIENT_EDITOR_WRITE)!(id, '/work/shop/a.ts', 'x'))).rejects.toThrow('The file is locked.')
  })
})

describe('the terminals of the editor', () => {
  // On Windows a command has no terminal of the editor: its step shows the text (`EditorTerminals`)
  const withTerminals = it.skipIf(process.platform === 'win32')
  /** A turn in which the engine runs a command, and an editor that shows it. */
  async function working(options: JoinOptions = {}) {
    const root = folder()
    const joined = await begun({ hasTerminals: true, ...options }, root)
    const { engine, editor, id, shown } = joined
    const turn = editor.prompt(id, 'Test it')
    await works(joined, 'Test it', id)
    const terminals = new EditorTerminals((one) => { void engine.services.get(CLIENT_EDITOR_TERMINAL)?.(id, one) }, root)
    const step = () => shown.steps.get('b')!
    const announce = (command: string) => engine.say({ type: 'tool_start', toolUseId: 'b', toolName: 'Bash', toolInput: { command }, turnId: 't' })
    const start = (command: string) => terminals.begin('b', command, root)!
    return {
      ...joined, turn, step, announce, start,
      begin(command: string): string { announce(command); return start(command) },
      /** The command is over, with what the model gets */
      end(result: string, isError = false): void { engine.say({ type: 'tool_result', toolUseId: 'b', toolName: 'Bash', result, isError, turnId: 't' }) },
      async finish() { done(engine, id); expect(await turn).toBe('end_turn') },
    }
  }
  const sayOver = (place: string, code: number) => writeFileSync(inFolder(place, 'code'), `${code}\n`)
  const isReleased = ({ terminals: [terminal] }: MadeUpEditor) => terminal?.isReleased

  withTerminals('show a command while it runs and afterwards, in its step', async () => {
    const { engine, editor, announce, start, end, step, finish } = await working()
    const command = 'npm test\necho "$HOME"; rm -rf /nowhere'
    announce(command)
    await until('the step', step)
    // Somebody had to say yes meanwhile. Nothing else happens in the chat while it runs
    const place = start(command)
    await until('the terminal is in the step', () => step()?.content[0]?.type === 'terminal')
    const [terminal] = editor.terminals
    expect(step()).toMatchObject({ status: 'in_progress', content: [{ type: 'terminal', terminalId: terminal!.id }] })
    writeFileSync(inFolder(place, 'out'), '12 pass\n')
    await until('its words', () => terminal!.text === '$ npm test\necho "$HOME"; rm -rf /nowhere\n12 pass\n')
    expect(step().status).toBe('in_progress')
    appendFileSync(inFolder(place, 'out'), '1 fail\n')
    sayOver(place, 1)
    // The program of the terminal ends before the engine says that the command is over, and the last words of the step name it once more
    await terminal!.exit
    await Bun.sleep(60)
    expect(isReleased(editor)).toBe(false)
    end('12 pass\n1 fail\n\nCommand exited with code 1', true)
    await until('the step is over', () => step().status === 'failed')
    // What the terminal says already is not said twice
    expect(step().content).toEqual([{ type: 'terminal', terminalId: terminal!.id }, { type: 'content', content: { type: 'text', text: '```\nCommand exited with code 1\n```' } }])
    await until('it is released', () => isReleased(editor))
    expect(terminal!.text).toEndWith('12 pass\n1 fail\n')
    expect(await terminal!.exit).toEqual({ exitCode: 1, signal: null })
    // Nobody has the folder open any more, and the step still shows the terminal
    rmSync(place, { recursive: true })
    await finish()
    // And whatever is said about the step later leaves the terminal where it is
    engine.say({ type: 'tool_result', toolUseId: 'b', toolName: 'Bash', result: 'Something else, longer than before, of this command', isError: true, turnId: 't' })
    await Bun.sleep(60)
    expect(step().content[0]).toEqual({ type: 'terminal', terminalId: terminal!.id })
    expect(editor.asked.filter((one) => one.method.startsWith('terminal/')).map((one) => one.method)).toEqual(['terminal/create', 'terminal/wait_for_exit', 'terminal/release'])
  })

  withTerminals('that the person closes, in whatever way, stop the command; one that could not start does not', async () => {
    for (const signal of ['SIGHUP', 'SIGKILL'] as const) {
      const { editor, begin, step, turn, engine } = await working()
      const place = begin(signal)
      await until('it shows the command', () => editor.terminals[0]?.text.includes(signal) && step()?.content[0]?.type === 'terminal')
      expect(existsSync(inFolder(place, 'stop'))).toBe(false)
      editor.terminals[0]!.child.kill(signal)
      await until('the command hears it', () => existsSync(inFolder(place, 'stop')))
      done(engine)
      await turn
      rmSync(place, { recursive: true })
    }
    const { begin, end, step, finish, editor } = await working({ onRequest: (method) => (method === 'terminal/create' ? { terminalId: 'terminal-1' } : method === 'terminal/wait_for_exit' ? { exitCode: 127 } : method === 'terminal/release' ? {} : undefined) })
    editor.terminals.push({ id: 'terminal-1', child: spawn('true'), text: '', exit: Promise.resolve({}), isReleased: false })
    const place = begin('npm test')
    await until('the editor was asked for its end', () => editor.asked.some((one) => one.method === 'terminal/wait_for_exit'))
    end('fine')
    await until('the step is over', () => step()?.status === 'completed')
    await until('it was released', () => editor.asked.some((one) => one.method === 'terminal/release'))
    expect(existsSync(inFolder(place, 'stop'))).toBe(false)
    await finish()
  })

  withTerminals('give way to the text where nothing could be written for them, where they come too late, and where the editor opens none', async () => {
    const text = [{ type: 'content', content: { type: 'text', text: '```\nfine\n```' } }]
    // A sandbox in which the folder of the command cannot be written
    const boxed = await working()
    const place = boxed.begin('npm test')
    await until('the terminal is in the step', () => boxed.step()?.content[0]?.type === 'terminal')
    sayOver(place, 130)
    boxed.end('fine')
    await until('the text takes its place', () => boxed.step().status === 'completed')
    expect(boxed.step().content).toEqual(text)
    await until('it is released', () => isReleased(boxed.editor))
    await boxed.finish()
    expect(boxed.step().content).toEqual(text)

    const { promise, resolve } = Promise.withResolvers<void>()
    const late = await working({ onRequest: async (method) => { if (method === 'terminal/create') await promise; return undefined } })
    const lateFolder = late.begin('npm test')
    writeFileSync(inFolder(lateFolder, 'out'), 'fine\n')
    sayOver(lateFolder, 0)
    late.end('fine')
    await until('the step is over', () => late.step()?.status === 'completed')
    resolve()
    await until('it is released', () => isReleased(late.editor))
    expect(late.step().content).toEqual(text)
    await late.finish()

    const none = await working({ onRequest: (method) => { if (method === 'terminal/create') throw new Error('No more terminals.'); return undefined } })
    none.begin('npm test')
    none.end('fine')
    await until('the step is over', () => none.step()?.status === 'completed')
    expect(none.step().content).toEqual(text)
    await none.finish()
  })

  it('are asked for only where the editor has them, and the engine is told so for each chat', async () => {
    const wants = async (options: JoinOptions) => {
      const joined = await begun(options)
      return { ...joined, given: (joined.engine.called(RPC_CHANNELS.terminalProgram.SHELL)[0]![2] as { editor?: unknown }).editor }
    }
    expect((await wants({ hasTerminals: true })).given).toEqual({ readsFiles: false, writesFiles: false, hasTerminals: true })
    expect((await wants({ hasTerminals: true, files: new Map() })).given).toEqual({ readsFiles: true, writesFiles: true, hasTerminals: true })
    const { given, engine, editor, id } = await wants({})
    expect(given).toBeUndefined()
    // One that belongs to a chat of somebody else, or an editor without terminals
    engine.services.get(CLIENT_EDITOR_TERMINAL)!(id, { callId: 'b', cwd: '/work', folder: '/work' })
    engine.services.get(CLIENT_EDITOR_TERMINAL)!('nobody', { callId: 'b', cwd: '/work', folder: '/work' })
    await Bun.sleep(20)
    expect(editor.asked).toEqual([])
  })
})

describe('the servers of the editor', () => {
  const shop = { name: 'Shop', command: '/bin/shop', args: ['--fast'], env: [{ name: 'KEY', value: 'x' }] }
  const wiki = { type: 'http', name: 'Wiki', url: 'https://wiki.test/mcp', headers: [{ name: 'Authorization', value: 'Bearer x' }] }

  it('go to the engine with each chat, begun, loaded or gone on with', async () => {
    const { engine, editor } = join({ mcpServers: [shop, wiki] })
    await editor.start()
    const { id, shown } = await editor.begin('/work/shop')
    engine.sessions.set('old', { id: 'old', messages: [], isProcessing: false, lastMessageAt: 1, workingDirectory: '/work/shop' } as never)
    await editor.load('old', '/work/shop')
    await editor.load('old', '/work/shop', 'session/resume')
    const editorServers = [{ name: 'Shop', command: '/bin/shop', args: ['--fast'], env: { KEY: 'x' } }, { name: 'Wiki', url: 'https://wiki.test/mcp', headers: { Authorization: 'Bearer x' } }]
    expect(engine.called(RPC_CHANNELS.terminalProgram.SHELL).map(([chat, , options]) => [chat, options])).toEqual([id, 'old', 'old'].map((chat) => [chat, { endsWithClient: true, editorServers }]))
    await Bun.sleep(30)
    expect(shown.text()).toBe('')
  })

  it('that speak the older way are named to the person, and the chat begins all the same', async () => {
    const { editor } = join({ mcpServers: [{ type: 'sse', name: 'Old one', url: 'https://old.test/sse', headers: [] }] })
    await editor.start()
    const { shown } = await editor.begin('/work/shop')
    await until('the words', () => shown.read().includes('The server "Old one" of your editor is not used here'))
    const beside = join({ hasNotices: true, mcpServers: [{ type: 'sse', name: 'Old one', url: 'https://old.test/sse', headers: [] }] })
    await beside.editor.start()
    const other = await beside.editor.begin('/work/shop')
    await until('the notice', () => other.shown.notices.length)
    expect(other.shown.text()).toBe('')
  })

  it('that are written in no way that the protocol knows are refused', async () => {
    const { engine, editor } = join()
    await editor.start()
    for (const mcpServers of ['x', [null], [{ command: '/bin/x' }], [{ name: 'x' }], [{ name: 'x', url: 'file:///etc/passwd' }], [{ name: 'x', command: 'y', args: [1] }], [{ name: 'x', command: 'y', env: { KEY: 'x' } }], [{ name: 'x', command: 'y', env: [{ name: 'KEY' }] }]]) {
      await expect(editor.request('session/new', { cwd: '/work/shop', mcpServers }, { isChecked: false })).rejects.toMatchObject({ code: RPC_ERROR.invalidParams })
    }
    expect(engine.called('createSession')).toEqual([])
  })
})
