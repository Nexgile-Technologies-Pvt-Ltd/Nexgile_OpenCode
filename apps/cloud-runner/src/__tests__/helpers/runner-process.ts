/**
 * Starts the real runner (`bun run src/index.ts` from apps/cloud-runner, as `bun run start` does)
 * for the integration tests, on free ports, with its own folders, and captures its output.
 * `platform` mode runs without root (see run-as.ts), on `dirs.root` as its volume
 * (`NEXGILE_RUNNER_DATA_DIR`, RUN-04): a test that puts files into `dirs.config` before the first start
 * writes the volume's identity file too (`writeVolumeIdentity`), as a first start would have.
 */
import type { Subprocess } from 'bun'
import { randomBytes } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { constants, tmpdir } from 'node:os'
import { join } from 'node:path'
import { giveToChild, unprivilegedBunCommand } from './run-as.ts'
import { gitSandboxDir } from '../../git-sandbox/settings.ts'

export const RUNNER_DIR = join(import.meta.dir, '..', '..', '..')
const PI_AGENT_SERVER_DIR = join(RUNNER_DIR, '..', '..', 'packages', 'pi-agent-server')
let agentBundleBuilt = false

/**
 * Builds the Pi agent's bundle (`packages/pi-agent-server/dist/index.js`), which each session of a runner
 * started from the checkout runs (runtime-resolver's `piServerPath`; the image builds its own). The
 * checkout does not hold it (`dist` is ignored) and nothing under apps/ builds it, so without it every turn
 * fails at once ("the turn failed"; Cloud CI's unit job, which runs apps/ only, and the runner suites that
 * the full suite ran before pi-agent-server's bundle-smoke test). Once per test process, so the bundle is
 * the checkout's code; built beside it and renamed in, so a runner of another test process keeps reading a
 * whole file.
 */
