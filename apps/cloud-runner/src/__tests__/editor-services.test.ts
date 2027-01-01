/**
 * RUN-13 steps 6 and 7: the runner's language servers and debugger (`src/editor-services.ts`), on a fake RPC server.
 * - The path rule: absolute, already normal, below `NEXGILE_WORKSPACE_ROOT` after links (never the root itself), for
 *   every `lsp` channel, `debug:launchConfigs`, `debug:setBreakpoints` and the program, folder and breakpoint files
 *   of `debug:start`; a refusal starts nothing and logs `rpc.path_refused` with channel and sub.
 * - A chat in the workspace's own folder: each file's servers run in its repository, never above it.
 * - The limits: 2 debug sessions, a document's size, a program's output per second, a paused session with no client.
 * - `lsp.server_state` and `debug.session` (never a path), the gauges, launch.json's `${env:…}`, the stop.
 * - A Node program starts through the launcher with an inbound socket, and its inspector is reached through that
 *   socket only (Node.js on PATH; skipped with a printed reason otherwise).
 * The debug adapter is a scripted DAP end; the TypeScript server is a small script in a fake package folder.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { connect, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import { CodedError, RPC_CHANNELS, type DebugLaunchConfig, type DebugLaunchConfigsResult, type DebugOutput, type DebugSessionState, type LspAnswer, type LspFileDiagnostics, type LspOpenResult, type LspServerStatus, type PushTarget } from '@nexgile/shared/protocol'
import { getCommandEnvRule, setCommandEnvRule } from '@nexgile/shared/sandbox/command-env'
import type { CommandLauncher, LaunchRequest } from '@nexgile/shared/sandbox/command-launcher'
import type { AdapterFactory } from '@nexgile/server-core/debug/adapters'
import type { DapMessage, DapRequest, DapTransport } from '@nexgile/server-core/debug/dap-protocol'
import { detachDebugClient } from '@nexgile/server-core/handlers/rpc/debug'
import { DOCUMENT_TOO_LARGE } from '@nexgile/server-core/lsp/lsp-manager'
import type { HandlerFn, Principal, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import {
  createRunnerEditorServices,
  EDITOR_LIMITS,
  EDITOR_SERVICES_NOT_SET_UP,
  exportEditorMetrics,
  isWorkspacePath,
  languageOf,
  OUTPUT_TRUNCATED,
  PATH_OUTSIDE_WORKSPACE,
  pathsOfCall,
  registerUnavailableEditorHandlers,
  rootHash,
  stateReason,
  TOO_MANY_DEBUG_SESSIONS,
  type RunnerEditorServices,
  type RunnerEditorServicesOptions,
} from '../editor-services.ts'
import { MetricsRegistry } from '../telemetry/metrics.ts'

// ── Fixture folders ────────────────────────────────────────────────

let base = ''
let ws = ''
let repo = ''
let outside = ''
let pkgs = ''

/** Answers initialize and shutdown; diagnoses each opened or changed text; exits with 3 on a change to CRASH. */
const FAKE_SERVER = `
let buffer = Buffer.alloc(0)
const send = (message) => {
  const text = JSON.stringify({ jsonrpc: '2.0', ...message })
  process.stdout.write('Content-Length: ' + Buffer.byteLength(text) + '\\r\\n\\r\\n' + text)
}
const LIBRARY = process.platform === 'win32' ? 'file:///C:/lib/lib.d.ts' : 'file:///usr/local/lib/lib.d.ts'
const RANGE = { start: { line: 0, character: 6 }, end: { line: 0, character: 7 } }
const diagnose = (uri, text, changed) => {
  if (changed && text.includes('CRASH')) process.exit(3)
  send({ method: 'textDocument/publishDiagnostics', params: { uri, diagnostics: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, severity: 1, message: 'Fake error' }] } })
}
process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk])
  for (;;) {
    const end = buffer.indexOf('\\r\\n\\r\\n')
    if (end === -1) return
    const length = Number(/Content-Length: (\\d+)/i.exec(buffer.subarray(0, end).toString())[1])
    if (buffer.length < end + 4 + length) return
    const message = JSON.parse(buffer.subarray(end + 4, end + 4 + length).toString())
    buffer = buffer.subarray(end + 4 + length)
    if (message.method === 'initialize') send({ id: message.id, result: { capabilities: { textDocumentSync: 1, definitionProvider: true, renameProvider: true } } })
    else if (message.method === 'textDocument/definition') {
      const { uri } = message.params.textDocument
      send({ id: message.id, result: [{ uri, range: RANGE }, { uri: LIBRARY, range: RANGE }] })
    }
    else if (message.method === 'textDocument/rename') {
      const { newName, textDocument: { uri } } = message.params
      send({ id: message.id, result: { changes: { [newName === 'everywhere' ? LIBRARY : uri]: [{ range: RANGE, newText: newName }] } } })
    }
    else if (message.method === 'textDocument/didOpen') diagnose(message.params.textDocument.uri, message.params.textDocument.text, false)
    else if (message.method === 'textDocument/didChange') diagnose(message.params.textDocument.uri, message.params.contentChanges.at(-1).text, true)
    else if (message.method === 'shutdown') send({ id: message.id, result: null })
    else if (message.method === 'exit') process.exit(0)
  }
})
`

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'nexgile-editor-services-')))
  ws = join(base, 'workspace')
  repo = join(ws, 'repo')
  outside = join(base, 'outside')
  pkgs = join(base, 'app')
  mkdirSync(join(repo, 'src'), { recursive: true })
  mkdirSync(outside, { recursive: true })
  mkdirSync(join(base, 'workspace2'), { recursive: true })
  writeFileSync(join(repo, 'src', 'a.ts'), 'const a: number = "x"\n')
  writeFileSync(join(outside, 'secret.ts'), 'export const key = 1\n')
  symlinkSync(outside, join(repo, 'link-out'))
  symlinkSync(join(repo, 'src'), join(repo, 'link-in'))
  // The image's packages, as findPackageDir finds them: typescript-language-server's cli.mjs is the fake server
  const tsls = join(pkgs, 'node_modules', 'typescript-language-server')
  mkdirSync(join(tsls, 'lib'), { recursive: true })
  writeFileSync(join(tsls, 'package.json'), '{"name":"typescript-language-server","version":"0.0.0"}')
  writeFileSync(join(tsls, 'lib', 'cli.mjs'), FAKE_SERVER)
})

const live: RunnerEditorServices[] = []
afterEach(async () => {
  for (const services of live.splice(0)) await services.shutdown()
  rmSync(base, { recursive: true, force: true })
})

// ── A scripted debug adapter ────────────────────────────────────────

class ScriptedAdapter implements DapTransport {
  sent: DapRequest[] = []
  closed = false
  failLaunch: string | null = null
  private seq = 1000
  private messageListeners: Array<(m: DapMessage) => void> = []
  private closeListeners: Array<(e?: Error) => void> = []

