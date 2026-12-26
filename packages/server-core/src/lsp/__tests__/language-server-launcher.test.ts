/**
 * A language server through RUN-16's command launcher (RUN-13 step 2): the server's command goes to the launcher
 * with `purpose: 'lsp'` and the folder as its working directory, and what the launcher returns is what runs. A
 * launcher that refuses leaves the server in its error state with the launcher's reason; `launcher: null` never asks
 * one; with no option the host's launcher (`setCommandLauncher`) is used. The server here is a small script that
 * speaks enough LSP to start and reports, as a diagnostic, the arguments, environment and folder it was given.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { spawn } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { LspDiagnostic, LspServerState } from '@nexgile/shared/protocol'
import { getCommandLauncher, setCommandLauncher, type CommandLauncher, type LaunchRequest } from '@nexgile/shared/sandbox/command-launcher'
import { LanguageServer, type LanguageServerOptions, type SpawnServer } from '../language-server'
import type { LanguageServerSpec } from '../servers'

/** Answers initialize and shutdown; after `initialized` it reports what it was started with on `<cwd>/report.ts`. */
const SERVER = `
let buffer = Buffer.alloc(0)
let clientProcessId = 'not sent'
const send = (message) => {
  const text = JSON.stringify({ jsonrpc: '2.0', ...message })
  process.stdout.write('Content-Length: ' + Buffer.byteLength(text) + '\\r\\n\\r\\n' + text)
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
    if (message.method === 'initialize') {
      clientProcessId = message.params.processId
      send({ id: message.id, result: { capabilities: { textDocumentSync: 1 } } })
    }
    else if (message.method === 'initialized') {
      const report = JSON.stringify({ argv: process.argv.slice(2), mark: process.env.FROM_LAUNCHER ?? null, spec: process.env.FROM_SPEC ?? null, cwd: process.cwd(), clientProcessId })
      send({ method: 'textDocument/publishDiagnostics', params: { uri: 'file://' + process.cwd() + '/report.ts', diagnostics: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, severity: 3, message: report }] } })
    } else if (message.method === 'shutdown') send({ id: message.id, result: null })
    else if (message.method === 'exit') process.exit(0)
  }
})
`

let dir = ''
let script = ''
let before: CommandLauncher | null = null
const servers: LanguageServer[] = []

beforeEach(() => {
  before = getCommandLauncher()
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'nexgile-lsp-launcher-')))
  script = join(dir, 'fake-server.js')
  writeFileSync(script, SERVER)
})

afterEach(async () => {
  setCommandLauncher(before)
  for (const server of servers.splice(0)) await server.stop()
  rmSync(dir, { recursive: true, force: true })
})

/** The spec as the app would have it: a command the launcher must see unchanged. */
const spec = (command = '/usr/lib/node_modules/fake/bin/fake-server'): LanguageServerSpec => ({
  id: 'fake',
  name: 'Fake',
  command,
  args: ['--stdio'],
  env: { FROM_SPEC: 'spec' },
  languages: ['typescript'],
  extensions: ['.ts'],
})

interface Started {
  server: LanguageServer
  states: Array<{ state: LspServerState; error?: string }>
  diagnostics: Array<{ path: string; diagnostics: LspDiagnostic[] }>
  spawned: Array<{ command: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv }>
}

function start(options: LanguageServerOptions, serverSpec = spec(), root = dir): Started & { started: Promise<void> } {
  const states: Started['states'] = []
  const diagnostics: Started['diagnostics'] = []
  const spawned: Started['spawned'] = []
  const record: SpawnServer = (command, args, opts) => {
    spawned.push({ command, args, cwd: opts.cwd, env: opts.env })
    return spawn(command, args, { cwd: opts.cwd, env: opts.env, stdio: ['pipe', 'pipe', 'pipe'] })
  }
  const server = new LanguageServer(serverSpec, root, {
    onState: (state, error) => { states.push({ state, ...(error ? { error } : {}) }) },
    onDiagnostics: (path, list) => { diagnostics.push({ path, diagnostics: list }) },
  }, { spawn: record, initializeTimeoutMs: 10_000, ...options })
  servers.push(server)
  return { server, states, diagnostics, spawned, started: server.start(() => []) }
}

/** A launcher that records each request and runs the fake server in its place, with a mark in the environment. */
function recordingLauncher(): { launcher: CommandLauncher; requests: LaunchRequest[] } {
  const requests: LaunchRequest[] = []
  const launcher: CommandLauncher = async (req) => {
    requests.push(req)
    return { file: process.execPath, args: [script, 'from-launcher', ...(req.args ?? [])], env: { ...req.env, FROM_LAUNCHER: 'yes' } }
  }
  return { launcher, requests }
}

