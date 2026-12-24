/**
 * git runner for the Source Control view: `execFile` without a shell, untrimmed output (file
 * contents and `-z` lists need every byte), optional stdin, and never an interactive prompt (a
 * missing credential fails the command instead of hanging it).
 */

import { execFile } from 'node:child_process'

/** Local commands (status, add, commit…). Commit hooks can take a while. */
export const LOCAL_TIMEOUT_MS = 60_000
/** fetch / pull / push */
export const NETWORK_TIMEOUT_MS = 180_000

export interface GitRun {
  ok: boolean
  stdout: string
  /** stdout as git wrote it: a file's content is not always UTF-8 */
  bytes: Buffer
  stderr: string
  /** git is not installed (spawn ENOENT) */
  missing?: boolean
}

export interface GitRunOptions {
  timeoutMs?: number
  /** Written to the command's stdin, which is then closed */
  input?: string
  /** Largest stdout accepted (default 32 MB) */
  maxBuffer?: number
}

export function git(cwd: string, args: string[], options: GitRunOptions = {}): Promise<GitRun> {
  return new Promise((done) => {
    const child = execFile(
      'git',
      // No pager, no colors, paths printed as-is (not octal-escaped)
      ['-c', 'core.quotepath=false', '-c', 'color.ui=false', ...args],
      {
        cwd,
        timeout: options.timeoutMs ?? LOCAL_TIMEOUT_MS,
        maxBuffer: options.maxBuffer ?? 32 * 1024 * 1024,
        windowsHide: true,
        encoding: 'buffer',
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0',
          GIT_PAGER: 'cat',
        },
      },
      (error, stdout, stderr) => {
        const missing = (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'
        done({
          ok: !error,
          stdout: stdout.toString('utf8'),
          bytes: stdout,
          stderr: stderr.toString('utf8').trim() || (error ? error.message : ''),
          ...(missing ? { missing: true } : {}),
        })
      },
    )
    if (options.input !== undefined) {
      child.stdin?.on('error', () => {})
      child.stdin?.end(options.input)
    }
  })
}

/** git's message for a failed command, without hint lines, as an Error the client shows. */
export function gitError(run: GitRun, fallback: string): Error {
  const lines = run.stderr
    .split(/\r?\n/)
    .map(line => line.trimEnd())
    .filter(line => line && !line.startsWith('hint:'))
  return new Error(lines.join('\n') || fallback)
}

/** stdout of a command that must succeed; throws git's message otherwise. */
export async function gitOrThrow(cwd: string, args: string[], options: GitRunOptions = {}): Promise<string> {
  const run = await git(cwd, args, options)
  if (!run.ok) throw gitError(run, `git ${args[0]} failed`)
  return run.stdout
}