export function ensureAgentBundle(): void {
  if (agentBundleBuilt) return
  // Its `build` script (`bun run build.ts`, upstream's since v0.16.2), into a folder of its own
  const script = (JSON.parse(readFileSync(join(PI_AGENT_SERVER_DIR, 'package.json'), 'utf8')) as { scripts: { build: string } }).scripts.build
  if (script.trim() !== 'bun run build.ts') throw new Error(`pi-agent-server's build script is not "bun run build.ts" any more: ${script}`)
  const dist = join(PI_AGENT_SERVER_DIR, 'dist')
  mkdirSync(dist, { recursive: true })
  const out = mkdtempSync(join(dist, '.build-'))
  try {
    const build = Bun.spawnSync([process.execPath, '--eval', buildInto(out)], { cwd: PI_AGENT_SERVER_DIR, stdout: 'pipe', stderr: 'pipe' })
    if (build.exitCode !== 0) throw new Error(`building pi-agent-server failed: ${build.stderr.toString() || build.stdout.toString()}`)
    for (const name of readdirSync(out)) renameSync(join(out, name), join(dist, name))
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
  agentBundleBuilt = true
}

/** The script that runs build.ts's `buildPiAgentServer` with `outDir` set to `out`. */
function buildInto(out: string): string {
  return `const { buildPiAgentServer } = await import(${JSON.stringify(join(PI_AGENT_SERVER_DIR, 'build.ts'))}); await buildPiAgentServer(undefined, { outDir: ${JSON.stringify(out)} })`
}

export interface RunnerDirs {
  root: string
  config: string
  workspace: string
  home: string
  devTokenFile: string
  devToken: string
}

/** Folders for one runner (reused for a restart); the dev token file holds a random 48-character token. */
export function runnerDirs(base: string = tmpdir()): RunnerDirs {
  const root = mkdtempSync(join(base, 'runner-boot-'))
  const devToken = randomBytes(24).toString('hex')
  const devTokenFile = join(root, 'dev-token')
  writeFileSync(devTokenFile, `${devToken}\n`, { mode: 0o600 })
  mkdirSync(join(root, 'secrets'), { mode: 0o700 })
  return { root, config: join(root, 'config'), workspace: join(root, 'ws'), home: join(root, 'home'), devTokenFile, devToken }
}

/** The volume's identity file (RUN-04) for `workspaceId`, as the runner's first start writes it. */
export function writeVolumeIdentity(dirs: RunnerDirs, workspaceId: string): void {
  const file = join(dirs.root, '.nexgile-volume.json')
  writeFileSync(file, `${JSON.stringify({ formatVersion: 1, workspaceId, createdAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 })
  chmodSync(file, 0o600)
}

/**
 * Creates the engine workspace in `dirs.config` with its root at `dirs.workspace`, as RUN-03 will at start
 * (`scripts/dev-workspace.ts`). Call before `spawnRunner`.
 */
export function seedEngineWorkspace(dirs: RunnerDirs, name = 'Workspace'): { id: string; rootPath: string } {
  const out = Bun.spawnSync([process.execPath, 'run', 'scripts/dev-workspace.ts', '--config', dirs.config, '--root', dirs.workspace, '--name', name], {
    cwd: RUNNER_DIR,
    env: { PATH: process.env.PATH ?? '', HOME: dirs.home },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  if (out.exitCode !== 0) throw new Error(`dev-workspace.ts failed: ${out.stderr.toString()}`)
  return JSON.parse(out.stdout.toString().trim().split('\n').at(-1)!) as { id: string; rootPath: string }
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as net.AddressInfo).port
      srv.close(() => resolve(port))
    })
  })
}

/**
 * `NEXGILE_DEV_ENDPOINT_HOSTS` for a runner that sets up a connection on a local fake model (RUN-11: the runner
 * refuses local and `http:` provider addresses unless they are listed): the `host:port` of each address given.
 */
export function devEndpointEnv(...urls: Array<string | undefined>): Record<string, string> {
  const hosts = urls.filter((url): url is string => !!url).map(url => new URL(url).host)
  return hosts.length > 0 ? { NEXGILE_DEV_ENDPOINT_HOSTS: [...new Set(hosts)].join(',') } : {}
}

/** One line of the runner's output as RUN-12 writes it (JSON), or null for a line that is not JSON. */
export function parseRunnerLine(line: string): (Record<string, unknown> & { event?: string; level?: string; msg?: string; fields?: Record<string, unknown> }) | null {
  if (!line.startsWith('{')) return null
  try {
    return JSON.parse(line) as Record<string, unknown>
  } catch {
    return null
  }
}

/** The values (`fields`) of every `event` line in the runner's output, in order. */
export function runnerEvents(output: string, event: string): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = []
  for (const line of output.split('\n')) {
    if (!line.includes(`"event":"${event}"`)) continue
    const parsed = parseRunnerLine(line)
    if (parsed?.event === event) out.push(parsed.fields ?? {})
  }
  return out
}

export interface RunnerProcess {
  proc: Subprocess<'ignore' | 'pipe', 'pipe', 'pipe'>
  dirs: RunnerDirs
  rpcPort: number
  healthPort: number
  rpcUrl: string
  healthUrl: string
  startedAt: number
  output(): string
  waitFor(pattern: RegExp, timeoutMs?: number): Promise<string>
  /** The values of the first `event` line whose values `match` accepts (all when unset). */
  waitForEvent(event: string, match?: (fields: Record<string, unknown>) => boolean, timeoutMs?: number): Promise<Record<string, unknown>>
  /** Milliseconds from spawn until /ready answered 200. */
  waitReady(timeoutMs?: number): Promise<number>
  ready(): Promise<{ status: number; body: unknown } | null>
  exited: Promise<number>
  /** SIGTERM (or another signal) and the exit code. */
  stop(signal?: NodeJS.Signals, timeoutMs?: number): Promise<number>
}

export interface SpawnRunnerOptions {
  mode: 'dev' | 'platform'
  dirs?: RunnerDirs
  env?: Record<string, string | undefined>
  /** Run without root (required for platform mode when the tests run as root). */
  unprivileged?: boolean
  rpcPort?: number
  healthPort?: number
  /**
   * Start it as the image does, by its entry's absolute path (Dockerfile.runner's ENTRYPOINT). `bun run` with a
   * relative path puts every node_modules/.bin folder above the working folder on the runner's PATH, and with an
   * absolute one none (RUN-13: the install's pyright-langserver is then not found, as in the image without its link).
   */
  imageEntry?: boolean
}

export async function spawnRunner(opts: SpawnRunnerOptions): Promise<RunnerProcess> {
  ensureAgentBundle()
  const dirs = opts.dirs ?? runnerDirs()
  const rpcPort = opts.rpcPort ?? await freePort()
  let healthPort = opts.healthPort ?? await freePort()
  // The first port is free again once picked, so the second pick can be the same one, which the runner refuses
  // (exit 78; seen once in a credentials-boot run, DSK-13)
  while (opts.healthPort === undefined && healthPort === rpcPort) healthPort = await freePort()
  const env: Record<string, string> = {}
  const base: Record<string, string | undefined> = {
    PATH: process.env.PATH,
    NEXGILE_RUNNER_MODE: opts.mode,
    NEXGILE_ENV: 'test',
    NEXGILE_CONFIG_DIR: dirs.config,
    NEXGILE_WORKSPACE_ROOT: dirs.workspace,
    HOME: dirs.home,
    NEXGILE_RPC_PORT: String(rpcPort),
    NEXGILE_HEALTH_PORT: String(healthPort),
    NEXGILE_RUNNER_TEST_HANDLERS: '1',
    // Off the volume, as the image keeps it (Dockerfile.runner): Bun's transpiled copies of the runner's code
    // (playwright-core's among them, RUN-06) are more than a test's 16 MiB volume holds
    BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0',
    ...(opts.mode === 'dev' ? { NEXGILE_RUNNER_DEV_TOKEN_FILE: dirs.devTokenFile } : { NEXGILE_RUNNER_DATA_DIR: dirs.root }),
    ...opts.env,
  }
  for (const [k, v] of Object.entries(base)) if (v !== undefined) env[k] = v
  // RUN-21: as the image's ENV PATH, the Git shim's folder first from the start (the runner checks it and stops otherwise)
  // MCH-11: one on a company's Windows or Mac puts it there itself, and stops when its input ends, which the keeper of the machine holds
  const isOwn = env.NEXGILE_OWN_SYSTEM !== undefined
  if (env.NEXGILE_SANDBOX_REQUIRED === '1' && !isOwn) env.PATH = [join(gitSandboxDir(dirs.home), 'bin'), env.PATH].filter(Boolean).join(':')

  const entry = opts.imageEntry ? join(RUNNER_DIR, 'src', 'index.ts') : 'src/index.ts'
  let cmd = [process.execPath, 'run', entry]
  if (opts.unprivileged) {
    const dropped = unprivilegedBunCommand(['run', entry])
    if (!dropped) throw new Error('cannot run the runner without root here (no setpriv)')
    cmd = dropped
    giveToChild(dirs.root)
  }
  const startedAt = performance.now()
  const proc = Bun.spawn(cmd, { cwd: RUNNER_DIR, env, stdin: isOwn ? 'pipe' : 'ignore', stdout: 'pipe', stderr: 'pipe' })
  let buffer = ''
  const pump = async (stream: ReadableStream<Uint8Array>) => {
    const decoder = new TextDecoder()
    for await (const chunk of stream) buffer += decoder.decode(chunk, { stream: true })
  }
  const pumped = Promise.all([pump(proc.stdout), pump(proc.stderr)])
  const exited = proc.exited.then(async code => { await pumped.catch(() => {}); return code })
  // Bun before 1.3.14 can fail the exit's pidfd with EBADF: a caller that awaits `exited` still gets the error,
  // but a runner nobody awaits no longer fails the next test with an unhandled rejection (DSK-13)
  exited.catch(() => {})

  const healthUrl = `http://127.0.0.1:${healthPort}`
  const ready = async () => {
    try {
      const res = await fetch(`${healthUrl}/ready`)
      return { status: res.status, body: await res.json() as unknown }
    } catch {
      return null
    }
  }

  const runner: RunnerProcess = {
    proc,
    dirs,
    rpcPort,
    healthPort,
    rpcUrl: `ws://127.0.0.1:${rpcPort}`,
    healthUrl,
    startedAt,
    output: () => buffer,
    async waitFor(pattern, timeoutMs = 10_000) {
      const end = performance.now() + timeoutMs
      for (;;) {
        const m = buffer.match(pattern)
        if (m) return m[0]
        if (proc.exitCode !== null) throw new Error(`runner exited (${proc.exitCode}) before ${pattern}:\n${buffer.slice(-3000)}`)
        if (performance.now() > end) throw new Error(`no ${pattern} in ${timeoutMs} ms:\n${buffer.slice(-3000)}`)
        await Bun.sleep(20)
      }
    },
    async waitForEvent(event, match = () => true, timeoutMs = 10_000) {
      const end = performance.now() + timeoutMs
      for (;;) {
        const found = runnerEvents(buffer, event).find(match)
        if (found) return found
        if (proc.exitCode !== null) throw new Error(`runner exited (${proc.exitCode}) before ${event}:\n${buffer.slice(-3000)}`)
        if (performance.now() > end) throw new Error(`no ${event} in ${timeoutMs} ms:\n${buffer.slice(-3000)}`)
        await Bun.sleep(20)
      }
    },
    async waitReady(timeoutMs = 15_000) {
      const end = performance.now() + timeoutMs
      for (;;) {
        const r = await ready()
        if (r?.status === 200) return performance.now() - startedAt
        if (proc.exitCode !== null) throw new Error(`runner exited (${proc.exitCode}) before ready:\n${buffer.slice(-3000)}`)
        if (performance.now() > end) throw new Error(`not ready in ${timeoutMs} ms (${JSON.stringify(r)}):\n${buffer.slice(-3000)}`)
        await Bun.sleep(25)
      }
    },
    ready,
    exited,
    async stop(signal = 'SIGTERM', timeoutMs = 30_000) {
      if (proc.exitCode !== null) return proc.exitCode
      proc.kill(signal)
      const timer = setTimeout(() => killHard(proc), signal === 'SIGKILL' ? 1_000 : timeoutMs)
      // Its output to the end, but not what a process it left behind may still hold open
      const drained = () => Promise.race([pumped.catch(() => {}), Bun.sleep(1_000)])
      const code = await codeOnceDead(proc, signal, async () => {
        await drained()
        return announcedExitCode(buffer)
      })
      clearTimeout(timer)
      await drained()
      return code
    },
  }
  return runner
}

/** `pid`'s state in /proc (`Z` for a zombie), or null once it is gone; `?` where there is no /proc. */
function procState(pid: number): string | null {
  return procStat(pid)?.state ?? null
}

/**
 * `pid`'s state in /proc and, for a zombie, its exit code (field 52 of `stat`, a wait status: the code, or
 * 128 + the signal that ended it). Null once the pid is gone; state `?` where there is no /proc.
 */
function procStat(pid: number): { state: string; exitCode: number | null } | null {
  if (process.platform !== 'linux') return { state: '?', exitCode: null }
  let fields: string[]
  try {
    fields = (readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1) ?? '').trim().split(' ')
  } catch {
    return null
  }
  const state = fields[0] ?? '?'
  const status = Number(fields[49])
  if (state !== 'Z' || !Number.isInteger(status)) return { state, exitCode: null }
  return { state, exitCode: (status & 0x7f) === 0 ? (status >> 8) & 0xff : 128 + (status & 0x7f) }
}

/**
 * The exit code the runner wrote in its last `runner.shutdown_step` line (every way it stops by itself says
 * one: during start, done, hung, a second signal), or null.
 */
export function announcedExitCode(output: string): number | null {
  let code: number | null = null
  for (const m of output.matchAll(/ runner\.shutdown_step \{.*"exitCode":(\d+)/g)) code = Number(m[1])
  return code
}

/** SIGKILL through Bun, and by pid while the process is still there (Bun's own kill goes through its pidfd). */
function killHard(proc: Subprocess): void {
  proc.kill('SIGKILL')
  // Not yet reaped, so the pid is still this process's
  if (proc.exitCode === null && procState(proc.pid) !== null) {
    try {
      process.kill(proc.pid, 'SIGKILL')
    } catch {}
  }
}

/**
 * The exit code of `proc` once it is dead. Bun before 1.3.14 can lose a child's exit (never reported, or its pidfd
 * failing with EBADF), and a stop then waited for ever: the process is also watched in /proc. Once it is dead and
 * Bun has still not reported it 5 s later, the code is the one /proc kept for the zombie, else the one the runner
 * announced in its log (`announced`), and 128 + the signal it was sent only when neither says (DSK-13).
 */
async function codeOnceDead(proc: Subprocess, signal: NodeJS.Signals, announced: () => Promise<number | null>): Promise<number> {
  const reported = proc.exited.catch(() => null)
  const tick = () => Bun.sleep(100).then(() => undefined)
  let zombieCode: number | null = null
  for (;;) {
    const stat = procStat(proc.pid)
    if (stat === null) break
    if (stat.state === 'Z') {
      zombieCode = stat.exitCode
      break
    }
    const code = await Promise.race([reported, tick()])
    if (typeof code === 'number') return code
  }
  const code = await Promise.race([reported, Bun.sleep(5_000).then(() => null)])
  if (typeof code === 'number') return code
  return proc.exitCode ?? zombieCode ?? await announced() ?? 128 + (constants.signals[signal] ?? constants.signals.SIGKILL)
}

/** Spawns the runner with a configuration that must fail; returns the exit code, the output and the time. */
export async function runnerMustExit(env: Record<string, string | undefined>, opts: { unprivileged?: boolean } = {}): Promise<{ code: number; output: string; ms: number }> {
  const clean: Record<string, string> = { PATH: process.env.PATH ?? '' }
  // Free ports, as spawnRunner picks: a configuration error found after the listeners open (the config folder) must
  // still exit 78 on a machine whose 9100 or 9101 is taken, by the local stack's runner for one
  if (env.NEXGILE_RPC_PORT === undefined) clean.NEXGILE_RPC_PORT = String(await freePort())
  if (env.NEXGILE_HEALTH_PORT === undefined) {
    let port = await freePort()
    while (String(port) === clean.NEXGILE_RPC_PORT) port = await freePort()
    clean.NEXGILE_HEALTH_PORT = String(port)
  }
  for (const [k, v] of Object.entries(env)) if (v !== undefined) clean[k] = v
  const cmd = opts.unprivileged ? unprivilegedBunCommand(['run', 'src/index.ts']) : [process.execPath, 'run', 'src/index.ts']
  if (!cmd) throw new Error('cannot run the runner without root here (no setpriv)')
  const started = performance.now()
  const proc = Bun.spawn(cmd, { cwd: RUNNER_DIR, env: clean, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
  const timer = setTimeout(() => proc.kill('SIGKILL'), 15_000)
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  clearTimeout(timer)
  return { code, output: `${out}\n${err}`, ms: performance.now() - started }
}

/** Ports listening on this machine (Linux `/proc/net/tcp*`): local address and port, or null elsewhere. */
export async function listeningSockets(): Promise<Array<{ address: string; port: number }> | null> {
  const out: Array<{ address: string; port: number }> = []
  for (const file of ['/proc/net/tcp', '/proc/net/tcp6']) {
    let text: string
    try {
      text = await Bun.file(file).text()
    } catch {
      if (file === '/proc/net/tcp') return null
      continue
    }
    for (const line of text.split('\n').slice(1)) {
      const cols = line.trim().split(/\s+/)
      if (cols.length < 4 || cols[3] !== '0A') continue // 0A = LISTEN
      const [addrHex, portHex] = cols[1]!.split(':')
      out.push({ address: decodeAddress(addrHex!), port: parseInt(portHex!, 16) })
    }
  }
  return out
}

function decodeAddress(hex: string): string {
  if (hex.length === 8) return [3, 2, 1, 0].map(i => parseInt(hex.slice(i * 2, i * 2 + 2), 16)).join('.')
  if (hex === '00000000000000000000000000000000') return '::'
  if (hex === '00000000000000000000000001000000') return '::1'
  return hex
}