const waitFor = async <T>(read: () => T | undefined, what: string, ms = 10_000): Promise<T> => {
  const until = Date.now() + ms
  for (;;) {
    const value = read()
    if (value !== undefined) return value
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`)
    await Bun.sleep(10)
  }
}

describe('a language server through the command launcher', () => {
  it('asks the launcher with purpose lsp and the folder, and runs what it returns', async () => {
    const { launcher, requests } = recordingLauncher()
    const t = start({ launcher })
    await t.started
    expect(t.server.state).toBe('running')
    expect(requests).toHaveLength(1)
    const req = requests[0]!
    expect(req).toMatchObject({ command: '/usr/lib/node_modules/fake/bin/fake-server', args: ['--stdio'], cwd: dir, purpose: 'lsp' })
    // The environment the server would have had: the host's and the spec's, every value a string
    expect(req.env.FROM_SPEC).toBe('spec')
    expect(req.env.PATH).toBe(process.env.PATH!)
    expect(Object.values(req.env).every(value => typeof value === 'string')).toBe(true)
    expect(req.sessionId).toBeUndefined()
    // What runs is the plan, in the folder, with the plan's environment and nothing else
    expect(t.spawned).toEqual([{ command: process.execPath, args: [script, 'from-launcher', '--stdio'], cwd: dir, env: { ...req.env, FROM_LAUNCHER: 'yes' } }])
    const report = await waitFor(() => t.diagnostics.find(d => d.path === join(dir, 'report.ts')), 'the server\'s report')
    // The sandbox has its own process IDs: the server is given no client process to watch (it would exit when it
    // could not see it)
    expect(JSON.parse(report.diagnostics[0]!.message)).toEqual({ argv: ['from-launcher', '--stdio'], mark: 'yes', spec: 'spec', cwd: dir, clientProcessId: null })
    expect(t.states.map(s => s.state)).toEqual(['starting', 'running'])
  })

  it('a launcher that refuses leaves the server in its error state with the reason, and nothing is started', async () => {
    const t = start({ launcher: async () => { throw new Error('The sandbox is not available, so this command cannot run.') } })
    await t.started
    expect(t.server.state).toBe('error')
    expect(t.server.error).toBe('The sandbox is not available, so this command cannot run.')
    expect(t.states).toEqual([{ state: 'starting' }, { state: 'error', error: 'The sandbox is not available, so this command cannot run.' }])
    expect(t.spawned).toEqual([])
  })

  it('a plan whose program is missing reports the server\'s own command as not found', async () => {
    const t = start({ launcher: async req => ({ file: join(dir, 'no-such-bwrap'), args: [], env: req.env }) })
    await t.started
    expect(t.server.state).toBe('error')
    expect(t.server.error).toBe('fake-server was not found')
  })

  it('a folder that is gone is named, not the server that is there', async () => {
    const t = start({ launcher: null }, spec(process.execPath), join(dir, 'removed-worktree'))
    await t.started
    expect(t.server.state).toBe('error')
    expect(t.server.error).toBe(`The folder ${join(dir, 'removed-worktree')} is not there any more.`)
  })

  it('stopped while the launcher works: nothing is started and the server ends stopped', async () => {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const t = start({
      launcher: async (req) => {
        await gate
        return { file: process.execPath, args: [script], env: req.env }
      },
    })
    await waitFor(() => (t.server.state === 'starting' ? true : undefined), 'starting')
    const stopped = t.server.stop()
    release()
    await stopped
    await t.started
    expect(t.spawned).toEqual([])
    expect(t.server.state).toBe('stopped')
  })

  it('uses the host\'s launcher when none is given', async () => {
    const { launcher, requests } = recordingLauncher()
    setCommandLauncher(launcher)
    const t = start({})
    await t.started
    expect(t.server.state).toBe('running')
    expect(requests.map(r => r.purpose)).toEqual(['lsp'])
    expect(t.spawned[0]!.command).toBe(process.execPath)
  })

  it('launcher: null never asks the host\'s launcher and runs the spec\'s command as it is (the desktop)', async () => {
    const { launcher, requests } = recordingLauncher()
    setCommandLauncher(launcher)
    const t = start({ launcher: null }, { ...spec(process.execPath), args: [script, 'plain'] })
    await t.started
    expect(t.server.state).toBe('running')
    expect(requests).toEqual([])
    expect(t.spawned[0]).toMatchObject({ command: process.execPath, args: [script, 'plain'], cwd: dir })
    const report = await waitFor(() => t.diagnostics.find(d => d.path === join(dir, 'report.ts')), 'the server\'s report')
    // The desktop's servers watch the app's process, as before
    expect(JSON.parse(report.diagnostics[0]!.message)).toMatchObject({ argv: ['plain'], mark: null, spec: 'spec', clientProcessId: process.pid })
  })
})
