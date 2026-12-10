/**
 * RUN-21: the runner's own Git runs in bubblewrap. A checkout's `.git/config` is writable from RUN-16's sandbox
 * (commands need it: `git push -u`, `git checkout -b`, `git config`), so a command could set `core.fsmonitor`, a
 * filter driver, `core.sshCommand` or a hook there; when the runner's own Git (RUN-03's clones and fetches, the
 * status and diff the web app shows, commits, pushes, worktrees, `gh`'s own Git) later ran in that checkout, they
 * would run as the runner's user, outside bubblewrap. Now every `git` the runner's processes start goes through
 * RUN-16's launcher (`purpose: 'other'`), as the owner decided on #474:
 *
 *   runner, Pi subprocess, gh, PTY host ──git──▶ <git-sandbox>/bin/git (first on PATH; shim.ts)
 *     ──{argv, cwd, env}──▶ plan socket <git-sandbox>/plan.sock (this file) ──planGitCall (plan.ts) + launcher
 *     ◀──{file, args, env}── limit-run … bwrap … -- /usr/bin/git <argv>
 *
 * The plan socket: mode 0600 in a 0700 folder that every command's sandbox hides (`/run/nexgile` or `~/.nexgile`).
 * One JSON line in (`{ v: 1, argv, cwd, env }`, at most 4 MiB, read within 5 s), one JSON line back:
 * `{ mode: 'sandbox', file, args, env }`, `{ mode: 'direct' }` (`git --version` and the like, which read no
 * repository) or `{ mode: 'refused', message }` (no sandbox: the command must not run). A request it cannot read
 * gets `{ error: 'bad_request' }`. At most 64 connections at once.
 *
 * The command's environment is the caller's without any `NEXGILE_RUNNER_*` variable, AI credential or GitHub token
 * (the launcher's rules), without the workspace's secrets, and without this folder on `PATH`. The runner's
 * credentials reach Git only as RUN-03 already gives them: the credential helper asks the credential socket, which
 * the launcher binds into the sandbox, for a short-lived token. No credential file is bound in.
 */