  send(message: DapMessage): void {
    if (message.type !== 'request') return
    const request = message as DapRequest
    this.sent.push(request)
    const reply = (body?: unknown, failure?: string) => this.later({
      seq: this.seq++, type: 'response', request_seq: request.seq, command: request.command,
      success: !failure, ...(failure ? { message: failure } : {}), ...(body !== undefined ? { body } : {}),
    } as DapMessage)
    switch (request.command) {
      case 'initialize':
        reply({ supportsConfigurationDoneRequest: true })
        this.event('initialized')
        return
      case 'launch':
        reply(undefined, this.failLaunch ?? undefined)
        return
      case 'setBreakpoints': {
        const lines = ((request.arguments as { breakpoints?: Array<{ line: number }> })?.breakpoints ?? []).map(b => b.line)
        reply({ breakpoints: lines.map(line => ({ line, verified: true })) })
        return
      }
      case 'threads':
        reply({ threads: [{ id: 1, name: 'main' }] })
        return
      case 'stackTrace':
        reply({ stackFrames: [{ id: 1, name: 'main', line: 3, column: 1, source: { path: join(repo, 'app.js') } }] })
        return
      case 'continue':
        reply({})
        this.event('continued', { threadId: 1 })
        return
      case 'disconnect':
        reply({})
        this.later(null)
        return
      default:
        reply({})
    }
  }

  onMessage(listener: (m: DapMessage) => void): void { this.messageListeners.push(listener) }
  onClose(listener: (e?: Error) => void): void { this.closeListeners.push(listener) }
  close(): void {
    if (this.closed) return
    this.closed = true
    for (const listener of this.closeListeners) listener()
  }

  event(event: string, body?: unknown): void {
    this.later({ seq: this.seq++, type: 'event', event, ...(body !== undefined ? { body } : {}) } as DapMessage)
  }
  /** Stops at a breakpoint. */
  pauseAtBreakpoint(): void { this.event('stopped', { reason: 'breakpoint', threadId: 1 }) }
  print(category: string, output: string): void { this.event('output', { category, output }) }
  exit(): void { this.event('terminated') }

  /** Answers after the caller's turn, as a real adapter does; null closes the transport. */
  private later(message: DapMessage | null): void {
    setTimeout(() => {
      if (this.closed) return
      if (message === null) this.close()
      else for (const listener of this.messageListeners) listener(message)
    }, 0)
  }
}

// ── The services on a fake RPC server ───────────────────────────────

interface Pushed { channel: string; target: PushTarget; args: unknown[] }
interface Logged { event: string; fields: Record<string, unknown>; level: string }

function setup(options: Partial<RunnerEditorServicesOptions> = {}) {
  const logs: Logged[] = []
  const adapters: ScriptedAdapter[] = []
  const configs: DebugLaunchConfig[] = []
  const clock = { now: 1_700_000_000_000 }
  const createAdapter: AdapterFactory = async (config) => {
    configs.push(config)
    const transport = new ScriptedAdapter()
    adapters.push(transport)
    return { transport, adapterId: 'fake', description: 'a fake adapter', launchArgs: {} }
  }
  const services = createRunnerEditorServices({
    workspaceRoot: ws,
    launcher: () => null,
    env: () => ({ PATH: '/nowhere' }),
    nodeCommand: process.execPath,
    packageRoots: [pkgs],
    isFolderTrusted: () => false,
    now: () => clock.now,
    sweepEveryMs: 0,
    createAdapter,
    lsp: { initializeTimeoutMs: 10_000 },
    log: (event, fields, level = 'info') => { logs.push({ event, fields, level }) },
    ...options,
  })
  live.push(services)
  const handlers = new Map<string, HandlerFn>()
  const pushed: Pushed[] = []
  const server: RpcServer = {
    handle: (channel, handler) => { handlers.set(channel, handler) },
    push: (channel, target, ...args) => { pushed.push({ channel, target, args }) },
    invokeClient: async () => undefined,
    hasClientCapability: () => false,
    findClientsWithCapability: () => [],
  }
  const registered = services.register(server)
  const call = async <T = unknown>(clientId: string, channel: string, ...args: unknown[]): Promise<T> => {
    const handler = handlers.get(channel)
    if (!handler) throw new Error(`no handler for ${channel}`)
    const principal = { sub: `sub-${clientId}`, orgId: 'o1', workspaceId: 'w1', role: 'editor', name: clientId } as Principal
    const ctx: RequestContext = { clientId, workspaceId: 'w1', webContentsId: null, principal }
    return await handler(ctx, ...args) as T
  }
  const outputs = (clientId: string) => pushed
    .filter(p => p.channel === RPC_CHANNELS.debug.OUTPUT && p.target.to === 'client' && p.target.clientId === clientId)
    .map(p => p.args[1] as DebugOutput)
  return { services, logs, adapters, configs, clock, call, pushed, outputs, handlers, registered }
}

const waitFor = async <T>(read: () => T | undefined | null | false, what: string, ms = 10_000): Promise<T> => {
  const until = Date.now() + ms
  for (;;) {
    const value = read()
    if (value !== undefined && value !== null && value !== false) return value as T
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`)
    await Bun.sleep(5)
  }
}

const program = () => join(repo, 'app.js')
const startRequest = (extra: Partial<DebugLaunchConfig> = {}, breakpoints: Record<string, Array<{ line: number }>> = {}) => ({
  config: { name: 'app.js', type: 'node' as const, program: program(), ...extra },
  breakpoints,
})
const document = (path: string, text = 'const a = 1\n', root = repo) => ({ root, path, languageId: 'typescript', version: 1, text })

// ── The path rule ───────────────────────────────────────────────────

describe('isWorkspacePath', () => {
  it('a folder or file below the root, saved or not, and through a link that stays inside', async () => {
    for (const path of [repo, `${repo}/`, join(repo, 'src', 'a.ts'), join(repo, 'new.ts'), join(repo, 'new', 'deeper', 'b.ts'), join(repo, 'link-in', 'a.ts')]) {
      expect([path, await isWorkspacePath(path, ws)]).toEqual([path, true])
    }
  })

  it('never the root itself, a path outside, a link out, a sibling that shares the prefix, or a path not written plainly', async () => {
    for (const path of [
      ws, `${ws}/`, '/', '/data', base, join(outside, 'secret.ts'),
      join(repo, 'link-out'), join(repo, 'link-out', 'secret.ts'), join(repo, 'link-out', 'missing.ts'),
      join(base, 'workspace2', 'a.ts'), `${ws}2/a.ts`,
      `${repo}/../../outside/secret.ts`, `${repo}/./src/a.ts`, `${repo}//src/a.ts`, `${repo}/src/..`,
      'repo/src/a.ts', './a.ts', '', `${repo}/a\0.ts`,
    ]) {
      expect([path, await isWorkspacePath(path, ws)]).toEqual([path, false])
    }
    for (const value of [undefined, null, 42, { path: repo }, [repo]]) expect(await isWorkspacePath(value, ws)).toBe(false)
  })

  it('a root reached through a link is read as its real folder; a root that is gone refuses everything', async () => {
    const link = join(base, 'ws-link')
    symlinkSync(ws, link)
    expect(await isWorkspacePath(join(repo, 'src', 'a.ts'), link)).toBe(true)
    expect(await isWorkspacePath(join(link, 'repo', 'src', 'a.ts'), link)).toBe(true)
    expect(await isWorkspacePath(link, link)).toBe(false)
    expect(await isWorkspacePath(join(repo, 'src', 'a.ts'), join(base, 'gone'))).toBe(false)
  })
})

