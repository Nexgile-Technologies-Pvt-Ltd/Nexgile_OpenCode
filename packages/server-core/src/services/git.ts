/**
 * Async git for server-side helpers (branch lookup, PR watcher): `execFile` without a shell, a short
 * timeout, and failures read as "unknown" instead of throwing.
 */

import { execFile } from 'node:child_process'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'
import { gitProgramOf, gitRestsText } from '@nexgile/shared/git/own-programs'

const GIT_TIMEOUT_MS = 5_000

/**
 * Git writes a name that is not ASCII as numbers (`"\346\226\207.md"`) unless it is told not to: a person reads
 * numbers for 文.md, and code that opens the file by that name finds nothing. In front of every command whose output
 * holds names of files.
 */
export const PLAIN_NAMES = ['-c', 'core.quotePath=false'] as const

/** stdout of `git -C dir …`, trimmed; null when git fails, times out or prints nothing, and where a folder that nobody trusts could start a program with it. */
export function runGit(dir: string, args: string[], timeoutMs = GIT_TIMEOUT_MS): Promise<string | null> {
  if (gitProgramOf(dir, args)) return Promise.resolve(null)
  return new Promise((done) => {
    execFile(programOnPath('git'), [...PLAIN_NAMES, '-C', dir, ...args], { timeout: timeoutMs, maxBuffer: 1024 * 1024, windowsHide: true }, (error, stdout) => {
      if (error) return done(null)
      const out = stdout.trim()
      done(out.length > 0 ? out : null)
    })
  })
}

export interface GitResult {
  ok: boolean
  stdout: string
  /** git's own message on failure (e.g. "fatal: a branch named 'x' already exists") */
  stderr: string
}

/** Like {@link runGit} but keeps git's error output, for operations whose failure the user must see. */
export function runGitResult(dir: string, args: string[], timeoutMs = GIT_TIMEOUT_MS): Promise<GitResult> {
  const program = gitProgramOf(dir, args)
  if (program) return Promise.resolve({ ok: false, stdout: '', stderr: gitRestsText(program) })
  return new Promise((done) => {
    execFile(programOnPath('git'), [...PLAIN_NAMES, '-C', dir, ...args], { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      done({ ok: !error, stdout: String(stdout).trim(), stderr: String(stderr).trim() || (error ? error.message : '') })
    })
  })
}
