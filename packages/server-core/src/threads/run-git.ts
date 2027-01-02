/** Git for the folders of threads: without a shell, never asking anybody for a password, and with its own words when it fails. */
import { execFile, spawn } from 'node:child_process'
import { closeSync, openSync } from '@nexgile/shared/utils/guarded-fs'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'
import { gitReason } from '../services/coding-repos/worktree'
import { PLAIN_NAMES } from '../services/git'

const GIT_TIMEOUT_MS = 30_000

export interface GitRun {
  ok: boolean
  code: number | null
  stdout: string
  stderr: string
}

export function git(dir: string, args: string[], options: { timeoutMs?: number; env?: Record<string, string>; input?: string; maxBytes?: number } = {}): Promise<GitRun> {
  return new Promise((done) => {
    const child = execFile(
      programOnPath('git'),
      [...PLAIN_NAMES, '-C', dir, ...args],
      {
        timeout: options.timeoutMs ?? GIT_TIMEOUT_MS,
        maxBuffer: options.maxBytes ?? 16 * 1024 * 1024,
        windowsHide: true,
        env: { ...process.env, ...options.env, GIT_TERMINAL_PROMPT: '0' },
      },
      (error, stdout, stderr) => {
        const code = error && typeof (error as NodeJS.ErrnoException & { code?: unknown }).code === 'number'
          ? (error as unknown as { code: number }).code
          : error ? null : 0
        done({ ok: !error, code, stdout: String(stdout), stderr: String(stderr).trim() || (error ? error.message : '') })
      },
    )
    if (options.input === undefined) return
    // A git that ended before it read everything says why itself
    child.stdin?.on('error', () => undefined)
    child.stdin?.end(options.input)
  })
}

/**
 * Runs git with its output going to `file` as it comes: byte for byte (a patch holds whatever the source files hold) and
 * without a limit. Not git's own `--output`: in the cloud each call runs in a sandbox where that path is read-only.
 */
export function gitToFile(dir: string, args: string[], file: string, options: { timeoutMs?: number } = {}): Promise<Omit<GitRun, 'stdout'>> {
  return gitWithFile(dir, args, openSync(file, 'w', 0o600), 'out', options)
}

/** Runs git with `file` as what it reads from its standard input, for the same reason: in its sandbox there is no such path. */
export function gitFromFile(dir: string, args: string[], file: string, options: { timeoutMs?: number; env?: Record<string, string> } = {}): Promise<Omit<GitRun, 'stdout'>> {
  return gitWithFile(dir, args, openSync(file, 'r'), 'in', options)
}

function gitWithFile(dir: string, args: string[], fd: number, way: 'in' | 'out', options: { timeoutMs?: number; env?: Record<string, string> }): Promise<Omit<GitRun, 'stdout'>> {
  return new Promise((done) => {
    const child = spawn(programOnPath('git'), ['-C', dir, ...args], {
      stdio: way === 'in' ? [fd, 'ignore', 'pipe'] : ['ignore', fd, 'pipe'],
      timeout: options.timeoutMs ?? GIT_TIMEOUT_MS,
      windowsHide: true,
      env: { ...process.env, ...options.env, GIT_TERMINAL_PROMPT: '0' },
    })
    let stderr = ''
    let ended = false
    const finish = (code: number | null, problem = '') => {
      if (ended) return
      ended = true
      closeSync(fd)
      done({ ok: code === 0, code, stderr: stderr.trim() || problem })
    }
    child.stderr?.setEncoding('utf8').on('data', (text: string) => { if (stderr.length < 64 * 1024) stderr += text })
    child.on('error', error => finish(null, error.message))
    child.on('close', (code, signal) => finish(code, signal ? `git ${args[0]} was stopped (${signal})` : code === 0 ? '' : `git ${args[0]} failed`))
  })
}

export async function gitText(dir: string, args: string[], options?: { timeoutMs?: number; env?: Record<string, string>; input?: string }): Promise<string> {
  const run = await git(dir, args, options)
  if (!run.ok) throw new Error(gitReason(run.stderr) || `git ${args[0]} failed`)
  return run.stdout.trim()
}