describe('pathsOfCall', () => {
  it('names each path a channel takes, and null for channels that take none', () => {
    const doc = document(join(repo, 'a.ts'))
    expect(pathsOfCall(RPC_CHANNELS.lsp.DID_OPEN, [doc])).toEqual([repo, join(repo, 'a.ts')])
    expect(pathsOfCall(RPC_CHANNELS.lsp.DID_OPEN, [null])).toEqual([undefined, undefined])
    expect(pathsOfCall(RPC_CHANNELS.lsp.DID_CHANGE, [repo, doc.path, 2, []])).toEqual([repo, doc.path])
    expect(pathsOfCall(RPC_CHANNELS.lsp.DID_CLOSE, [repo, doc.path])).toEqual([repo, doc.path])
    expect(pathsOfCall(RPC_CHANNELS.lsp.GET_STATE, [repo])).toEqual([repo])
    expect(pathsOfCall(RPC_CHANNELS.debug.LAUNCH_CONFIGS, [repo])).toEqual([repo])
    expect(pathsOfCall(RPC_CHANNELS.debug.SET_BREAKPOINTS, ['s1', doc.path, []])).toEqual([doc.path])
    // The program, where it runs (its cwd, else its folder) and every breakpoint file
    expect(pathsOfCall(RPC_CHANNELS.debug.START, ['s1', startRequest({}, { [join(repo, 'b.js')]: [] })])).toEqual([program(), repo, join(repo, 'b.js')])
    expect(pathsOfCall(RPC_CHANNELS.debug.START, ['s1', startRequest({ cwd: join(repo, 'src') })])).toEqual([program(), join(repo, 'src')])
    // No program: nothing to check, the manager answers; a program that is not a string is checked (and fails)
    expect(pathsOfCall(RPC_CHANNELS.debug.START, ['s1', { config: { name: 'x', type: 'node', program: '' } }])).toEqual([])
    expect(pathsOfCall(RPC_CHANNELS.debug.START, ['s1', undefined])).toEqual([])
    expect(pathsOfCall(RPC_CHANNELS.debug.START, ['s1', { config: { name: 'x', type: 'node', program: 7 } }])).toEqual([7])
    for (const channel of [RPC_CHANNELS.debug.STOP, RPC_CHANNELS.debug.RESTART, RPC_CHANNELS.debug.COMMAND, RPC_CHANNELS.debug.GET_STATE, RPC_CHANNELS.debug.SCOPES, RPC_CHANNELS.debug.VARIABLES, RPC_CHANNELS.debug.EVALUATE]) {
      expect([channel, pathsOfCall(channel, ['s1'])]).toEqual([channel, null])
    }
  })
})

describe('the codes in the logs', () => {
  it('a server failure is a code, never its words; the language is one of three; the folder a short hash', () => {
    const status = (error: string): Pick<LspServerStatus, 'state' | 'error'> => ({ state: 'error', error })
    expect(stateReason({ state: 'running' })).toBeNull()
    expect(stateReason(status('TypeScript language server exited (code 134): <--- Last few GCs ---> /data/ws/repo/huge.ts'))).toBe('exited_code_134')
    expect(stateReason(status('TypeScript language server exited (SIGKILL)'))).toBe('exited_sigkill')
    expect(stateReason(status('pyright-langserver was not found'))).toBe('not_found')
    expect(stateReason(status('No Python language server was found on PATH. Install Pyright …'))).toBe('unavailable')
    expect(stateReason(status('typescript-language-server is missing from this installation'))).toBe('unavailable')
    expect(stateReason(status('Node.js was not found'))).toBe('unavailable')
    expect(stateReason(status('The language server did not answer "initialize" in time'))).toBe('timeout')
    expect(stateReason(status('EACCES: permission denied, open /data/ws/repo/secret'))).toBe('error')
    expect(stateReason({ state: 'error' })).toBe('error')
    expect([languageOf('typescript'), languageOf('python'), languageOf('my-custom')]).toEqual(['typescript', 'python', 'other'])
    expect(rootHash(repo)).toMatch(/^[0-9a-f]{12}$/)
    expect(rootHash(repo)).toBe(rootHash(repo))
    expect(rootHash(repo)).not.toBe(rootHash(ws))
  })
})

describe('the channels refuse a path outside the workspace before anything starts', () => {
  it('lsp: a document outside, the root itself, a link out; getState of / or /data; didChange and didClose too', async () => {
    const t = setup()
    const refused = async (channel: string, ...args: unknown[]) => {
      await expect(t.call('c1', channel, ...args)).rejects.toThrow(PATH_OUTSIDE_WORKSPACE)
    }
    await refused(RPC_CHANNELS.lsp.DID_OPEN, document(join(outside, 'secret.ts'), 'x', outside))
    await refused(RPC_CHANNELS.lsp.DID_OPEN, document(join(outside, 'secret.ts')))
    await refused(RPC_CHANNELS.lsp.DID_OPEN, document(join(ws, 'a.ts'), 'x', ws))
    await refused(RPC_CHANNELS.lsp.DID_OPEN, document(join(repo, 'link-out', 'secret.ts')))
    await refused(RPC_CHANNELS.lsp.DID_OPEN, document(`${repo}/../outside/secret.ts`))
    await refused(RPC_CHANNELS.lsp.DID_OPEN, { root: '/', path: '/etc/passwd', languageId: 'plaintext', version: 1, text: '' })
    await refused(RPC_CHANNELS.lsp.GET_STATE, '/')
    await refused(RPC_CHANNELS.lsp.GET_STATE, '/data')
    await refused(RPC_CHANNELS.lsp.DID_CHANGE, outside, join(outside, 'secret.ts'), 2, [{ text: 'y' }])
    await refused(RPC_CHANNELS.lsp.DID_CLOSE, outside, join(outside, 'secret.ts'))
    await refused(RPC_CHANNELS.lsp.ASK, { root: repo, path: join(outside, 'secret.ts'), feature: 'definition', line: 1, column: 1 })
    await refused(RPC_CHANNELS.lsp.DID_SAVE, repo, [join(repo, 'a.ts'), join(outside, 'secret.ts')])
    await refused(RPC_CHANNELS.lsp.DID_SAVE, repo, undefined)
    // Nothing started, nothing pushed
    expect(t.services.languageServers()).toEqual({ typescript: 0, python: 0, other: 0 })
    expect(t.pushed).toEqual([])
    expect(t.logs.filter(l => l.event === 'rpc.path_refused')).toHaveLength(13)
    expect(t.logs[0]).toEqual({ event: 'rpc.path_refused', fields: { channel: RPC_CHANNELS.lsp.DID_OPEN, sub: 'sub-c1' }, level: 'warn' })
    // Inside, the same channels answer
    expect(await t.call<unknown>('c1', RPC_CHANNELS.lsp.GET_STATE, repo)).toEqual({ servers: [], diagnostics: [] })
  })

  it('debug: the program, its folder, a breakpoint file, launch.json\'s folder and setBreakpoints\' file', async () => {
    const t = setup()
    const refused = async (channel: string, ...args: unknown[]) => {
      await expect(t.call('c1', channel, ...args)).rejects.toThrow(PATH_OUTSIDE_WORKSPACE)
    }
    await refused(RPC_CHANNELS.debug.START, 's1', startRequest({ program: join(outside, 'secret.ts') }))
    await refused(RPC_CHANNELS.debug.START, 's1', startRequest({ program: join(repo, 'link-out', 'secret.ts') }))
    await refused(RPC_CHANNELS.debug.START, 's1', startRequest({ cwd: outside }))
    await refused(RPC_CHANNELS.debug.START, 's1', startRequest({ cwd: ws }))
    // A program at the root runs in the root: refused, so nothing runs in the whole volume's folder
    await refused(RPC_CHANNELS.debug.START, 's1', startRequest({ program: join(ws, 'app.js') }))
    await refused(RPC_CHANNELS.debug.START, 's1', startRequest({}, { [join(outside, 'secret.ts')]: [{ line: 1 }] }))
    await refused(RPC_CHANNELS.debug.START, 's1', startRequest({ program: 'app.js' }))
    await refused(RPC_CHANNELS.debug.LAUNCH_CONFIGS, outside)
    await refused(RPC_CHANNELS.debug.SET_BREAKPOINTS, 's1', join(outside, 'secret.ts'), [{ line: 1 }])
    expect(t.configs).toEqual([])
    expect(t.logs.filter(l => l.event === 'debug.session')).toEqual([])
    // No program at all: the manager's own answer, not a path refusal
    await expect(t.call('c1', RPC_CHANNELS.debug.START, 's1', { config: { name: 'x', type: 'node', program: '' } })).rejects.toThrow('Nothing to debug')
    await expect(t.call('c1', RPC_CHANNELS.debug.START, 's1', undefined)).rejects.toThrow('Nothing to debug')
    expect(t.configs).toEqual([])
  })
})

