/**
 * RUN-21 at the runner's start (`index.ts`, right before RUN-03's Git access, so the first clones and fetches
 * already run sandboxed): the Git sandbox process (`host.ts`: the plan socket and the Git launcher), the shim first on
 * `PATH`, and the readiness check `git_sandbox`. Only with the forced sandbox (`NEXGILE_SANDBOX_REQUIRED=1`); elsewhere
 * Git runs as on a desktop.
 *
 * The sandbox process is restarted when it dies (1 s, 2 s, 4 s … at most 30 s apart); meanwhile every Git call fails
 * closed (no socket) and `ready()` is false.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { chmodSync, mkdirSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { createInterface } from 'node:readline'
import { bunStartFlags } from '@nexgile/shared/utils/bun-start-flags'
import type { RunnerConfig } from '../config.ts'
import { pathWithout, sessionGitDirOf, type LaunchOutcome, type RunnerSandboxPaths } from '../sandbox-launcher.ts'
import type { GitSandboxHostConfig, GitSandboxHostMessage } from './host.ts'
import { PLAN_SOCKET_NAME, type GitCallOutcome } from './server.ts'
import { SHIM_PROBE_FLAG } from './shim.ts'
import { findRealGit, gitSandboxDir, preinstalledShimDir } from './settings.ts'

export { findRealGit, gitSandboxDir, gitSandboxSettings, IMAGE_SHIM_DIR, preinstalledShimDir, RUN_GIT_SANDBOX_DIR } from './settings.ts'

const HOST_ENTRY = join(import.meta.dir, 'host.ts')
/** How long the sandbox process may take to answer `ready`. */
export const HOST_START_TIMEOUT_MS = 20_000
const RESTART_MAX_MS = 30_000

export interface RunnerGitSandbox {
  /** The shim's folder, taken out of every launched command's `PATH`. */
  binDir: string
  socketPath: string
  /** False while the sandbox process is down (Git fails closed then). */
  ready(): boolean
  /** The sandbox process's id, while it runs. */
  pid(): number | undefined
  stop(): Promise<void>
}

export interface StartRunnerGitSandboxOptions {
  cfg: Pick<RunnerConfig, 'dataDir' | 'configDir' | 'homeDir' | 'workspaceRoot'>
  /** The credential socket RUN-03 will listen on (bound into each sandbox once it exists). */
  gitCredentialSocket?: string
  /** The one of the runner's own Git, where RUN-03 listens on both. */
  ownGitSocket?: string
  /** The runner's token files: hidden from every Git command. */
  tokenFiles: string[]
  /** RUN-09's `limit-run` prefix. */
  limitRun: () => readonly string[]
  /** GitHub tokens and AI credentials: never in a Git command's environment, nor in the sandbox process's. */
  dropped: ReadonlySet<string>
  onLaunch?: (outcome: LaunchOutcome) => void
  onCall?: (outcome: GitCallOutcome) => void
  /** The sandbox process ended other than by `stop()`; it is started again after `restartInMs`. */
  onExit?: (info: { code: number | null; signal: NodeJS.Signals | null; restartInMs: number }) => void
  env?: NodeJS.ProcessEnv
  /** Default: `gitSandboxDir(cfg.homeDir)`. */
  dir?: string
  /** Default: this process's runtime. */
  runtime?: string
  /** Where a shim written at build time may be (default `IMAGE_SHIM_DIR`): used when it matches `dir` and `runtime`. */
  imageShimDir?: string
  /** The runner's `platform` mode: the sandbox process must be non-dumpable too. */
  requireNonDumpable?: boolean
}

/** The sandbox process's environment: the runner's, without the dropped keys and the shim's folder on `PATH`. */
export function hostEnvironment(env: NodeJS.ProcessEnv, dropped: ReadonlySet<string>, binDir: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) {
    if (typeof value === 'string' && !dropped.has(name)) out[name] = value
  }
  // Its own Git calls (none today) would otherwise reach its own socket
  out.PATH = pathWithout(out.PATH ?? '', [binDir])
  return out
}

