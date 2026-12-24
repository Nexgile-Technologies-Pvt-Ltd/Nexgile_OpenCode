/**
 * Debug adapters through RUN-16's command launcher (RUN-13 step 2):
 * - Python: the interpreter probe and debugpy's adapter go to the launcher (`purpose: 'other'`, the program's folder)
 *   and what it returns is what runs; a launcher that refuses ends the start with its reason.
 * - Node: the `--version` probe goes to the launcher; the program itself starts as `nodeAdapterDeps` say.
 * - `launcher: null` never asks; with no option the host's launcher (`setCommandLauncher`) is used.
 * The launcher here runs Bun scripts in place of Python and Node, so nothing needs either installed.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DebugLaunchConfig } from '@nexgile/shared/protocol'
import { getCommandLauncher, setCommandLauncher, type CommandLauncher, type LaunchRequest } from '@nexgile/shared/sandbox/command-launcher'
import { createAdapterFactory } from '../adapters'
import type { DapMessage, DapResponse, DapTransport } from '../dap-protocol'
import { NodeDebugAdapter } from '../node-adapter'

/** debugpy's adapter stand-in: answers every request with what it was started with. */
const ADAPTER = `
let buffer = Buffer.alloc(0)
process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk])
  for (;;) {
    const end = buffer.indexOf('\\r\\n\\r\\n')
    if (end === -1) return
    const length = Number(/Content-Length: (\\d+)/i.exec(buffer.subarray(0, end).toString())[1])
    if (buffer.length < end + 4 + length) return
    const request = JSON.parse(buffer.subarray(end + 4, end + 4 + length).toString())
    buffer = buffer.subarray(end + 4 + length)
    const body = { argv: process.argv.slice(2), mark: process.env.FROM_LAUNCHER ?? null, cwd: process.cwd() }
    const text = JSON.stringify({ seq: 1, type: 'response', request_seq: request.seq, command: request.command, success: true, body })
    process.stdout.write('Content-Length: ' + Buffer.byteLength(text) + '\\r\\n\\r\\n' + text)
  }
})
`

let dir = ''
let adapterScript = ''
let before: CommandLauncher | null = null
const transports: DapTransport[] = []

beforeEach(() => {
  before = getCommandLauncher()
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'nexgile-debug-launcher-')))
  adapterScript = join(dir, 'fake-adapter.js')
  writeFileSync(adapterScript, ADAPTER)
})

afterEach(async () => {
  setCommandLauncher(before)
  for (const transport of transports.splice(0)) transport.close()
  // On Windows the adapter just stopped can still hold its folder, its working directory, for a moment (EBUSY)
  for (let attempt = 0; ; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true })
      return
    } catch (error) {
      if (attempt >= 30) throw error
      await new Promise(resolve => setTimeout(resolve, 100))
    }
  }
})

/** Runs Bun in place of each program: the probes print what Python or Node would, the adapter is the script above. */
function impersonatingLauncher(nodeVersion = 'v22.9.0'): { launcher: CommandLauncher; requests: LaunchRequest[] } {
  const requests: LaunchRequest[] = []
  const launcher: CommandLauncher = async (req) => {
    requests.push(req)
    const args = req.args ?? []
    if (args[0] === '-c') return { file: process.execPath, args: ['-e', 'console.log("3"); console.log("1.8.99")'], env: req.env }
    if (args[0] === '--version') return { file: process.execPath, args: ['-e', `console.log(${JSON.stringify(nodeVersion)})`], env: req.env }
    if (args[0] === '-m') return { file: process.execPath, args: [adapterScript, 'from-launcher', ...args], env: { ...req.env, FROM_LAUNCHER: 'yes' } }
    throw new Error(`unexpected launch: ${req.command} ${args.join(' ')}`)
  }
  return { launcher, requests }
}

