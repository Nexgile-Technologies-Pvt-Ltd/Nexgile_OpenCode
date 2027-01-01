/**
 * The programs that `dev` starts. Each ends when its standard input ends, so none is left over when `dev` itself is killed. They are in a
 * group of their own: Ctrl+C in the terminal reaches `dev` alone, which stops them one after the other.
 */
import { endOf } from '@nexgile/agent-spec/cut'
import { spawn, type ChildProcess } from 'node:child_process'
import { closeSync, openSync } from 'node:fs'
import { createInterface } from 'node:readline'
import type { Surroundings } from '../command.ts'

export interface Ended {
  exit: number | null
  out: string
  error: string
  /** The program was not there. */
  isMissing: boolean
}

/** More than any answer that is read here. */
const MOST = 1_000_000

/** Runs a program to its end. It never throws. */
export function runToEnd(file: string, args: readonly string[], env: Surroundings['env'], { signal, input }: { signal?: AbortSignal; input?: string } = {}): Promise<Ended> {
  return new Promise((resolve) => {
    let [out, error] = ['', '']
    const child = spawn(file, args, { env, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true })
    const stop = () => void child.kill()
    signal?.addEventListener('abort', stop, { once: true })
    child.stdout.setEncoding('utf8').on('data', (text: string) => (out = endOf(out + text, MOST)))
    child.stderr.setEncoding('utf8').on('data', (text: string) => (error = endOf(error + text, MOST)))
    const end = (exit: number | null, isMissing = false) => {
      signal?.removeEventListener('abort', stop)
      resolve({ exit, out, error, isMissing })
    }
    child.on('error', (err: NodeJS.ErrnoException) => end(null, err.code === 'ENOENT'))
    child.on('close', (exit) => end(exit))
    child.stdin.on('error', () => {})
    child.stdin.end(input)
    if (signal?.aborted) stop()
  })
}

export interface Child {
  /** With the exit code, or null when a signal ended it or it never began. */
  ended: Promise<number | null>
  hasEnded(): boolean
  /** Why it never began, such as `there is no program "bun"`. */
  notBegun(): string | null
  /** Gives it a text to read. What comes after its end is lost. */
  write(text: string): void
  /** Asks it to end, and ends it by force after so many milliseconds. */
  stop(ms: number): Promise<void>
}

/** Starts a program that goes on. What it prints goes into the file; with `onLine`, only its error output, and somebody reads the other one. */
export function startChild(file: string, args: readonly string[], { env, cwd, log, onLine }: { env: Surroundings['env']; cwd?: string; log: string; onLine?: (line: string) => void }): Child {
  const to = openSync(log, 'a')
  let child: ChildProcess
  try {
    child = spawn(file, args, { env, ...(cwd === undefined ? {} : { cwd }), stdio: ['pipe', onLine ? 'pipe' : to, to], detached: process.platform !== 'win32', windowsHide: true })
  } finally {
    closeSync(to)
  }
  let isOver = false
  let notBegun: string | null = null
  const ended = new Promise<number | null>((resolve) => {
    const end = (exit: number | null) => ((isOver = true), resolve(exit))
    child.on('error', (err: NodeJS.ErrnoException) => {
      if (child.pid === undefined) notBegun = err.code === 'ENOENT' ? `there is no program "${file}"` : err.message
      end(null)
    })
    // the last lines can come after its end
    child.on(onLine ? 'close' : 'exit', end)
  })
  if (onLine) createInterface({ input: child.stdout!, crlfDelay: Infinity }).on('line', onLine)
  child.stdin!.on('error', () => {})
  const isDone = (ms: number) => {
    let timer: ReturnType<typeof setTimeout>
    return Promise.race([ended.then(() => true), new Promise<boolean>((resolve) => (timer = setTimeout(resolve, ms, false)))]).finally(() => clearTimeout(timer))
  }
  return {
    ended,
    hasEnded: () => isOver,
    notBegun: () => notBegun,
    write: (text) => void child.stdin!.write(text),
    async stop(ms) {
      child.stdin!.end()
      if (await isDone(ms)) return
      // its whole group: a program that it has started would stay
      const kill = (signal: NodeJS.Signals) => {
        try {
          if (process.platform === 'win32') child.kill(signal)
          else process.kill(-child.pid!, signal)
        } catch {
          // it ended in this moment
        }
      }
      kill('SIGTERM')
      if (await isDone(2_000)) return
      kill('SIGKILL')
      await ended
    },
  }
}
