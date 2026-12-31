/**
 * A program of the databases (MCH-6), in a sandbox like a command's, without a network and without the workspace's secrets: a server, which
 * runs until somebody stops it, or one that does its work and ends. A server is reached at a Unix socket in a folder that it writes.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import type { Readable } from 'node:stream'
import type { CommandLauncher } from '@nexgile/shared/sandbox/command-launcher'

/** The sandbox is kept for the next start under this name. */
const SANDBOX_NAME = 'databases'
const OUTPUT_MAX = 64_000
const PROBE_MS = 15
const ENV = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: '/tmp', LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' }

/**
 * A signal to bubblewrap ends everything in it at once, so the server gets its own from a shell beside it, which reads the name of the
 * signal from the runner. When the runner is gone, bubblewrap ends both.
 */
const BESIDE = 'exec 3<&0; "$@" < /dev/null 3<&- & server=$!; { read -r signal <&3; kill "-${signal:-KILL}" "$server"; } & reader=$!; exec 3<&-; wait "$server"; code=$?; kill "$reader" 2> /dev/null; exit "$code"'

export interface ProgramRequest {
  command: string
  args: readonly string[]
  env?: Record<string, string>
  writable?: readonly string[]
  /** Files and folders that a command does not see. */
  readable?: readonly string[]
  cwd?: string
}

export class ProgramError extends Error {}

const planOf = (launch: CommandLauncher, { command, args, env, writable = [], readable = [], cwd = '/' }: ProgramRequest) => launch({
  command, args: [...args], purpose: 'engine', sessionId: SANDBOX_NAME, cwd, cwdReadOnly: true, network: 'blocked', writable: [...writable], readable: [...readable], env: { ...ENV, ...env },
})

export interface ProgramResult {
  code: number | null
  /** The last of what it printed, both streams in one. */
  output: string
  timedOut: boolean
}

export interface RunOptions {
  input?: string
  limitMs: number
  signal?: AbortSignal
  onLine?: (line: string) => void
}

/** Runs one to its end. */
export async function runProgram(launch: CommandLauncher, request: ProgramRequest, options: RunOptions): Promise<ProgramResult> {
  const plan = await planOf(launch, request)
  options.signal?.throwIfAborted()
  const child = spawn(plan.file, plan.args, { env: plan.env, stdio: ['pipe', 'pipe', 'pipe'] })
  return ended(child, options)
}

export function ended(child: ChildProcess, { input, limitMs, signal, onLine }: RunOptions): Promise<ProgramResult> {
  return new Promise((resolve, reject) => {
    let output = ''
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL') }, limitMs)
    const abort = () => child.kill('SIGKILL')
    signal?.addEventListener('abort', abort, { once: true })
    const finish = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort) }
    for (const stream of [child.stdout!, child.stderr!]) {
      createInterface({ input: stream }).on('line', (line) => {
        output = `${output}${line}\n`.slice(-OUTPUT_MAX)
        onLine?.(line)
      })
    }
    child.once('error', (error) => { finish(); reject(error) })
    child.once('close', (code) => {
      finish()
      if (signal?.aborted) reject(signal.reason)
      else resolve({ code, output, timedOut })
    })
    child.stdin!.on('error', () => undefined)
    child.stdin!.end(input ?? '')
  })
}

/** Runs one whose answer is read while it comes: `read` may stop early, which ends it. Throws with its last words when it went wrong. */
export async function streamed(launch: CommandLauncher, request: ProgramRequest, read: (output: Readable) => Promise<void>, { limitMs, signal }: Pick<RunOptions, 'limitMs' | 'signal'>): Promise<void> {
  const plan = await planOf(launch, request)
  signal?.throwIfAborted()
  const child = spawn(plan.file, plan.args, { env: plan.env, stdio: ['ignore', 'pipe', 'pipe'] })
  let last = ''
  createInterface({ input: child.stderr }).on('line', (line) => { if (line.trim()) last = line })
  const gone = new Promise<number | null>((resolve, reject) => { child.once('error', reject).once('close', resolve) })
  gone.catch(() => undefined)
  const abort = () => child.kill('SIGKILL')
  const timer = setTimeout(abort, limitMs)
  signal?.addEventListener('abort', abort, { once: true })
  try {
    await read(child.stdout)
    // Not read to its end: nobody waits for the rest
    if (!child.stdout.readableEnded) {
      abort()
      return
    }
    const code = await gone
    signal?.throwIfAborted()
    if (code !== 0) throw new ProgramError(last || `exit ${code}`)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
    if (child.exitCode === null) abort()
  }
}

export interface ServerRequest extends ProgramRequest {
  /** The file that is there once it listens. */
  socket: string
  /** Whether it answers; asked again and again until it does. An error that is thrown ends the start. */
  answers: () => Promise<boolean>
  /** What ends it with everything written. */
  stopSignal: 'INT' | 'TERM'
  limitMs: number
  onLine: (line: string) => void
}

export class ServerProgram {
  private isStopping = false
  /** Resolves with the reason once it is gone. */
  readonly gone: Promise<string>

  private constructor(private readonly child: ChildProcess, private readonly request: ServerRequest) {
    let last = ''
    for (const stream of [child.stdout!, child.stderr!]) {
      createInterface({ input: stream }).on('line', (line) => {
        if (line.trim()) last = line
        request.onLine(line)
      })
    }
    child.stdin!.on('error', () => undefined)
    this.gone = new Promise((resolve) => {
      child.once('error', error => resolve(error.message))
      child.once('close', (code, signal) => resolve(last || (signal ? `it was ended by ${signal}` : `exit ${code}`)))
    })
  }

  /** Resolves when it answers. */
  static async start(launch: CommandLauncher, request: ServerRequest): Promise<ServerProgram> {
    const plan = await planOf(launch, { ...request, command: '/bin/sh', args: ['-c', BESIDE, 'server', request.command, ...request.args] })
    const server = new ServerProgram(spawn(plan.file, plan.args, { env: plan.env, stdio: ['pipe', 'pipe', 'pipe'] }), request)
    let why: string | null = null
    void server.gone.then((reason) => { why = reason })
    const until = Date.now() + request.limitMs
    try {
      for (;;) {
        if (why !== null) throw new ProgramError(why)
        if (existsSync(request.socket) && await request.answers()) return server
        if (Date.now() > until) throw new ProgramError('It did not start in time.')
        await new Promise(resolve => setTimeout(resolve, PROBE_MS))
      }
    } catch (error) {
      await server.kill()
      throw error
    }
  }

  /** It ended by itself. */
  onCrash(listener: (why: string) => void): void {
    void this.gone.then((why) => { if (!this.isStopping) listener(why) })
  }

  async stop(limitMs = 10_000): Promise<void> {
    if (!this.isStopping) {
      this.isStopping = true
      this.child.stdin!.write(`${this.request.stopSignal}\n`)
    }
    const timer = setTimeout(() => this.child.kill('SIGKILL'), limitMs)
    await this.gone
    clearTimeout(timer)
  }

  /** At once: for data that goes anyway. */
  async kill(): Promise<void> {
    this.isStopping = true
    this.child.kill('SIGKILL')
    await this.gone
  }
}