import { chmodSync, existsSync, lstatSync, mkdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { join } from 'node:path'
import { z } from 'zod'
import type { CommandLauncher } from '@nexgile/shared/sandbox/command-launcher'
import { planGitCall, type GitCallPlan, type GitPlanContext } from './plan.ts'
import { clientSource, shimScript } from './shim.ts'

export const MAX_PLAN_REQUEST_BYTES = 4 * 1024 * 1024
export const PLAN_READ_TIMEOUT_MS = 5_000
/** Calls being planned at once; more are refused (the client fails closed). */
export const MAX_PLAN_CONNECTIONS = 256
/** How long an answered connection may stay open before the runner closes it. */
export const ANSWERED_LINGER_MS = 5_000
/** The socket's file name in the Git sandbox folder (short: a Unix socket path has about 100 bytes). */
export const PLAN_SOCKET_NAME = 'plan.sock'

const requestSchema = z.object({
  v: z.literal(1),
  argv: z.array(z.string()).max(100_000),
  cwd: z.string().min(1).refine(value => value.startsWith('/'), 'cwd must be absolute'),
  env: z.record(z.string(), z.string()),
})

export type GitCallOutcome =
  | { result: 'sandboxed'; subcommand: string; network: 'limited' | 'blocked'; planMs: number }
  | { result: 'direct'; subcommand: string; planMs: number }
  | { result: 'refused'; subcommand: string; reason: string }
  | { result: 'bad_request'; reason: string }

export interface GitSandboxOptions {
  /** The folder for `bin/git`, the client and the socket: hidden from every command, created 0700. */
  dir: string
  /**
   * A shim folder that already holds this folder's shim (the image's, `preinstalledShimDir`): nothing is written
   * there. Default: the runner writes `<dir>/bin/git`.
   */
  binDir?: string
  /** The runtime the client runs on (the runner's Bun). */
  runtime: string
  /** The real Git, an absolute path. */
  realGit: string
  /** RUN-16's launcher for the runner's Git (`createSandboxLauncher` with the egress limit's settings). */
  launch: CommandLauncher
  /** The hidden paths and worktree roots (`plan.ts`), read on every call. */
  context: () => GitPlanContext
  /** Counts each call (`runner_git_calls_total`) and logs refusals. */
  onCall?: (outcome: GitCallOutcome) => void
  maxRequestBytes?: number
  readTimeoutMs?: number
  maxConnections?: number
}

export interface GitSandbox {
  /** Put first on `PATH`. */
  binDir: string
  socketPath: string
  /** Stops answering: a `git` started after this fails closed. */
  close(): Promise<void>
}

/** What the launcher needs for one plan. */
export function launchRequestFor(plan: Extract<GitCallPlan, { mode: 'sandbox' }>, call: { argv: string[]; cwd: string; env: Record<string, string> }, realGit: string) {
  return {
    command: realGit,
    args: call.argv,
    cwd: call.cwd,
    env: call.env,
    purpose: 'other' as const,
    sessionId: 'git',
    cwdReadOnly: true,
    writable: plan.writable,
    readable: plan.readable,
    ...(plan.network === 'blocked' ? { network: 'blocked' as const } : {}),
  }
}

/** Starts the plan socket and writes the shim. */
export async function startGitSandbox(opts: GitSandboxOptions): Promise<GitSandbox> {
  const maxBytes = opts.maxRequestBytes ?? MAX_PLAN_REQUEST_BYTES
  const timeoutMs = opts.readTimeoutMs ?? PLAN_READ_TIMEOUT_MS
  const maxConnections = opts.maxConnections ?? MAX_PLAN_CONNECTIONS
  mkdirSync(opts.dir, { recursive: true, mode: 0o700 })
  chmodSync(opts.dir, 0o700)
  const binDir = opts.binDir ?? join(opts.dir, 'bin')
  if (!opts.binDir) mkdirSync(binDir, { recursive: true, mode: 0o700 })
  const socketPath = join(opts.dir, PLAN_SOCKET_NAME)
  removeStaleSocket(socketPath)
  writeExecutable(join(opts.dir, 'git-client.mjs'), clientSource({ socketPath, realGit: opts.realGit }))

  const answer = async (line: string): Promise<Record<string, unknown>> => {
    let raw: unknown
    try {
      raw = JSON.parse(line)
    } catch {
      opts.onCall?.({ result: 'bad_request', reason: 'not_json' })
      return { error: 'bad_request' }
    }
    const parsed = requestSchema.safeParse(raw)
    if (!parsed.success) {
      opts.onCall?.({ result: 'bad_request', reason: 'shape' })
      return { error: 'bad_request' }
    }
    const call = parsed.data
    const started = performance.now()
    const plan = planGitCall(call, opts.context())
    if (plan.mode === 'direct') {
      opts.onCall?.({ result: 'direct', subcommand: plan.subcommand, planMs: performance.now() - started })
      return { mode: 'direct' }
    }
    try {
      const launched = await opts.launch(launchRequestFor(plan, call, opts.realGit))
      opts.onCall?.({ result: 'sandboxed', subcommand: plan.subcommand, network: plan.network, planMs: performance.now() - started })
      return { mode: 'sandbox', file: launched.file, args: launched.args, env: launched.env }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      opts.onCall?.({ result: 'refused', subcommand: plan.subcommand, reason })
      return { mode: 'refused', message: `the cloud runner runs Git only in its sandbox, which is not available: ${reason}` }
    }
  }

  let open = 0
  const onConnection = (socket: Socket) => {
    open++
    let released = false
    const release = () => {
      if (released) return
      released = true
      open--
    }
    let done = false
    let handling = false
    let chunks: Buffer[] = []
    let size = 0
    let linger: ReturnType<typeof setTimeout> | undefined
    const finish = (value: Record<string, unknown>) => {
      if (done) return
      done = true
      clearTimeout(timer)
      // The cap counts calls being planned: a client keeps its end open while its Git runs
      release()
      socket.end(`${JSON.stringify(value)}\n`)
      linger = setTimeout(() => socket.destroy(), ANSWERED_LINGER_MS)
      linger.unref?.()
    }
    const refuse = (reason: string) => {
      opts.onCall?.({ result: 'bad_request', reason })
      finish({ error: 'bad_request' })
    }
    socket.on('close', () => { release(); clearTimeout(linger) })
    socket.on('error', release)
    const timer = setTimeout(() => refuse('timeout'), timeoutMs)
    if (open > maxConnections) {
      setImmediate(() => refuse('too_many_connections'))
      return
    }
    // No socket.pause() while answering: a paused socket never reads the client's end, so 'close' never came and
    // every answered call kept its place under the cap (the 64th call was refused)
    const handle = (line: string) => {
      if (done || handling) return
      handling = true
      clearTimeout(timer)
      void answer(line).then(finish, () => finish({ error: 'bad_request' }))
    }
    socket.on('data', (chunk: Buffer) => {
      if (done || handling) return
      const newline = chunk.indexOf(0x0a)
      if (newline >= 0) {
        if (size + newline > maxBytes) return refuse('too_large')
        chunks.push(chunk.subarray(0, newline))
        const line = Buffer.concat(chunks).toString('utf8')
        chunks = []
        return handle(line)
      }
      size += chunk.length
      if (size > maxBytes) return refuse('too_large')
      chunks.push(chunk)
    })
    socket.on('end', () => {
      if (done || handling) return
      if (size === 0) return refuse('empty')
      handle(Buffer.concat(chunks).toString('utf8'))
    })
  }

  const server: Server = createServer({ allowHalfOpen: true }, onConnection)
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(socketPath, () => {
      server.off('error', reject)
      resolve()
    })
  })
  chmodSync(socketPath, 0o600)
  // The shim last: a `git` that finds it finds a socket that answers
  if (!opts.binDir) writeExecutable(join(binDir, 'git'), shimScript({ dir: opts.dir, runtime: opts.runtime }))

  return {
    binDir,
    socketPath,
    close: () => new Promise<void>(resolve => {
      const timer = setTimeout(resolve, 200)
      server.close(() => { clearTimeout(timer); resolve() })
      try { unlinkSync(socketPath) } catch { /* already gone */ }
    }),
  }
}

/** Replaces `path` (left read-only by an earlier start) with `text`, readable and runnable by the runner alone. */
function writeExecutable(path: string, text: string): void {
  rmSync(path, { force: true })
  writeFileSync(path, text, { mode: 0o500 })
  chmodSync(path, 0o500)
}

/** A socket left by a runner that was killed; anything else at that path is not touched. */
function removeStaleSocket(path: string): void {
  let stat
  try {
    stat = lstatSync(path)
  } catch {
    return
  }
  if (!stat.isSocket()) throw new Error(`the Git sandbox's socket path ${path} exists and is not a socket`)
  unlinkSync(path)
}

/** Removes a Git sandbox folder a test made. */
export function removeGitSandboxDir(dir: string): void {
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true })
}
