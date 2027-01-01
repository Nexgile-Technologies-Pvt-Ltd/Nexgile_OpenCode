/**
 * Git for the history of lines: no shell, arguments as an array, and nothing that a repository's own settings could start.
 * In the cloud `git` is the runner's shim, so each call runs in its sandbox (apps/cloud-runner/src/git-sandbox).
 */
import { spawn } from 'node:child_process'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'

const PLAIN = [
  '--no-pager', '--literal-pathspecs',
  ...['core.quotePath=false', 'core.fsmonitor=false', 'diff.external=', 'log.showSignature=false', 'log.follow=false', 'log.mailmap=false', 'gc.auto=0', 'maintenance.auto=false'].flatMap(setting => ['-c', setting]),
]

export interface GitRun {
  ok: boolean
  out: Buffer
  /** Ended by the signal, or because it wrote more than `maxBytes`. */
  stopped: 'time' | 'size' | null
}

export function git(dir: string, args: readonly string[], opts: { signal: AbortSignal; input?: string; env?: Record<string, string>; maxBytes?: number }): Promise<GitRun> {
  return new Promise(done => {
    const child = spawn(programOnPath('git'), ['-C', dir, ...PLAIN, ...args], {
      // No lazy fetch (Git 2.45): a partial clone would keep each content that it brought
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', LC_ALL: 'C', ...opts.env },
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    })
    const chunks: Buffer[] = []
    let bytes = 0
    let stopped: GitRun['stopped'] = null
    const stop = (why: 'time' | 'size') => {
      stopped ??= why
      child.kill()
    }
    const onAbort = () => stop('time')
    const end = (ok: boolean) => {
      opts.signal.removeEventListener('abort', onAbort)
      done({ ok: ok && !stopped, out: Buffer.concat(chunks), stopped })
    }
    if (opts.signal.aborted) onAbort()
    else opts.signal.addEventListener('abort', onAbort)
    child.stdout.on('data', (chunk: Buffer) => {
      bytes += chunk.length
      if (opts.maxBytes !== undefined && bytes > opts.maxBytes) stop('size')
      else chunks.push(chunk)
    })
    child.on('error', () => end(false))
    child.on('close', code => end(code === 0))
    // A Git that ended early closes its input
    child.stdin.on('error', () => undefined)
    child.stdin.end(opts.input ?? '')
  })
}