export async function startRunnerGitSandbox(opts: StartRunnerGitSandboxOptions): Promise<RunnerGitSandbox> {
  const env = opts.env ?? process.env
  const dir = opts.dir ?? gitSandboxDir(opts.cfg.homeDir)
  const runtime = opts.runtime ?? process.execPath
  const binDir = preinstalledShimDir(dir, runtime, opts.imageShimDir) ?? join(dir, 'bin')
  const socketPath = join(dir, PLAN_SOCKET_NAME)
  const realGit = findRealGit(env.PATH, [binDir, join(dir, 'bin')])
  if (!realGit) throw new Error('git is not on PATH, so the runner\'s Git cannot run')
  const paths: RunnerSandboxPaths = {
    dataDir: opts.cfg.dataDir,
    configDir: opts.cfg.configDir,
    homeDir: opts.cfg.homeDir,
    workspaceRoot: opts.cfg.workspaceRoot,
    ...(opts.gitCredentialSocket ? { gitCredentialSocket: opts.gitCredentialSocket, sessionGitDir: sessionGitDirOf(opts.gitCredentialSocket) } : {}),
    ...(opts.ownGitSocket ? { ownGitSocket: opts.ownGitSocket } : {}),
    tokenFiles: opts.tokenFiles,
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  chmodSync(dir, 0o700)
  const config = (): GitSandboxHostConfig => ({
    v: 1,
    dir,
    binDir,
    realGit,
    runtime,
    paths,
    limitRun: [...opts.limitRun()],
    dropped: [...opts.dropped],
    worktreeRoots: [join(opts.cfg.configDir, 'worktrees')],
    requireNonDumpable: opts.requireNonDumpable ?? false,
  })
  const hostEnv = hostEnvironment(env, opts.dropped, binDir)

  let child: ChildProcess | null = null
  let isReady = false
  let stopping = false
  let failures = 0
  let restartTimer: ReturnType<typeof setTimeout> | undefined
  let healthyTimer: ReturnType<typeof setTimeout> | undefined

  const startHost = () => new Promise<void>((resolve, reject) => {
    let settled = false
    let failure: string | undefined
    const proc = spawn(runtime, [...bunStartFlags(runtime), HOST_ENTRY], { cwd: dir, env: hostEnv, stdio: ['pipe', 'pipe', 'pipe'] })
    child = proc
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      proc.kill('SIGKILL')
      reject(new Error(`the Git sandbox process did not start within ${HOST_START_TIMEOUT_MS / 1000} s`))
    }, HOST_START_TIMEOUT_MS)
    proc.stdin!.on('error', () => undefined)
    proc.stdin!.write(`${JSON.stringify(config())}\n`)
    createInterface({ input: proc.stdout! }).on('line', (line) => {
      let message: GitSandboxHostMessage
      try {
        message = JSON.parse(line) as GitSandboxHostMessage
      } catch {
        return
      }
      if (message.t === 'ready') {
        isReady = true
        if (!settled) {
          settled = true
          clearTimeout(timer)
          resolve()
        }
        // A process that stays up a minute resets the restart delay
        healthyTimer = setTimeout(() => { failures = 0 }, 60_000)
        healthyTimer.unref?.()
      } else if (message.t === 'call') opts.onCall?.(message.outcome)
      else if (message.t === 'launch') opts.onLaunch?.(message.outcome)
      else if (message.t === 'failed') failure = message.reason
    })
    // Through this process's own stderr, which the runner's logger turns into its JSON lines (one schema, OPS-04)
    createInterface({ input: proc.stderr! }).on('line', (line) => {
      if (line.trim()) process.stderr.write(`[git-sandbox] ${line.slice(0, 2_000)}\n`)
    })
    proc.on('error', (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(error)
    })
    proc.on('exit', (code, signal) => {
      isReady = false
      clearTimeout(healthyTimer)
      if (child === proc) child = null
      if (!settled) {
        settled = true
        clearTimeout(timer)
        reject(new Error(failure ?? `the Git sandbox process exited before it was ready (${signal ?? code})`))
        return
      }
      if (stopping) return
      const restartInMs = Math.min(RESTART_MAX_MS, 1_000 * 2 ** failures)
      failures++
      opts.onExit?.({ code, signal, restartInMs })
      restartTimer = setTimeout(() => {
        if (stopping) return
        startHost().catch(() => undefined)
      }, restartInMs)
      restartTimer.unref?.()
    })
  })

  await startHost()
  // Every process the runner starts from now on finds the shim first
  env.PATH = [binDir, ...pathWithout(env.PATH ?? '', [binDir]).split(delimiter).filter(Boolean)].join(delimiter)
  return {
    binDir,
    socketPath,
    ready: () => isReady,
    pid: () => child?.pid,
    async stop() {
      stopping = true
      clearTimeout(restartTimer)
      clearTimeout(healthyTimer)
      const proc = child
      if (!proc || proc.exitCode !== null || proc.signalCode !== null) return
      const exited = new Promise<void>(resolve => proc.once('exit', () => resolve()))
      proc.stdin?.end()
      const killTimer = setTimeout(() => proc.kill('SIGKILL'), 3_000)
      await exited
      clearTimeout(killTimer)
    },
  }
}

export type SyncGitProbe = { ok: true } | { ok: false; found: 'another_git' | 'another_shim' | 'nothing' }

/**
 * Whether a synchronous spawn of `git` from this process (as `spawnSync('git', …)` and `Bun.spawnSync(['git', …])`
 * run it, with no `env` given) reaches the shim of `socketPath`. Bun 1.3.10 looks such a command up in the `PATH` the
 * process started with, not in `process.env.PATH`, so a shim put on `PATH` at start is not seen there: the runner
 * must be started with the shim's folder first on `PATH` (the image's `ENV PATH` does it).
 */
export function probeSyncGit(socketPath: string): SyncGitProbe {
  const results = [
    spawnSync('git', [SHIM_PROBE_FLAG], { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'] }),
    (() => {
      try {
        const run = Bun.spawnSync(['git', SHIM_PROBE_FLAG], { stdin: 'ignore', stdout: 'pipe', stderr: 'ignore' })
        return { status: run.exitCode, stdout: run.stdout.toString(), error: undefined as Error | undefined }
      } catch (error) {
        return { status: null, stdout: '', error: error instanceof Error ? error : new Error(String(error)) }
      }
    })(),
  ]
  for (const result of results) {
    if (result.error) return { ok: false, found: 'nothing' }
    if (result.status !== 0) return { ok: false, found: 'another_git' }
    if (result.stdout.trim() !== socketPath) return { ok: false, found: 'another_shim' }
  }
  return { ok: true }
}