// ── Debug sessions ──────────────────────────────────────────────────

describe('debug sessions', () => {
  it('start and end are logged with the type and seconds, never a path; the gauge and RUN-08 count live sessions', async () => {
    const t = setup()
    const state = await t.call<DebugSessionState>('c1', RPC_CHANNELS.debug.START, 's1', startRequest({ type: 'python', program: join(repo, 'main.py') }))
    expect(state.status).toBe('running')
    expect(t.services.liveDebugSessions()).toBe(1)
    const registry = new MetricsRegistry()
    exportEditorMetrics(registry, t.services)
    registry.collect()
    expect(registry.value('runner_debug_sessions')).toBe(1)
    t.clock.now += 5_400
    t.adapters[0]!.exit()
    await waitFor(() => t.services.liveDebugSessions() === 0, 'the session to end')
    registry.collect()
    expect(registry.value('runner_debug_sessions')).toBe(0)
    expect(t.logs.filter(l => l.event === 'debug.session').map(l => l.fields)).toEqual([
      { type: 'python', result: 'started' },
      { type: 'python', result: 'ended', seconds: 5 },
    ])
    expect(JSON.stringify(t.logs)).not.toContain(repo)
  })

  it('a third session is refused while two run; a restart or a new start of the same key is not counted twice', async () => {
    const t = setup()
    await t.call('c1', RPC_CHANNELS.debug.START, 's1', startRequest())
    await t.call('c2', RPC_CHANNELS.debug.START, 's2', startRequest())
    await expect(t.call('c3', RPC_CHANNELS.debug.START, 's3', startRequest())).rejects.toThrow(TOO_MANY_DEBUG_SESSIONS)
    expect(t.adapters).toHaveLength(2)
    expect(t.logs.filter(l => l.event === 'debug.session').at(-1)).toEqual({ event: 'debug.session', fields: { type: 'node', result: 'refused', reason: 'limit' }, level: 'warn' })
    // s1 again (its old session ends first), and a restart of s2: both allowed
    const again = await t.call<DebugSessionState>('c1', RPC_CHANNELS.debug.START, 's1', startRequest())
    expect(again.status).toBe('running')
    const restarted = await t.call<DebugSessionState>('c2', RPC_CHANNELS.debug.RESTART, 's2')
    expect(restarted.status).toBe('running')
    expect(t.adapters).toHaveLength(4)
    expect(t.services.liveDebugSessions()).toBe(2)
    // A restart of a key that has no session answers null and counts nothing
    expect(await t.call('c3', RPC_CHANNELS.debug.RESTART, 'nope')).toBeNull()
    // Once one ends, the third starts
    await t.call('c1', RPC_CHANNELS.debug.STOP, 's1')
    await waitFor(() => t.services.liveDebugSessions() === 1, 's1 to end')
    expect((await t.call<DebugSessionState>('c3', RPC_CHANNELS.debug.START, 's3', startRequest())).status).toBe('running')
    const results = t.logs.filter(l => l.event === 'debug.session').map(l => l.fields.result)
    expect(results).toEqual(['started', 'started', 'refused', 'ended', 'started', 'ended', 'started', 'ended', 'started'])
  })

  it('two starts at the same moment with one place left: one starts, the other is refused', async () => {
    const t = setup()
    await t.call('c1', RPC_CHANNELS.debug.START, 's1', startRequest())
    const outcomes = await Promise.allSettled([
      t.call('c2', RPC_CHANNELS.debug.START, 's2', startRequest()),
      t.call('c3', RPC_CHANNELS.debug.START, 's3', startRequest()),
    ])
    expect(outcomes.map(o => o.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect((outcomes.find(o => o.status === 'rejected') as PromiseRejectedResult).reason.message).toBe(TOO_MANY_DEBUG_SESSIONS)
    expect(t.services.liveDebugSessions()).toBe(2)
    expect(t.adapters).toHaveLength(2)
  })

  it('a start that fails holds no place and is logged failed', async () => {
    const t = setup({
      createAdapter: async () => { throw new Error('Python debugging needs debugpy, which is not installed for /usr/bin/python3.') },
    })
    for (const key of ['s1', 's2', 's3']) {
      const state = await t.call<DebugSessionState>('c1', RPC_CHANNELS.debug.START, key, startRequest({ type: 'python', program: join(repo, 'main.py') }))
      expect(state).toMatchObject({ status: 'terminated', error: 'Python debugging needs debugpy, which is not installed for /usr/bin/python3.' })
    }
    expect(t.services.liveDebugSessions()).toBe(0)
    expect(t.logs.filter(l => l.event === 'debug.session').map(l => [l.fields.result, l.level])).toEqual([['failed', 'warn'], ['failed', 'warn'], ['failed', 'warn']])
  })

  it('a launch the adapter refuses is a failed start, and two more can start after it', async () => {
    const t = setup()
    const failing: AdapterFactory = async () => {
      const transport = new ScriptedAdapter()
      transport.failLaunch = 'Cannot find module /data/ws/repo/app.js'
      return { transport, adapterId: 'fake', description: 'fake', launchArgs: {} }
    }
    const f = setup({ createAdapter: failing })
    expect((await f.call<DebugSessionState>('c1', RPC_CHANNELS.debug.START, 's1', startRequest())).status).toBe('terminated')
    expect(f.logs.filter(l => l.event === 'debug.session').map(l => l.fields.result)).toEqual(['failed'])
    await t.call('c1', RPC_CHANNELS.debug.START, 's1', startRequest())
    await t.call('c1', RPC_CHANNELS.debug.START, 's2', startRequest())
    expect(t.services.liveDebugSessions()).toBe(2)
  })

  it('only the client that started a session gets its output; a disconnect detaches it and the session runs on', async () => {
    const t = setup()
    await t.call('c1', RPC_CHANNELS.debug.START, 's1', startRequest())
    t.adapters[0]!.print('stdout', 'hello\n')
    await waitFor(() => t.outputs('c1').some(o => o.text === 'hello\n'), 'the output')
    expect(t.outputs('c2')).toEqual([])
    detachDebugClient('c1')
    t.adapters[0]!.print('stdout', 'later\n')
    await Bun.sleep(20)
    expect(t.outputs('c1').some(o => o.text === 'later\n')).toBe(false)
    expect(t.services.liveDebugSessions()).toBe(1)
  })
})

describe('a program\'s output limit', () => {
  it('stdout and stderr up to the limit a second; then one truncation line; the debugger\'s own lines always pass', async () => {
    const t = setup({ limits: { debugOutputBytesPerSecond: 100 } })
    await t.call('c1', RPC_CHANNELS.debug.START, 's1', startRequest())
    const adapter = t.adapters[0]!
    const texts = () => t.outputs('c1').map(o => `${o.category}:${o.text}`)
    adapter.print('stdout', 'a'.repeat(60))
    adapter.print('stderr', 'é'.repeat(20)) // 40 bytes of UTF-8: exactly the limit
    adapter.print('stdout', 'b') // over: becomes the one line
    adapter.print('stderr', 'c'.repeat(10)) // dropped
    adapter.print('console', 'Debugger attached\n')
    adapter.print('important', 'Breakpoint ignored\n')
    await waitFor(() => texts().includes('important:Breakpoint ignored\n'), 'the outputs')
    const program = texts().filter(text => !text.startsWith('console:Debugging '))
    expect(program).toEqual([`stdout:${'a'.repeat(60)}`, `stderr:${'é'.repeat(20)}`, `console:${OUTPUT_TRUNCATED}`, 'console:Debugger attached\n', 'important:Breakpoint ignored\n'])
    // The next second takes output again
    t.clock.now += 1_000
    adapter.print('stdout', 'next second\n')
    await waitFor(() => texts().includes('stdout:next second\n'), 'the next second\'s output')
    expect(texts().filter(text => text === `console:${OUTPUT_TRUNCATED}`)).toHaveLength(1)
  })

  it('the default limit is 1 MiB a second: 1 MiB passes whole, the next byte does not', async () => {
    expect(EDITOR_LIMITS.debugOutputBytesPerSecond).toBe(1024 * 1024)
    const t = setup()
    await t.call('c1', RPC_CHANNELS.debug.START, 's1', startRequest())
    const chunk = 'x'.repeat(64 * 1024)
    for (let i = 0; i < 16; i++) t.adapters[0]!.print('stdout', chunk)
    t.adapters[0]!.print('stdout', 'y')
    t.adapters[0]!.print('stdout', 'z'.repeat(5 * 1024 * 1024))
    await waitFor(() => t.outputs('c1').some(o => o.text === OUTPUT_TRUNCATED), 'the truncation line')
    await Bun.sleep(20)
    const program = t.outputs('c1').filter(o => o.category === 'stdout')
    expect(program.reduce((sum, o) => sum + o.text.length, 0)).toBe(1024 * 1024)
    expect(t.outputs('c1').filter(o => o.text === OUTPUT_TRUNCATED)).toHaveLength(1)
  })
})

describe('a session paused with no client attached', () => {
  const pausedSession = async (t: ReturnType<typeof setup>, clientId = 'c1') => {
    await t.call(clientId, RPC_CHANNELS.debug.START, 's1', startRequest())
    t.adapters[0]!.pauseAtBreakpoint()
    await waitFor(() => t.services.debug.getState('s1')?.status === 'stopped', 'the pause')
  }

  it('is stopped once paused 30 minutes with no client, and logged stopped_unattended', async () => {
    const t = setup()
    await pausedSession(t)
    detachDebugClient('c1')
    t.clock.now += 29 * 60_000
    expect(await t.services.sweep()).toBe(0)
    t.clock.now += 60_000
    expect(await t.services.sweep()).toBe(1)
    await waitFor(() => t.services.liveDebugSessions() === 0, 'the stop')
    expect(t.adapters[0]!.sent.map(r => r.command)).toContain('disconnect')
    expect(t.logs.filter(l => l.event === 'debug.session').map(l => l.fields)).toEqual([
      { type: 'node', result: 'started' },
      { type: 'node', result: 'stopped_unattended', seconds: 1800 },
    ])
    expect(await t.services.sweep()).toBe(0)
  })

  it('is kept while a client is attached, and a client that asks for its state attaches', async () => {
    const t = setup()
    await pausedSession(t)
    t.clock.now += 31 * 60_000
    expect(await t.services.sweep()).toBe(0)
    detachDebugClient('c1')
    await t.call('c2', RPC_CHANNELS.debug.GET_STATE, 's1')
    expect(await t.services.sweep()).toBe(0)
    detachDebugClient('c2')
    expect(await t.services.sweep()).toBe(1)
  })

  it('counts from the latest pause: running again resets it', async () => {
    const t = setup()
    await pausedSession(t)
    detachDebugClient('c1')
    t.clock.now += 20 * 60_000
    await t.call('c2', RPC_CHANNELS.debug.COMMAND, 's1', 'continue')
    await waitFor(() => t.services.debug.getState('s1')?.status === 'running', 'running again')
    detachDebugClient('c2')
    t.adapters[0]!.pauseAtBreakpoint()
    await waitFor(() => t.services.debug.getState('s1')?.status === 'stopped', 'the second pause')
    t.clock.now += 20 * 60_000
    expect(await t.services.sweep()).toBe(0)
    t.clock.now += 10 * 60_000
    expect(await t.services.sweep()).toBe(1)
  })

  it('a running session is never stopped by the sweep, however long', async () => {
    const t = setup()
    await t.call('c1', RPC_CHANNELS.debug.START, 's1', startRequest())
    detachDebugClient('c1')
    t.clock.now += 24 * 60 * 60_000
    expect(await t.services.sweep()).toBe(0)
    expect(t.services.liveDebugSessions()).toBe(1)
  })

  it('the sweeper runs by itself every sweepEveryMs', async () => {
    const t = setup({ sweepEveryMs: 20 })
    await pausedSession(t)
    detachDebugClient('c1')
    t.clock.now += 30 * 60_000
    await waitFor(() => t.services.liveDebugSessions() === 0, 'the sweeper', 3_000)
  })
})

describe('launch.json', () => {
  it('${env:NAME} never gives the runner\'s variables, tokens or AI keys', async () => {
    const before = getCommandEnvRule()
    setCommandEnvRule(name => name.startsWith('NEXGILE_RUNNER_') || name === 'GH_TOKEN' || name === 'ANTHROPIC_API_KEY')
    try {
      mkdirSync(join(repo, '.vscode'), { recursive: true })
      writeFileSync(join(repo, '.vscode', 'launch.json'), JSON.stringify({
        configurations: [{ name: 'Run', type: 'node', request: 'launch', program: '${workspaceFolder}/app.js', env: { A: '${env:NEXGILE_RUNNER_CREDENTIAL_FILE}', B: '${env:GH_TOKEN}', C: '${env:ANTHROPIC_API_KEY}', D: '${env:LANG}' } }],
      }))
      const t = setup({ env: () => ({ NEXGILE_RUNNER_CREDENTIAL_FILE: '/run/secrets/runner', GH_TOKEN: 'ghs_example', ANTHROPIC_API_KEY: 'k-example', LANG: 'C.UTF-8', PATH: '/usr/bin' }) })
      const result = await t.call<{ configs: DebugLaunchConfig[] }>('c1', RPC_CHANNELS.debug.LAUNCH_CONFIGS, repo)
      // ${workspaceFolder} is replaced as it is; the rest of the path stays as launch.json writes it
      expect(result.configs[0]).toMatchObject({ program: `${repo}/app.js`, env: { A: '', B: '', C: '', D: 'C.UTF-8' } })
    } finally {
      setCommandEnvRule(before)
    }
  })
})

// ── A chat above the repositories ───────────────────────────────────

describe('a chat in the workspace\'s own folder', () => {
  const repositories = () => ['acme/web', 'acme/api'].map((name) => {
    const folder = join(ws, name)
    mkdirSync(join(folder, '.git'), { recursive: true })
    mkdirSync(join(folder, 'src'), { recursive: true })
    return folder
  }) as [string, string]

  it('each file is opened in the servers of its repository, which the answer names; edits, close and pushes follow', async () => {
    const t = setup()
    const [web, api] = repositories()
    const open = (path: string, text?: string) => t.call<LspOpenResult>('c1', RPC_CHANNELS.lsp.DID_OPEN, document(path, text, ws))
    expect(await open(join(web, 'src', 'a.ts'))).toEqual({ serverIds: ['typescript'], root: web })
    expect(await open(join(api, 'src', 'b.ts'))).toEqual({ serverIds: ['typescript'], root: api })
    expect(t.services.languageServers().typescript).toBe(2)
    const reported = (folder: string) => t.pushed
      .filter(p => p.channel === RPC_CHANNELS.lsp.DIAGNOSTICS)
      .map(p => p.args[0] as LspFileDiagnostics)
      .find(report => report.root === folder)
    await waitFor(() => reported(web) && reported(api), 'both repositories to report')
    // Nothing ran in, or reported for, the folder above them
    expect(t.pushed.filter(p => p.channel === RPC_CHANNELS.lsp.STATUS).map(p => (p.args[0] as LspServerStatus).root).filter(root => root !== web && root !== api)).toEqual([])
    expect(await t.call<unknown>('c1', RPC_CHANNELS.lsp.GET_STATE, ws)).toEqual({ servers: [], diagnostics: [] })
    // The editor may still name the folder it asked for
    const before = t.pushed.length
    await t.call('c1', RPC_CHANNELS.lsp.DID_CHANGE, ws, join(web, 'src', 'a.ts'), 2, [{ text: 'const a = 2\n' }])
    await waitFor(() => t.pushed.slice(before).some(p => p.channel === RPC_CHANNELS.lsp.DIAGNOSTICS), 'the edit to be checked')
    await t.call('c1', RPC_CHANNELS.lsp.DID_CLOSE, ws, join(web, 'src', 'a.ts'))
    expect(t.registered.lsp.attachedClients(web)).toEqual([])
    expect(t.registered.lsp.attachedClients(api)).toEqual(['c1'])
    expect(t.logs.filter(l => l.event === 'rpc.path_refused')).toEqual([])
  })

  it('what the editor asks is answered by the servers of the file\'s repository, without the places nobody can open', async () => {
    const t = setup()
    const [web] = repositories()
    const file = join(web, 'src', 'a.ts')
    await t.call('c1', RPC_CHANNELS.lsp.DID_OPEN, document(file, undefined, ws))
    const ask = (root: string, feature: 'definition' | 'rename', newName?: string) =>
      t.call<LspAnswer>('c1', RPC_CHANNELS.lsp.ASK, { root, path: file, feature, line: 1, column: 7, ...(newName ? { newName } : {}) })
    const range = { line: 1, column: 7, endLine: 1, endColumn: 8 }
    for (const root of [ws, web]) expect([root, await ask(root, 'definition')]).toEqual([root, { places: [{ path: file, ...range }] }])
    expect(await ask(ws, 'rename', 'price')).toEqual({ files: [{ path: file, edits: [{ ...range, text: 'price' }] }] })
    // The image's libraries are nobody's to change, and a library of Windows neither
    expect(await ask(ws, 'rename', 'everywhere')).toEqual({ error: PATH_OUTSIDE_WORKSPACE })
    await t.call('c1', RPC_CHANNELS.lsp.DID_SAVE, ws, [file])
    expect(t.logs.filter(l => l.event === 'rpc.path_refused')).toEqual([])
  })

  it('switching the chat from the repository to the folder above keeps the file open: close and open go to one server', async () => {
    const t = setup()
    const [web] = repositories()
    const file = join(web, 'src', 'a.ts')
    await t.call('c1', RPC_CHANNELS.lsp.DID_OPEN, document(file, undefined, web))
    for (const [from, to] of [[web, ws], [ws, web], [web, ws]] as const) {
      // As the editor sends them: the close of the old folder, and at once the open of the new one
      const closed = t.call('c1', RPC_CHANNELS.lsp.DID_CLOSE, from, file)
      await Promise.all([closed, t.call('c1', RPC_CHANNELS.lsp.DID_OPEN, document(file, undefined, to))])
      expect([from, to, t.registered.lsp.attachedClients(web)]).toEqual([from, to, ['c1']])
    }
    const before = t.pushed.length
    await t.call('c1', RPC_CHANNELS.lsp.DID_CHANGE, ws, file, 2, [{ text: 'const a = 3\n' }])
    await waitFor(() => t.pushed.slice(before).some(p => p.channel === RPC_CHANNELS.lsp.DIAGNOSTICS), 'the edit to be checked')
  })

  it('a file in no repository, or a link out of one, is refused as before, and nothing starts', async () => {
    const t = setup()
    const [web] = repositories()
    symlinkSync(outside, join(web, 'link-out'))
    for (const path of [join(ws, 'a.ts'), join(repo, 'src', 'a.ts'), join(web, 'link-out', 'secret.ts'), join(outside, 'secret.ts')]) {
      await expect(t.call('c1', RPC_CHANNELS.lsp.DID_OPEN, document(path, 'x', ws))).rejects.toThrow(PATH_OUTSIDE_WORKSPACE)
    }
    expect(t.services.languageServers()).toEqual({ typescript: 0, python: 0, other: 0 })
  })

  it('launch.json is read from every repository, and names say which when several have one', async () => {
    const t = setup()
    const [web, api] = repositories()
    const read = () => t.call<DebugLaunchConfigsResult>('c1', RPC_CHANNELS.debug.LAUNCH_CONFIGS, ws)
    const write = (folder: string, text: string) => {
      mkdirSync(join(folder, '.vscode'), { recursive: true })
      writeFileSync(join(folder, '.vscode', 'launch.json'), text)
    }
    const run = JSON.stringify({ configurations: [{ name: 'Run', type: 'node', request: 'launch', program: '${workspaceFolder}/app.js' }] })
    expect(await read()).toEqual({ configs: [] })
    write(web, run)
    expect((await read()).configs.map(config => [config.name, config.program])).toEqual([['Run', `${web}/app.js`]])
    write(api, run)
    expect((await read()).configs.map(config => [config.name, config.program])).toEqual([['Run (acme/api)', `${api}/app.js`], ['Run (acme/web)', `${web}/app.js`]])
    write(api, '{ broken')
    const broken = await read()
    expect(broken.configs.map(config => config.name)).toEqual(['Run'])
    expect(broken.error).toStartWith('acme/api: .vscode/launch.json could not be read')
  })
})

// ── Language servers ────────────────────────────────────────────────

describe('language servers', () => {
  it('a TypeScript file starts the image\'s server; its states are logged with a hash of the folder, and counted', async () => {
    const t = setup()
    await t.call('c1', RPC_CHANNELS.lsp.DID_OPEN, document(join(repo, 'src', 'a.ts')))
    await waitFor(() => t.pushed.find(p => p.channel === RPC_CHANNELS.lsp.DIAGNOSTICS), 'diagnostics')
    expect(t.services.languageServers()).toEqual({ typescript: 1, python: 0, other: 0 })
    const registry = new MetricsRegistry()
    exportEditorMetrics(registry, t.services)
    registry.collect()
    expect(registry.value('runner_language_servers', { language: 'typescript' })).toBe(1)
    expect(registry.value('runner_language_servers', { language: 'python' })).toBe(0)
    expect(t.logs.filter(l => l.event === 'lsp.server_state').map(l => l.fields)).toEqual([
      { language: 'typescript', state: 'starting', rootHash: rootHash(repo) },
      { language: 'typescript', state: 'running', rootHash: rootHash(repo) },
    ])
    // Pushes go to the client with a file of the folder open only
    expect(t.pushed.every(p => p.target.to === 'client' && p.target.clientId === 'c1')).toBe(true)
    expect(JSON.stringify(t.logs)).not.toContain(repo)
  })

  it('a server that crashes is logged with an exit code, and its next start is a restart', async () => {
    const t = setup()
    await t.call('c1', RPC_CHANNELS.lsp.DID_OPEN, document(join(repo, 'src', 'a.ts')))
    await waitFor(() => t.services.languageServers().typescript === 1 && t.logs.some(l => l.fields.state === 'running'), 'running')
    await t.call('c1', RPC_CHANNELS.lsp.DID_CHANGE, repo, join(repo, 'src', 'a.ts'), 2, [{ text: 'CRASH' }])
    await waitFor(() => t.logs.find(l => l.event === 'lsp.server_state' && l.fields.state === 'error'), 'the crash')
    expect(t.services.languageServers().typescript).toBe(0)
    await t.call('c1', RPC_CHANNELS.lsp.DID_OPEN, document(join(repo, 'src', 'b.ts')))
    await waitFor(() => t.logs.filter(l => l.fields.state === 'running').length === 2, 'running again')
    expect(t.logs.filter(l => l.event === 'lsp.server_state').map(l => [l.fields.state, l.fields.reason, l.fields.restart, l.level])).toEqual([
      ['starting', undefined, undefined, 'info'],
      ['running', undefined, undefined, 'info'],
      ['error', 'exited_code_3', undefined, 'warn'],
      ['starting', undefined, true, 'info'],
      ['running', undefined, undefined, 'info'],
    ])
  })

  it('without a Python server on the runner\'s PATH, Python is unavailable with the desktop\'s reason, and nothing runs', async () => {
    const t = setup({ env: () => ({ PATH: join(repo, '.venv', 'bin') }) })
    // A repository's own server is not on the runner's PATH: it is never found or run
    mkdirSync(join(repo, '.venv', 'bin'), { recursive: true })
    await t.call('c1', RPC_CHANNELS.lsp.DID_OPEN, { ...document(join(repo, 'main.py'), 'x: int = "a"\n'), languageId: 'python' })
    const state = await waitFor(() => t.logs.find(l => l.event === 'lsp.server_state' && l.fields.state === 'error'), 'the error')
    expect(state.fields).toEqual({ language: 'python', state: 'error', reason: 'unavailable', rootHash: rootHash(repo) })
    const root = await t.call<{ servers: LspServerStatus[] }>('c1', RPC_CHANNELS.lsp.GET_STATE, repo)
    expect(root.servers[0]).toMatchObject({ serverId: 'python', state: 'error', error: expect.stringContaining('No Python language server was found on PATH') })
  })

  it('a document larger than the limit is refused, whether opened or grown by a change, and changes nothing', async () => {
    expect(EDITOR_LIMITS.maxDocumentBytes).toBe(5 * 1024 * 1024)
    const t = setup()
    const path = join(repo, 'notes.md')
    const md = (text: string) => ({ ...document(path, text), languageId: 'markdown' })
    await expect(t.call('c1', RPC_CHANNELS.lsp.DID_OPEN, md('a'.repeat(5 * 1024 * 1024 + 1)))).rejects.toThrow(DOCUMENT_TOO_LARGE)
    await expect(t.call('c1', RPC_CHANNELS.lsp.DID_OPEN, md('é'.repeat(2.5 * 1024 * 1024 + 1)))).rejects.toThrow(DOCUMENT_TOO_LARGE)
    await t.call('c1', RPC_CHANNELS.lsp.DID_OPEN, md('a'.repeat(5 * 1024 * 1024)))
    await expect(t.call('c1', RPC_CHANNELS.lsp.DID_CHANGE, repo, path, 2, [{ range: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 1 }, text: 'b' }])).rejects.toThrow(DOCUMENT_TOO_LARGE)
    // The same document still takes a change that keeps it within the limit
    await t.call('c1', RPC_CHANNELS.lsp.DID_CHANGE, repo, path, 3, [{ text: 'short' }])
  })

  it('opening a document attaches the client, closing its last one detaches it; the server stops after the idle time', async () => {
    const t = setup({ limits: { lspIdleStopMs: 50 } })
    const path = join(repo, 'src', 'a.ts')
    await t.call('c1', RPC_CHANNELS.lsp.DID_OPEN, document(path))
    await waitFor(() => t.services.languageServers().typescript === 1 && t.logs.some(l => l.fields.state === 'running'), 'running')
    expect(t.registered.lsp.attachedClients(repo)).toEqual(['c1'])
    await t.call('c1', RPC_CHANNELS.lsp.DID_CLOSE, repo, path)
    expect(t.registered.lsp.attachedClients(repo)).toEqual([])
    await waitFor(() => t.services.languageServers().typescript === 0, 'the idle stop', 5_000)
    expect(t.logs.filter(l => l.event === 'lsp.server_state').map(l => l.fields.state)).toEqual(['starting', 'running', 'stopped'])
  })
})

describe('the runner\'s stop', () => {
  it('ends every server and session, and refuses new ones', async () => {
    const t = setup()
    await t.call('c1', RPC_CHANNELS.lsp.DID_OPEN, document(join(repo, 'src', 'a.ts')))
    await t.call('c1', RPC_CHANNELS.debug.START, 's1', startRequest())
    await waitFor(() => t.logs.some(l => l.fields.state === 'running'), 'the server')
    await t.services.shutdown()
    expect(t.services.liveDebugSessions()).toBe(0)
    expect(t.services.languageServers()).toEqual({ typescript: 0, python: 0, other: 0 })
    await expect(t.call('c1', RPC_CHANNELS.lsp.DID_OPEN, document(join(repo, 'src', 'b.ts')))).rejects.toThrow('The runner is stopping.')
    await expect(t.call('c1', RPC_CHANNELS.debug.START, 's2', startRequest())).rejects.toThrow('The runner is stopping.')
    // A second stop does nothing
    await t.services.shutdown()
  })
})

describe('a runner without these services', () => {
  it('answers each lsp and debug channel CAPABILITY_UNAVAILABLE', async () => {
    const handlers = new Map<string, HandlerFn>()
    registerUnavailableEditorHandlers({ handle: (channel: string, handler: HandlerFn) => { handlers.set(channel, handler) } } as unknown as RpcServer)
    expect([...handlers.keys()].sort()).toEqual([...Object.values(RPC_CHANNELS.lsp), ...Object.values(RPC_CHANNELS.debug)]
      .filter(channel => !['lsp:diagnostics', 'lsp:status', 'debug:state', 'debug:output', 'debug:log'].includes(channel)).sort())
    for (const handler of handlers.values()) {
      let error: unknown
      try {
        await handler({ clientId: 'c1', workspaceId: 'w1', webContentsId: null })
      } catch (e) {
        error = e
      }
      expect(error).toBeInstanceOf(CodedError)
      expect((error as CodedError).code).toBe('CAPABILITY_UNAVAILABLE')
      expect((error as Error).message).toBe(EDITOR_SERVICES_NOT_SET_UP)
    }
  })
})

// ── A Node program through the launcher ─────────────────────────────

const node = spawnSync('node', ['--version'], { encoding: 'utf8' })
const nodeVersion = node.status === 0 ? node.stdout.trim() : null
if (!nodeVersion) console.log('[editor-services.test] skipping the Node program start: no Node.js on PATH')

describe.skipIf(!nodeVersion)('a Node program through the launcher', () => {
  it('starts with purpose other and an inbound socket of its own; the inspector is reached through that socket only', async () => {
    writeFileSync(program(), 'const answer = 41 + 1\nconsole.log("answer", answer)\n')
    const requests: LaunchRequest[] = []
    const through: Array<{ socket: string; port: number }> = []
    const launcher: CommandLauncher = async (req) => {
      requests.push(req)
      // No sandbox here: the plan runs the command as it is and names a socket the runner must use
      return { file: req.command, args: req.args ?? [], env: req.env, ...(req.inbound ? { inboundSocket: join(base, 'inbound', req.inbound.id, 'in.sock') } : {}) }
    }
    const sockets: Socket[] = []
    const connectInbound = async (socket: string, port: number): Promise<Duplex> => {
      through.push({ socket, port })
      // Stands in for the bridge: the sandbox's own port
      return await new Promise<Duplex>((resolve, reject) => {
        const s = connect(port, '127.0.0.1', () => resolve(s))
        sockets.push(s)
        s.once('error', reject)
      })
    }
    const t = setup({ launcher: () => launcher, connectInbound, createAdapter: undefined, env: () => process.env })
    try {
      const state = await t.call<DebugSessionState>('c1', RPC_CHANNELS.debug.START, 's1', startRequest({ runtimeExecutable: 'node', stopOnEntry: true }))
      expect(state.error).toBeUndefined()
      const paused = await waitFor(() => (t.services.debug.getState('s1')?.status === 'stopped' ? t.services.debug.getState('s1') : undefined), 'the stop on entry')
      expect(paused!.frames[0]!.path).toBe(program())
      // The version probe, then the program with an inbound socket of its own
      expect(requests.map(r => ({ purpose: r.purpose, inbound: r.inbound, cwd: r.cwd }))).toEqual([
        { purpose: 'other', inbound: undefined, cwd: repo },
        { purpose: 'other', inbound: { id: 'debug-1' }, cwd: repo },
      ])
      expect(requests[1]!.args).toContain(program())
      expect(requests[1]!.args!.some(arg => arg.startsWith('--inspect-brk='))).toBe(true)
      expect(through).toHaveLength(1)
      expect(through[0]!.socket).toBe(join(base, 'inbound', 'debug-1', 'in.sock'))
      expect(through[0]!.port).toBeGreaterThan(0)
      const evaluated = await t.call<{ result: string }>('c1', RPC_CHANNELS.debug.EVALUATE, 's1', '6 * 7', paused!.frames[0]!.id)
      expect(evaluated.result).toBe('42')
      await t.call('c1', RPC_CHANNELS.debug.COMMAND, 's1', 'continue')
      await waitFor(() => t.services.debug.getState('s1')?.status === 'terminated', 'the end')
      await waitFor(() => t.outputs('c1').some(o => o.category === 'stdout' && o.text.includes('answer 42')), 'the program\'s output')
    } finally {
      for (const s of sockets) s.destroy()
    }
  }, 30_000)

  it('a plan without an inbound socket fails the start in words, and nothing is left running', async () => {
    writeFileSync(program(), 'setInterval(() => {}, 1000)\n')
    const launcher: CommandLauncher = async req => ({ file: req.command, args: req.args ?? [], env: req.env })
    const t = setup({ launcher: () => launcher, createAdapter: undefined, env: () => process.env })
    const state = await t.call<DebugSessionState>('c1', RPC_CHANNELS.debug.START, 's1', startRequest({ runtimeExecutable: 'node' }))
    expect(state).toMatchObject({ status: 'terminated', error: 'The debugger cannot reach the program: its sandbox has no inbound socket.' })
    expect(t.services.liveDebugSessions()).toBe(0)
  }, 30_000)
})
