/**
 * RUN-16 follow-up (#474): the network bridge of a `limited` sandbox runs on the runtime
 * `NEXGILE_SANDBOX_BRIDGE_RUNTIME` names (the cloud runner's Node.js), with what Node.js reads at its start set aside
 * for it and put back for the command; and an idle command behind that bridge outlives a fork bomb in another
 * sandbox held at the same process cap (a Bun bridge aborted there with exit 134 and took its command along).
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { spawn, spawnSync } from 'child_process'
import { createServer, type Server } from 'http'
import net from 'net'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import { BRIDGE_KEEP_PREFIX, bridgeAsideScript, detectSandboxBackend, SANDBOX_BRIDGE_DIR } from '../backends.ts'
import { BRIDGE_SCRIPT_SOURCE } from '../bridge-script.ts'
import { bunStartFlags } from '../../utils/bun-start-flags.ts'
import {
  BRIDGE_ASIDE_ENV,
  PRLIMIT_PATHS,
  SANDBOX_BRIDGE_RUNTIME_ENV,
  SandboxUnavailableError,
  SessionSandbox,
  sandboxBridgeRuntimeFromEnv,
} from '../session-sandbox.ts'
import { normalizeSandboxSettings, type SandboxSettings } from '../settings.ts'

const temps: string[] = []
const sandboxes: SessionSandbox[] = []
afterAll(async () => {
  for (const sandbox of sandboxes) await sandbox.dispose()
  for (const dir of temps) rmSync(dir, { recursive: true, force: true })
})
function temp(prefix: string, root = tmpdir()): string {
  const dir = mkdtempSync(join(root, prefix))
  temps.push(dir)
  return dir
}

/** Node.js itself, not the Bun image's `node` shim; null where there is none */
function realNode(): string | null {
  for (const candidate of [process.env.NEXGILE_PTY_NODE, '/usr/local/bin/node', Bun.which('node')]) {
    if (!candidate || !existsSync(candidate)) continue
    const probe = spawnSync(candidate, ['-e', 'process.stdout.write(process.versions.bun ? "bun" : "node")'], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '' } })
    if (probe.stdout === 'node') return candidate
  }
  return null
}
const node = realNode()

function run(file: string, args: string[], env: Record<string, string | undefined>, cwd = tmpdir()): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    const child = spawn(file, args, { cwd, env: env as NodeJS.ProcessEnv })
    let out = ''
    child.stdout.on('data', d => { out += d })
    child.stderr.on('data', d => { out += d })
    child.on('exit', code => resolve({ code, out }))
  })
}

function withEnv<T>(value: string | undefined, body: () => Promise<T>): Promise<T> {
  const saved = process.env[SANDBOX_BRIDGE_RUNTIME_ENV]
  if (value === undefined) delete process.env[SANDBOX_BRIDGE_RUNTIME_ENV]
  else process.env[SANDBOX_BRIDGE_RUNTIME_ENV] = value
  return body().finally(() => {
    if (saved === undefined) delete process.env[SANDBOX_BRIDGE_RUNTIME_ENV]
    else process.env[SANDBOX_BRIDGE_RUNTIME_ENV] = saved
  })
}

// The bridge runtime is the cloud runner's (Linux) and the limited sandbox's (bubblewrap): a POSIX path, a POSIX
// shell and /var/tmp, none of which a Windows host has
const posixHost = describe.skipIf(process.platform === 'win32')

posixHost('NEXGILE_SANDBOX_BRIDGE_RUNTIME', () => {
  it('names an absolute path to an executable file; unset or empty means this process; anything else is refused', () => {
    expect(sandboxBridgeRuntimeFromEnv({})).toBeUndefined()
    expect(sandboxBridgeRuntimeFromEnv({ [SANDBOX_BRIDGE_RUNTIME_ENV]: ' ' })).toBeUndefined()
    expect(sandboxBridgeRuntimeFromEnv({ [SANDBOX_BRIDGE_RUNTIME_ENV]: ` ${process.execPath} ` })).toBe(process.execPath)
    const dir = temp('nx-bridge-rt-')
    const plain = join(dir, 'node')
    writeFileSync(plain, '#!/bin/sh\n', { mode: 0o644 })
    const refused: Array<[string, string]> = [
      ['node', 'must be an absolute path'],
      ['./bin/node', 'must be an absolute path'],
      [join(dir, 'missing'), 'is not an executable file'],
      [dir, 'is not an executable file'],
      [plain, 'is not an executable file'],
    ]
    for (const [value, message] of refused) {
      expect(() => sandboxBridgeRuntimeFromEnv({ [SANDBOX_BRIDGE_RUNTIME_ENV]: value })).toThrow(message)
      expect(() => sandboxBridgeRuntimeFromEnv({ [SANDBOX_BRIDGE_RUNTIME_ENV]: value })).toThrow(SandboxUnavailableError)
    }
  })
})

