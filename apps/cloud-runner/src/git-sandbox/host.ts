/**
 * RUN-21: the runner's Git sandbox in a process of its own (started by `start.ts`, one per runner).
 *
 * The runner's own code also runs Git synchronously (`spawnSync` and `execFileSync`: the developer context of each
 * turn, auto mode, the security scan, a thread's cleanup). A synchronous spawn stops the runner's event loop until Git
 * exits, so a plan socket served by that loop could never answer: every such call would wait 30 s and fail. Here the
 * plan socket, the Git launcher and its egress proxy run in this process, which never waits on the runner.
 *
 * The protocol, one JSON object per line:
 * - stdin: the first line is the `GitSandboxHostConfig`; the end of stdin (the runner stopped or died) stops this
 *   process, so it never outlives the runner.
 * - stdout: `{ t: 'ready' }` once the socket answers and the shim is written, then `{ t: 'call' }` and `{ t: 'launch' }`
 *   for the runner's metrics and log, or `{ t: 'failed', reason }` before exiting 1. Nothing else is written there.
 *
 * It holds no runner secret: its environment is the runner's without the dropped keys (`hostEnvironment`), and it is
 * made non-dumpable like the runner.
 */
import { sensitivePaths } from '@nexgile/shared/sandbox'
import { makeProcessNonDumpable } from '../harden-process.ts'
import { createSandboxLauncher, runnerHiddenPaths, type LaunchOutcome, type RunnerSandboxPaths } from '../sandbox-launcher.ts'
import type { GitPlanContext } from './plan.ts'
import { startGitSandbox, type GitCallOutcome } from './server.ts'
import { gitSandboxSettings } from './settings.ts'

export interface GitSandboxHostConfig {
  v: 1
  /** The Git sandbox folder (the client, the socket and, unless `binDir` is another folder, `bin/git`). */
  dir: string
  /** The shim's folder: `<dir>/bin`, or the image's (`preinstalledShimDir`). */
  binDir: string
  realGit: string
  /** The Bun the shim starts its client with. */
  runtime: string
  paths: RunnerSandboxPaths
  /** RUN-09's `limit-run` prefix. */
  limitRun: string[]
  /** Variables never passed to a Git command. */
  dropped: string[]
  /** Where thread worktrees live (`<config>/worktrees`). */
  worktreeRoots: string[]
  /** Stop when this process cannot be made non-dumpable (the runner's `platform` mode). */
  requireNonDumpable: boolean
}

export type GitSandboxHostMessage =
  | { t: 'ready' }
  | { t: 'call'; outcome: GitCallOutcome }
  | { t: 'launch'; outcome: LaunchOutcome }
  | { t: 'failed'; reason: string }

/** Starts the socket and the launcher for `config`; `send` gets each message for the runner. */
export async function runGitSandboxHost(
  config: GitSandboxHostConfig,
  send: (message: GitSandboxHostMessage) => void,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ stop(): Promise<void> }> {
  const binDir = config.binDir
  const launcher = createSandboxLauncher({
    paths: config.paths,
    env: { dropped: new Set(config.dropped), workspaceSecrets: () => ({}), pathDropped: () => [binDir] },
    limitRun: () => config.limitRun,
    loadSettings: () => gitSandboxSettings(env),
    idPrefix: 'git',
    runnersOwn: true,
    systems: false,
    onLaunch: outcome => send({ t: 'launch', outcome }),
  })
  const hidden = [...new Set([...runnerHiddenPaths(config.paths), ...sensitivePaths(config.paths.homeDir, 'linux', config.paths.configDir), config.dir])]
  const context: GitPlanContext = { hidden, worktreeRoots: config.worktreeRoots, ...(config.paths.sessionGitDir ? { sessionGitDir: config.paths.sessionGitDir } : {}) }
  try {
    const sandbox = await startGitSandbox({
      dir: config.dir,
      ...(binDir !== `${config.dir}/bin` ? { binDir } : {}),
      runtime: config.runtime,
      realGit: config.realGit,
      launch: launcher.launch,
      context: () => context,
      onCall: outcome => send({ t: 'call', outcome }),
    })
    return {
      async stop() {
        await sandbox.close()
        await launcher.dispose()
      },
    }
  } catch (error) {
    await launcher.dispose()
    throw error
  }
}

/** Reads the first line of stdin and leaves the stream flowing, so its end is seen. */
function firstLine(stream: NodeJS.ReadableStream): Promise<string> {
  return new Promise((resolve, reject) => {
    let text = ''
    let done = false
    const onData = (chunk: Buffer | string) => {
      if (done) return
      text += chunk.toString()
      const newline = text.indexOf('\n')
      if (newline >= 0) {
        done = true
        resolve(text.slice(0, newline))
      } else if (text.length > 1024 * 1024) {
        done = true
        reject(new Error('the configuration is too large'))
      }
    }
    stream.on('data', onData)
    stream.once('end', () => {
      if (!done) reject(new Error('no configuration on stdin'))
    })
  })
}

if (import.meta.main) {
  const send = (message: GitSandboxHostMessage) => {
    process.stdout.write(`${JSON.stringify(message)}\n`)
  }
  const failed = (error: unknown): never => {
    send({ t: 'failed', reason: error instanceof Error ? error.message : String(error) })
    process.exit(1)
  }
  try {
    const hardened = makeProcessNonDumpable()
    const config = JSON.parse(await firstLine(process.stdin)) as GitSandboxHostConfig
    if (config?.v !== 1) failed(new Error('unknown configuration version'))
    if (!hardened.ok && config.requireNonDumpable) failed(new Error(`the Git sandbox process cannot be made non-dumpable: ${hardened.reason}`))
    const host = await runGitSandboxHost(config, send)
    let stopping = false
    const stop = async () => {
      if (stopping) return
      stopping = true
      await host.stop().catch(() => undefined)
      process.exit(0)
    }
    process.stdin.on('end', () => void stop())
    process.stdin.on('close', () => void stop())
    for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, () => void stop())
    send({ t: 'ready' })
  } catch (error) {
    failed(error)
  }
}
