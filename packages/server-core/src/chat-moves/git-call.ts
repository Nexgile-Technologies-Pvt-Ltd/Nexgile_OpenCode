/**
 * Git for a chat that moves (CLI-5): whole output as bytes, input, and streams, since a name can hold anything but a zero
 * and a pack is no text. Nothing here writes into the person's repository: no index is refreshed on disk, no hook runs, and
 * nobody is asked for a password.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { devNull } from 'node:os'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'

const TIMEOUT_MS = 120_000
/** Enough for the list of a very large folder; more is an error, never half an answer. */
const OUTPUT_BYTES = 256 * 1024 * 1024

export class MoveGitError extends Error {
  constructor(message: string, readonly args: readonly string[]) {
    super(message)
    this.name = 'MoveGitError'
  }
}

export interface GitCall {
  env?: Record<string, string>
  input?: Buffer | string | Readable
  timeoutMs?: number
  signal?: AbortSignal
  /** Hears the number of the program as soon as it runs. */
  started?: (pid: number) => void
}

/** What a variable of the process around us would change: another repository, another index, another language. */
const OWN_VARIABLES = /^GIT_(?:DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|COMMON_DIR|NAMESPACE|PREFIX|CEILING_DIRECTORIES|EXTERNAL_DIFF|DIFF_OPTS|PAGER|EDITOR|CONFIG_PARAMETERS|TRACE.*)$/

export function gitEnv(more: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [name, value] of Object.entries(process.env)) if (!OWN_VARIABLES.test(name.toUpperCase())) env[name] = value
  return { ...env, LC_ALL: 'C', LANGUAGE: 'C', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', ...more }
}

/** In front of every command: no file-system watcher is started, long names of Windows work, and no hook runs. */
const ALWAYS = ['-c', 'core.fsmonitor=false', '-c', 'core.longpaths=true', '-c', `core.hooksPath=${devNull}`, '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', '-c', 'advice.detachedHead=false']

function start(dir: string, args: readonly string[], call: GitCall): ChildProcessWithoutNullStreams {
  return spawn(programOnPath('git'), [...ALWAYS, ...args], { cwd: dir, env: gitEnv(call.env), windowsHide: true, signal: call.signal })
}

/** The lines in which Git says what is wrong, without what it says on the way. */
function reasonOf(stderr: string, args: readonly string[]): string {
  const lines = stderr.split('\n').map(line => line.trim()).filter(Boolean)
  const wrong = lines.filter(line => /^(fatal|error):/i.test(line)).map(line => line.replace(/^(fatal|error):\s*/i, ''))
  return (wrong.length ? wrong : lines).slice(0, 5).join('\n') || `git ${args[0]} failed`
}

export interface GitRunning {
  output: Readable
  /** Rejects when Git fails, so it is awaited after the output was read. */
  done: Promise<void>
}

/** Git with its output as a stream. */
export function gitStream(dir: string, args: readonly string[], call: GitCall = {}): GitRunning {
  const child = start(dir, args, call)
  if (child.pid !== undefined) call.started?.(child.pid)
  let stderr = ''
  child.stderr.setEncoding('utf8').on('data', (text: string) => { if (stderr.length < 64_000) stderr += text })
  const timer = setTimeout(() => child.kill('SIGKILL'), call.timeoutMs ?? TIMEOUT_MS)
  const done = new Promise<void>((resolve, reject) => {
    child.on('error', error => {
      clearTimeout(timer)
      reject((error as NodeJS.ErrnoException).code === 'ENOENT' ? new MoveGitError('Git is not installed.', args) : error)
    })
    child.on('close', code => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new MoveGitError(reasonOf(stderr, args), args))
    })
  })
  // Whoever reads the output first sees the failure at `done`
  done.catch(() => {})
  if (call.input !== undefined && typeof call.input !== 'string' && !Buffer.isBuffer(call.input)) {
    pipeline(call.input, child.stdin).catch(() => child.kill('SIGKILL'))
  } else {
    child.stdin.on('error', () => {})
    child.stdin.end(call.input ?? '')
  }
  return { output: child.stdout, done }
}

/** Git's whole output. Throws `MoveGitError` with Git's own reason. */
export async function git(dir: string, args: readonly string[], call: GitCall = {}): Promise<Buffer> {
  const { output, done } = gitStream(dir, args, call)
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of output) {
    bytes += (chunk as Buffer).length
    if (bytes > OUTPUT_BYTES) throw new MoveGitError('Git says more than this can read.', args)
    chunks.push(chunk as Buffer)
  }
  await done
  return Buffer.concat(chunks)
}

/** Git's answer in one line, or null when it fails or says nothing. */
export async function gitLine(dir: string, args: readonly string[], call: GitCall = {}): Promise<string | null> {
  try {
    return (await git(dir, args, call)).toString('utf8').trim() || null
  } catch (error) {
    if (error instanceof MoveGitError) return null
    throw error
  }
}

/** Whether Git says yes (its exit code). */
export async function gitSays(dir: string, args: readonly string[], call: GitCall = {}): Promise<boolean> {
  try {
    await git(dir, args, call)
    return true
  } catch (error) {
    if (error instanceof MoveGitError) return false
    throw error
  }
}

/** The parts of an output that a zero ends. */
export function zeroEnded(output: Buffer): Buffer[] {
  const parts: Buffer[] = []
  for (let from = 0; from < output.length;) {
    const to = output.indexOf(0, from)
    if (to === -1) {
      parts.push(output.subarray(from))
      break
    }
    parts.push(output.subarray(from, to))
    from = to + 1
  }
  return parts
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

/** A name of a file as text, or null when it is none: such a file can not be named in a message, and stays. */
export function nameOf(bytes: Buffer): string | null {
  try {
    return utf8.decode(bytes)
  } catch {
    return null
  }
}