posixHost('setting aside what Node.js reads at its start', () => {
  it('moves each variable that is set (even to nothing) aside, value untouched, and leaves unset ones unset', async () => {
    const marker = join(temp('nx-bridge-aside-'), 'evaluated')
    const value = `--max-old-space-size=64 "quoted" 'single' $(touch ${marker}) \`touch ${marker}\` * \\ end`
    const { code, out } = await run('/bin/sh', ['-c', bridgeAsideScript(BRIDGE_ASIDE_ENV), 'nexgile-bridge', 'env', '-0'], {
      PATH: process.env.PATH,
      NODE_OPTIONS: value,
      NODE_DEBUG: '',
      NODE_EXTRA_CA_CERTS: undefined,
    })
    expect(code).toBe(0)
    const vars = new Map(out.split('\0').filter(Boolean).map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
    expect(vars.get(`${BRIDGE_KEEP_PREFIX}NODE_OPTIONS`)).toBe(value)
    expect(vars.has('NODE_OPTIONS')).toBe(false)
    expect(vars.get(`${BRIDGE_KEEP_PREFIX}NODE_DEBUG`)).toBe('')
    expect(vars.has('NODE_DEBUG')).toBe(false)
    expect(vars.has(`${BRIDGE_KEEP_PREFIX}NODE_EXTRA_CA_CERTS`)).toBe(false)
    expect(existsSync(marker)).toBe(false)
  })

  it('refuses a name that is no variable name, so nothing but names goes into the script', () => {
    for (const bad of ['A;B', 'node_options', '1A', 'A B', '$(x)', '']) expect(() => bridgeAsideScript([bad])).toThrow('is not a variable name')
    expect(bridgeAsideScript([])).toBe('exec "$@"')
  })

  it('the bridge puts them back under their names for the command, and passes its exit code on', async () => {
    const dir = temp('nx-bridge-script-')
    const script = join(dir, 'bridge.cjs')
    writeFileSync(script, BRIDGE_SCRIPT_SOURCE)
    expect(BRIDGE_SCRIPT_SOURCE).toContain(`'${BRIDGE_KEEP_PREFIX}'`)
    expect(BRIDGE_SCRIPT_SOURCE).toContain(`key.slice(${BRIDGE_KEEP_PREFIX.length})`)
    expect(BRIDGE_SCRIPT_SOURCE).toContain(`key.length === ${BRIDGE_KEEP_PREFIX.length}`)
    const port = await new Promise<number>((resolve) => {
      const probe = net.createServer().listen(0, '127.0.0.1', () => {
        const p = (probe.address() as net.AddressInfo).port
        probe.close(() => resolve(p))
      })
    })
    const env = {
      PATH: process.env.PATH,
      [`${BRIDGE_KEEP_PREFIX}NODE_OPTIONS`]: '--max-old-space-size=99',
      [`${BRIDGE_KEEP_PREFIX}NODE_DEBUG`]: '',
      [BRIDGE_KEEP_PREFIX]: 'a bare prefix stays',
    }
    const shown = 'printf "%s|%s|%s|%s" "$NODE_OPTIONS" "${NODE_DEBUG-unset}" "${NEXGILE_SANDBOX_KEEP_NODE_OPTIONS-unset}" "$NEXGILE_SANDBOX_KEEP_"; exit 7'
    const { code, out } = await run(node ?? process.execPath, [script, join(dir, 'none.sock'), String(port), '/bin/sh', '-c', shown], env)
    expect(out).toBe('--max-old-space-size=99||unset|a bare prefix stays')
    expect(code).toBe(7)
  })
})

posixHost('the runtime a limited sandbox runs its bridge on', () => {
  const plan = async (runtimePath?: string) => {
    const sandbox = new SessionSandbox({
      sessionId: 'bridge-plan',
      homeDir: temp('nx-bridge-home-', '/var/tmp'),
      loadSettings: () => normalizeSandboxSettings({ enabled: true, network: 'limited', allowedDomains: ['example.com'] }),
      detectBackend: async () => ({ kind: 'bwrap', supportsLimitedNetwork: true }),
      nproc: () => undefined,
      ...(runtimePath ? { runtimePath } : {}),
    })
    sandboxes.push(sandbox)
    const wrapped = await sandbox.wrapSpawn('bash', ['-c', 'true'], tmpdir())
    return wrapped.args.slice(wrapped.args.indexOf('--') + 1)
  }
  const bridge = `${SANDBOX_BRIDGE_DIR}/bridge.cjs`
  // RUN-21: a Bun bridge starts with neither the command folder's bunfig.toml nor its .env
  const self = [process.execPath, ...bunStartFlags(process.execPath, 'linux'), bridge]

  it('is this process without the variable (the desktop), with nothing set aside', async () => {
    await withEnv(undefined, async () => {
      const inner = await plan()
      expect(inner.slice(0, self.length)).toEqual(self)
      expect(inner.slice(-3)).toEqual(['bash', '-c', 'true'])
    })
  })

  it('is the runtime the variable names, started through the set-aside step', async () => {
    const other = node ?? '/bin/sh'
    await withEnv(other, async () => {
      const inner = await plan()
      expect(inner.slice(0, 6)).toEqual(['/bin/sh', '-c', bridgeAsideScript(BRIDGE_ASIDE_ENV), 'nexgile-bridge', other, bridge])
      expect(inner.slice(-3)).toEqual(['bash', '-c', 'true'])
    })
  })

  it('needs no set-aside step when the variable names this process, and a runtime given to the sandbox wins', async () => {
    await withEnv(process.execPath, async () => {
      expect((await plan()).slice(0, self.length)).toEqual(self)
    })
    await withEnv('/bin/sh', async () => {
      expect((await plan(process.execPath)).slice(0, self.length)).toEqual(self)
    })
  })

  it('refuses a command when the variable is broken, rather than starting it on another runtime', async () => {
    await withEnv('relative/node', async () => {
      await expect(plan()).rejects.toThrow('NEXGILE_SANDBOX_BRIDGE_RUNTIME must be an absolute path')
    })
  })
})

const backend = process.platform === 'linux' ? await detectSandboxBackend('linux') : { kind: null }
const withNode = backend.kind === 'bwrap' && node ? describe : describe.skip

withNode('the Node.js bridge inside bubblewrap', () => {
  let web: Server
  let webPort = 0
  let settings: SandboxSettings

  afterAll(() => web?.close())

  it('runs the bridge on Node.js: NODE_OPTIONS, a missing CA file and the env-proxy switch reach the command, not the bridge, and the allow-list holds', async () => {
    web = createServer((req, res) => res.end(`hello from ${req.url}`))
    await new Promise<void>(resolve => web.listen(0, '0.0.0.0', resolve))
    webPort = (web.address() as net.AddressInfo).port
    const home = temp('nx-bridge-real-', '/var/tmp')
    const cwd = join(home, 'project')
    mkdirSync(cwd)
    settings = normalizeSandboxSettings({ enabled: true, network: 'limited', allowedDomains: ['127.0.0.2'] })
    const sandbox = new SessionSandbox({ sessionId: 'bridge-real', homeDir: home, configDir: join(home, '.cfg'), loadSettings: () => settings, runtimePath: node!, nproc: () => undefined })
    sandboxes.push(sandbox)
    const fetchCmd = (host: string, path: string) =>
      `exec 3<>/dev/tcp/127.0.0.1/3128 && printf 'GET http://${host}:${webPort}${path} HTTP/1.1\\r\\nHost: ${host}\\r\\nConnection: close\\r\\n\\r\\n' >&3 && head -c 200 <&3`
    const wrapped = await sandbox.wrapShellCommand([
      'echo "parent=$(readlink /proc/$PPID/exe)"',
      'echo "options=$NODE_OPTIONS"',
      'echo "ca=$NODE_EXTRA_CA_CERTS"',
      'echo "kept=${NEXGILE_SANDBOX_KEEP_NODE_OPTIONS-none}"',
      'echo "envproxy=${NODE_USE_ENV_PROXY-unset}"',
      fetchCmd('127.0.0.2', '/allowed'),
      'echo',
      fetchCmd('127.0.0.3', '/denied'),
    ].join('; '), cwd)
    const { code, out } = await run('bash', ['-c', wrapped.command], {
      ...process.env,
      ...wrapped.env,
      HOME: home,
      NODE_OPTIONS: '--require /nonexistent/preload.js',
      NODE_EXTRA_CA_CERTS: '/nonexistent/ca.pem',
    }, cwd)
    expect(out).toContain(`parent=${realpathSync(node!)}`)
    expect(out).toContain('options=--require /nonexistent/preload.js')
    expect(out).toContain('ca=/nonexistent/ca.pem')
    expect(out).toContain('kept=none')
    // proxyEnv sets it for every command of a limited sandbox; Node.js 22 warned about it on the command's stderr
    expect(wrapped.env.NODE_USE_ENV_PROXY).toBe('1')
    expect(out).toContain('envproxy=1')
    expect(out).not.toContain('EnvHttpProxyAgent')
    expect(out).not.toContain('Warning')
    expect(out).toContain('hello from /allowed')
    expect(out).toContain('403 Forbidden')
    expect(out).not.toContain('Cannot find module')
    expect(out).not.toContain('Ignoring extra certs')
    expect(code).toBe(0)
  }, 20_000)
})

// ---------------------------------------------------------------------------------------------------------------
// The fork bomb (dev12's report on #474)

/** The threads whose real user id is `uid`, which RLIMIT_NPROC counts */
function userTasks(uid: number): number {
  let tasks = 0
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue
    try {
      const status = readFileSync(`/proc/${entry}/status`, 'utf8')
      const owner = /^Uid:\s+(\d+)/m.exec(status)
      if (owner && Number(owner[1]) === uid) tasks += Number(/^Threads:\s+(\d+)/m.exec(status)?.[1] ?? 1)
    } catch { /* gone meanwhile */ }
  }
  return tasks
}

