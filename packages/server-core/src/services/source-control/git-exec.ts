/**
 * git runner for the Source Control view: `execFile` without a shell, untrimmed output (file
 * contents and `-z` lists need every byte), optional stdin, and never an interactive prompt (a
 * missing credential fails the command instead of hanging it).
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { execFile } from 'node:child_process'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'
import { gitProgramOf, gitRestsText } from '@nexgile/shared/git/own-programs'
import { startFailure } from '../../utils/start-failure'
import { gitWithHooks, hookProblem, type HookedRun } from '../git-hooks'

/** Local commands (status, add, diff…). Those that run the repository's hooks have a time of their own (`hookedOrThrow`). */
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

const settings = new AsyncLocalStorage<Readonly<Record<string, string>>>()
/** Runs `work` with more variables for each `git` in it: whose name its commits get, where that is the person's (PRQ-6). */
export const withGitEnv = <T>(env: Readonly<Record<string, string>>, work: () => Promise<T>): Promise<T> => settings.run(env, work)

export function git(cwd: string, args: string[], options: GitRunOptions = {}): Promise<GitRun> {
  const program = gitProgramOf(cwd, args)
  if (program) return Promise.resolve({ ok: false, stdout: '', bytes: Buffer.alloc(0), stderr: gitRestsText(program) })
  return new Promise((done) => {
    const child = execFile(
      programOnPath('git'),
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
          ...settings.getStore(),
        },
      },
      (error, stdout, stderr) => {
        done({
          ok: !error,
          stdout: stdout.toString('utf8'),
          bytes: stdout,
          stderr: stderr.toString('utf8').trim() || (error ? unsaid(error, stdout, cwd) : ''),
          ...(error && startFailure(error, cwd).missing ? { missing: true } : {}),
        })
      },
    )
    if (options.input !== undefined) {
      child.stdin?.on('error', () => {})
      child.stdin?.end(options.input)
    }
  })
}

/** Why git failed when it wrote no error: some reasons ("nothing to commit") go to stdout, and a stopped git says nothing. */
function unsaid(error: Error & { killed?: boolean }, stdout: Buffer, cwd: string): string {
  if (/maxBuffer/i.test(error.message)) return error.message
  if (error.killed) return 'Git took too long and was stopped. Try again.'
  return stdout.toString('utf8').trim().slice(-2_000) || startFailure(error, cwd).message
}

/** git's message for a failed command as an Error the client shows: without its hint lines, labels and "Aborting". */
export function gitError(run: GitRun, fallback: string): Error {
  const lines = run.stderr
    .split(/\r?\n/)
    .map(line => line.trimEnd().replace(/^(?:fatal|error): /, ''))
    .filter(line => line && !line.startsWith('hint:') && line !== 'Aborting')
  // A thread works in a copy of its own (a worktree), and git lets a branch be open in one place only
  const inUse = lines.map(line => /^'(.+)' is already (?:used by worktree|checked out) at '(.+)'$/.exec(line)).find(Boolean)
  if (inUse) return new Error(`"${inUse[1]}" is already open in another copy of this repository, such as a thread's own: ${inUse[2]}`)
  return new Error(lines.join('\n') || fallback)
}

/** stdout of a command that must succeed; throws git's message otherwise. */
export async function gitOrThrow(cwd: string, args: string[], options: GitRunOptions = {}): Promise<string> {
  const run = await git(cwd, args, options)
  if (!run.ok) throw gitError(run, `git ${args[0]} failed`)
  return run.stdout
}

/** By the repository's folder: what ends the command with hooks that runs there. */
const running = new Map<string, AbortController>()

/** Ends the commit, push or change of branch that runs in a repository, with the checks that it started. False: nothing runs there. */
export function stopIn(root: string): boolean {
  const work = running.get(root)
  work?.abort()
  return !!work
}

/**
 * A command that runs what the repository does by itself (its hooks), of which a person may see nothing but that it takes long: they can
 * stop it, and are told which check said no. `isDone` asks, after it failed, whether what was wanted has happened all the same: a branch is
 * changed before `post-checkout` runs, and a commit made before `post-commit`.
 */
export async function hookedOrThrow(root: string, args: string[], { input, isDone }: { input?: string; isDone?: () => Promise<boolean> } = {}): Promise<void> {
  const program = gitProgramOf(root, args)
  if (program) throw new Error(gitRestsText(program))
  const work = new AbortController()
  running.set(root, work)
  let run: HookedRun
  try {
    run = await gitWithHooks(root, args, { input, env: { ...settings.getStore() }, signal: work.signal })
  } finally {
    if (running.get(root) === work) running.delete(root)
  }
  if (run.ok) return
  const why = hookProblem(run, await isDone?.())
  if (why) throw new Error(why)
  if (run.ended) throw new Error(run.ended === 'time' ? 'Git took too long and was stopped. Try again.' : 'Git was stopped.')
  throw gitError({ ...run, bytes: Buffer.alloc(0), stderr: run.stderr || run.stdout.trim().slice(-2_000) }, `git ${args.find(arg => /^[a-z]+$/.test(arg))} failed`)
}