async function ask(transport: DapTransport, command: string): Promise<DapResponse> {
  return await new Promise<DapResponse>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer to ${command}`)), 10_000)
    transport.onMessage((message: DapMessage) => {
      if (message.type === 'response') {
        clearTimeout(timer)
        resolve(message as DapResponse)
      }
    })
    transport.send({ seq: 1, type: 'request', command })
  })
}

const python = (): DebugLaunchConfig => ({ name: 'main.py', type: 'python', program: join(dir, 'main.py'), runtimeExecutable: '/workspace/.venv/bin/python' })
const node = (): DebugLaunchConfig => ({ name: 'app.ts', type: 'node', program: join(dir, 'app.ts'), runtimeExecutable: '/usr/local/bin/node' })

describe('the Python adapter through the launcher', () => {
  it('probes the interpreter and starts debugpy\'s adapter through it, in the program\'s folder, and runs what it returns', async () => {
    const { launcher, requests } = impersonatingLauncher()
    const adapter = await createAdapterFactory({ launcher })(python())
    transports.push(adapter.transport)
    expect(requests.map(r => ({ command: r.command, args: r.args, cwd: r.cwd, purpose: r.purpose }))).toEqual([
      { command: '/workspace/.venv/bin/python', args: ['-c', expect.stringContaining('import debugpy')], cwd: dir, purpose: 'other' },
      { command: '/workspace/.venv/bin/python', args: ['-m', 'debugpy.adapter'], cwd: dir, purpose: 'other' },
    ])
    expect(requests.every(r => r.env.PATH === process.env.PATH && Object.values(r.env).every(v => typeof v === 'string'))).toBe(true)
    expect(adapter.adapterId).toBe('debugpy')
    expect(adapter.description).toBe('Python (/workspace/.venv/bin/python) with debugpy 1.8.99')
    expect(adapter.launchArgs).toMatchObject({ python: '/workspace/.venv/bin/python', program: join(dir, 'main.py'), cwd: dir })
    // The adapter that answers is the plan's program, with the plan's environment, in the folder
    const answer = await ask(adapter.transport, 'initialize')
    expect(answer.body).toEqual({ argv: ['from-launcher', '-m', 'debugpy.adapter'], mark: 'yes', cwd: dir })
  })

  it('a launcher that refuses ends the start with its reason, and no other interpreter is tried', async () => {
    const requests: LaunchRequest[] = []
    const factory = createAdapterFactory({
      launcher: async (req) => {
        requests.push(req)
        throw new Error('The sandbox is not available, so this command cannot run.')
      },
    })
    await expect(factory(python())).rejects.toThrow('The sandbox is not available, so this command cannot run.')
    expect(requests).toHaveLength(1)
  })

  it('a launcher that refuses only the adapter ends the start with its reason', async () => {
    const { launcher } = impersonatingLauncher()
    const factory = createAdapterFactory({
      launcher: async req => (req.args?.[0] === '-m' ? Promise.reject(new Error('No more processes may start.')) : launcher(req)),
    })
    await expect(factory(python())).rejects.toThrow('No more processes may start.')
  })

  it('an interpreter the probe finds without debugpy is reported as before', async () => {
    const factory = createAdapterFactory({
      launcher: async req => ({ file: process.execPath, args: ['-e', 'console.error("ModuleNotFoundError: No module named \'debugpy\'"); process.exit(1)'], env: req.env }),
    })
    await expect(factory(python())).rejects.toThrow('Python debugging needs debugpy, which is not installed for /workspace/.venv/bin/python.')
  })
})

describe('the Node adapter through the launcher', () => {
  it('probes the version through it and gives the session\'s own spawn and connection to the adapter', async () => {
    const { launcher, requests } = impersonatingLauncher('v22.9.0')
    const given: DebugLaunchConfig[] = []
    const adapter = await createAdapterFactory({
      launcher,
      nodeAdapterDeps: (config) => {
        given.push(config)
        return { startTimeoutMs: 1234 }
      },
    })(node())
    transports.push(adapter.transport)
    expect(requests.map(r => ({ command: r.command, args: r.args, cwd: r.cwd, purpose: r.purpose }))).toEqual([
      { command: '/usr/local/bin/node', args: ['--version'], cwd: dir, purpose: 'other' },
    ])
    expect(given).toEqual([node()])
    expect(adapter.transport).toBeInstanceOf(NodeDebugAdapter)
    expect(adapter.description).toBe('Node.js v22.9.0')
    // TypeScript runs with type stripping on the Node.js the probe found, without the warning for the sandbox's proxy variable
    expect(adapter.launchArgs).toMatchObject({ runtimeExecutable: '/usr/local/bin/node', runtimeArgs: ['--disable-warning=UNDICI-EHPA', '--experimental-strip-types', '--disable-warning=ExperimentalWarning'] })
  })

  it('an old Node.js found through the launcher refuses TypeScript as before', async () => {
    const { launcher } = impersonatingLauncher('v20.11.0')
    await expect(createAdapterFactory({ launcher })(node())).rejects.toThrow('Debugging TypeScript needs Node.js 22.6 or later (found v20.11.0).')
  })

  it('a launcher that refuses the probe says which Node.js could not run and why', async () => {
    const factory = createAdapterFactory({ launcher: async () => { throw new Error('The sandbox is not available, so this command cannot run.') } })
    await expect(factory(node())).rejects.toThrow('Could not run Node.js (/usr/local/bin/node): The sandbox is not available, so this command cannot run.')
  })
})

describe('which launcher', () => {
  it('uses the host\'s launcher when none is given', async () => {
    const { launcher, requests } = impersonatingLauncher()
    setCommandLauncher(launcher)
    const adapter = await createAdapterFactory()(python())
    transports.push(adapter.transport)
    expect(requests.map(r => r.args?.[0])).toEqual(['-c', '-m'])
  })

  it('launcher: null never asks the host\'s launcher (the desktop)', async () => {
    const { launcher, requests } = impersonatingLauncher()
    setCommandLauncher(launcher)
    // Bun stands in for Node.js: its --version runs directly, not through the launcher
    const adapter = await createAdapterFactory({ launcher: null })({ name: 'app.js', type: 'node', program: join(dir, 'app.js'), runtimeExecutable: process.execPath })
    transports.push(adapter.transport)
    expect(requests).toEqual([])
    expect(adapter.description).toBe(`Node.js ${Bun.version}`)
  })
})