const asRoot = process.getuid?.() === 0
const setpriv = ['/usr/bin/setpriv', '/bin/setpriv'].find(path => existsSync(path))
const prlimit = PRLIMIT_PATHS.find(path => existsSync(path))
// Root is not held by RLIMIT_NPROC: as root the bomb runs as nobody (65534), never as root itself
const bombable = backend.kind === 'bwrap' && node && prlimit && (!asRoot || setpriv)
const BOMB_SECONDS = 20
const withBomb = bombable ? describe : describe.skip

withBomb('a fork bomb in one sandbox and an idle command in another, under the same process cap', () => {
  it('the idle command behind its Node.js bridge outlives the bomb (a Bun bridge aborted with 134)', async () => {
    const uid = asRoot ? 65534 : process.getuid!()
    const drop = asRoot ? [setpriv!, '--reuid=65534', '--regid=65534', '--clear-groups', '--'] : []
    const root = temp('nx-bridge-bomb-', '/var/tmp')
    chmodSync(root, 0o755)
    const home = join(root, 'home')
    const cwd = join(root, 'work')
    mkdirSync(home, { mode: 0o755 })
    mkdirSync(cwd, { mode: 0o777 })
    chmodSync(cwd, 0o777)
    const cap = userTasks(uid) + 150
    const sandboxFor = (id: string) => {
      const sandbox = new SessionSandbox({
        sessionId: id,
        homeDir: home,
        configDir: join(home, '.cfg'),
        loadSettings: () => normalizeSandboxSettings({ enabled: true, network: 'limited', allowedDomains: ['example.com'] }),
        nproc: () => cap,
      })
      sandboxes.push(sandbox)
      return sandbox
    }
    /** The command as the runner's sandbox launcher starts it, as `uid` (its private folder opened up for it) */
    const start = async (sandbox: SessionSandbox, command: string) => {
      const wrapped = await sandbox.wrapSpawn('bash', ['-c', command], cwd)
      expect(wrapped.args).toContain(`--nproc=${cap}:${cap}`)
      const bridgeDir = wrapped.args[wrapped.args.indexOf(SANDBOX_BRIDGE_DIR) - 1]!
      const base = dirname(bridgeDir)
      chmodSync(base, 0o755)
      chmodSync(bridgeDir, 0o755)
      chmodSync(join(base, 'tmp'), 0o1777)
      return run(drop[0] ?? wrapped.file, [...drop.slice(1), ...(drop.length ? [wrapped.file] : []), ...wrapped.args], { ...process.env, ...wrapped.env }, cwd)
    }
    // A Bun bridge needs a new thread only now and then (its idle threads end and come back), so the bomb has to
    // hold the cap for a while: with 20 s, Bun bridges here ended with 134 in most runs, and in all with 30 s
    await withEnv(node!, async () => {
      const idle = start(sandboxFor('bomb-idle'), `sleep ${BOMB_SECONDS + 6}; echo idle-done`)
      await Bun.sleep(1500)
      const bomb = start(sandboxFor('bomb'), `b() { b | b & }; b > /dev/null 2>&1; exec sleep ${BOMB_SECONDS}`)
      let peak = 0
      for (const until = Date.now() + 4000; Date.now() < until; await Bun.sleep(200)) peak = Math.max(peak, userTasks(uid))
      const [idleEnd] = await Promise.all([idle, bomb])
      // The bomb held the cap meanwhile, and the idle command ran to its end
      expect(peak).toBeGreaterThanOrEqual(cap - 25)
      expect(idleEnd.out).toContain('idle-done')
      expect(idleEnd.code).toBe(0)
    })
  }, 60_000)
})
