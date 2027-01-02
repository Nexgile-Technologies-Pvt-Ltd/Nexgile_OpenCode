/**
 * Git commands that run what a repository does by itself: its hooks (#2305). A check before a commit may take minutes (the types, the tests of
 * what changed), it may wait for something that never comes, and when it says no, Git itself says nothing. So such a command
 *
 * - gets more time than other ones, and can be stopped;
 * - is ended with all that it started: Git alone ends at once, and its checks would go on by themselves and write into the folder;
 * - tells which hook said no, or was running when it was ended. Git writes that into a file of its own in the repository's Git folder
 *   (`GIT_TRACE2_EVENT`), which goes away again. Where it writes none, the name is missing and all else stays.
 *
 * Whether the folder is trusted, so that something of it may run at all, asks the caller (`gitProgramOf`).
 */
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'
import { hookOutput, hookStopText, type HookEnd } from '@nexgile/shared/git/hook-words'
import { endGroup } from '@nexgile/shared/utils/end-group'
import { startFailure } from '../utils/start-failure'
import { runGit } from './git'

/** How long a command with hooks may take. */
export const HOOKS_TIMEOUT_MS = 15 * 60_000
/** After the word to end: how long Git may take to put away its locks. In a cloud workspace its sandbox waits two seconds for that. */
const END_GRACE_MS = 3_000
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024

/** A hook that Git started, and how it ended: null while it ran. */
interface HookSeen {
  name: string
  code: number | null
}

export interface HookedRun {
  ok: boolean
  code: number | null
  stdout: string
  stderr: string
  /** Both, in the order in which they came: a check before a push writes where it likes. */
  all: string
  /** Git is not there. */
  missing?: boolean
  /** It was ended: after the time, or because somebody wanted it. */
  ended?: 'time' | 'stopped'
  /** The hook that refused, or that ran when it was ended. */
  hook?: string
}

export interface HookedCall {
  env?: Record<string, string>
  input?: string
  timeoutMs?: number
  signal?: AbortSignal
}

/**
 * What Git wrote about its hooks. A Git that another one started (`git pull` starts `git merge`) has that one's name in front of its own
 * (`sid`): so a Git that a running hook started is known, and its hooks do not count.
 */
function hooksIn(file: string): HookSeen[] {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return []
  }
  const seen = new Map<string, HookSeen & { sid: string }>()
  for (const line of text.split('\n')) {
    try {
      const event = JSON.parse(line) as { event?: string; sid?: string; child_id?: number; child_class?: string; hook_name?: string; code?: number }
      const { sid, child_id: child } = event
      if (!sid || child === undefined || [...seen.values()].some(one => one.code === null && sid.startsWith(`${one.sid}/`))) continue
      if (event.event === 'child_start' && event.child_class === 'hook' && event.hook_name) seen.set(`${sid} ${child}`, { name: event.hook_name, code: null, sid })
      const hook = event.event === 'child_exit' ? seen.get(`${sid} ${child}`) : undefined
      if (hook) hook.code = event.code ?? 0
    } catch {
      // a line that was not finished
    }
  }
  return [...seen.values()]
}

export async function gitWithHooks(cwd: string, args: readonly string[], call: HookedCall = {}): Promise<HookedRun> {
  const gitDir = await runGit(cwd, ['rev-parse', '--absolute-git-dir'])
  const trace = gitDir ? join(gitDir, `nexgile-hooks-${randomUUID().slice(0, 8)}`) : null
  const run = await new Promise<HookedRun>((done) => {
    const child = spawn(programOnPath('git'), ['-c', 'core.quotePath=false', '-c', 'color.ui=false', ...args], {
      cwd,
      detached: process.platform !== 'win32',
      windowsHide: true,
      env: { ...process.env, GIT_PAGER: 'cat', ...call.env, GIT_TERMINAL_PROMPT: '0', ...(trace ? { GIT_TRACE2_EVENT: trace } : {}) },
    })
    const said = { stdout: '', stderr: '', all: '' }
    let ended: HookedRun['ended']
    let isOver = false
    const timers: Array<ReturnType<typeof setTimeout>> = []
    const later = (ms: number, what: () => void) => void timers.push(setTimeout(what, ms))
    const finish = (code: number | null, problem = '', missing = false) => {
      if (isOver) return
      isOver = true
      timers.forEach(clearTimeout)
      call.signal?.removeEventListener('abort', stop)
      done({ ok: code === 0 && !ended, code, stdout: said.stdout, stderr: said.stderr.trim() || problem, all: said.all, ...(missing && { missing }), ...(ended && { ended }) })
    }
    const end = (why: NonNullable<HookedRun['ended']>) => {
      if (ended || isOver) return
      ended = why
      // Windows has no signals, and nobody there would end what Git started
      if (process.platform === 'win32') endGroup(child.pid)
      else child.kill('SIGTERM')
      later(END_GRACE_MS, () => endGroup(child.pid))
      later(2 * END_GRACE_MS, () => finish(null))
    }
    const stop = () => end('stopped')
    later(call.timeoutMs ?? HOOKS_TIMEOUT_MS, () => end('time'))
    for (const from of ['stdout', 'stderr'] as const) {
      child[from].setEncoding('utf8').on('data', (text: string) => {
        for (const to of [from, 'all'] as const) {
          said[to] += text
          if (said[to].length > MAX_OUTPUT_BYTES) said[to] = said[to].slice(-MAX_OUTPUT_BYTES / 2)
        }
      })
    }
    child.once('error', (error) => {
      const failure = startFailure(error, cwd)
      finish(null, failure.message, failure.missing)
    })
    child.once('exit', (code) => {
      if (!ended || process.platform === 'win32') return
      // Git has put away its locks: now what it had started
      endGroup(child.pid, 'SIGTERM')
      later(END_GRACE_MS / 3, () => {
        endGroup(child.pid)
        finish(code)
      })
    })
    child.once('close', code => finish(code))
    child.stdin.on('error', () => undefined)
    child.stdin.end(call.input ?? '')
    if (call.signal?.aborted) stop()
    else call.signal?.addEventListener('abort', stop, { once: true })
  })
  if (!trace) return run
  const hooks = hooksIn(trace)
  rmSync(trace, { force: true })
  const hook = run.ended ? hooks.findLast(one => one.code === null) : hooks.findLast(one => one.code !== null && one.code !== 0)
  return { ...run, ...(!run.ok && hook ? { hook: hook.name } : {}) }
}

/** What Git adds when a check said no, which says nothing more. */
const OF_GIT = /^(?:error: failed to push some refs to .*|Not committing merge; use 'git commit' to complete the merge\.)$\n?/gm

/**
 * Why a command did not go, where its hooks had a part in it; null: Git itself failed. `isDone`: what was asked for had happened by then,
 * and only what comes after it failed.
 */
export function hookProblem(run: HookedRun, isDone = false): string | null {
  if (!run.hook) return null
  const end: HookEnd = isDone ? 'after' : run.ended ?? 'refused'
  return hookStopText({ end, hook: run.hook, output: hookOutput(run.all.replace(OF_GIT, '')) })
}
