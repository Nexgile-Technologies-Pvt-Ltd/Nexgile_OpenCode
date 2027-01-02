/**
 * The programs that `dev` starts. Each ends when its standard input ends, so none is left over when `dev` itself is killed. They are in a
 * group of their own: Ctrl+C in the terminal reaches `dev` alone, which stops them one after the other.
 */
import { endOf } from '@nexgile/agent-spec/cut'
import anywhere from 'cross-spawn'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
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

const windows = process.platform === 'win32'

/** More than any answer that is read here. */
const MOST = 1_000_000

/** Runs a program to its end. It never throws. */
export function runToEnd(file: string, args: readonly string[], env: Surroundings['env'], { signal, input }: { signal?: AbortSignal; input?: string } = {}): Promise<Ended> {
  return new Promise((resolve) => {
    let [out, error] = ['', '']
    const child = spawn(file, args, { env, stdio: ['pipe', 'pipe', 'pipe'], detached: !windows, windowsHide: true })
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

/** Ends a program by force, with each program that it has started. Windows knows no groups, and `npx` is three programs there, of which the last one would stay. */
function endAll(child: ChildProcess, signal: NodeJS.Signals): void {
  try {
    if (!windows) return void process.kill(-child.pid!, signal)
    execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, (error) => void (error && child.kill('SIGKILL')))
  } catch {
    // it ended in this moment
  }
}

/**
 * Starts a program that goes on. Its command is written by a person, and is the same on every system: Windows starts `npx`, which is a script of its
 * command prompt there, in another way than a program, and this finds out which one it is. What it prints goes into the file; with `onLine`, only its error output, and somebody reads the other one.
 */
export function startChild(file: string, args: readonly string[], { env, cwd, log, onLine }: { env: Surroundings['env']; cwd?: string; log: string; onLine?: (line: string) => void }): Child {
  const to = openSync(log, 'a')
  let child: ChildProcess
  try {
    child = anywhere(file, args, { env, ...(cwd === undefined ? {} : { cwd }), stdio: ['pipe', onLine ? 'pipe' : to, to], detached: !windows, windowsHide: true })
  } catch (err) {
    // an argument that no program can have, such as one of several lines for a script of Windows
    const why = (err as Error).message
    return { ended: Promise.resolve(null), hasEnded: () => true, notBegun: () => why, write: () => {}, stop: () => Promise.resolve() }
  } finally {
    closeSync(to)
  }
  let [isOver, isForced] = [false, false]
  let notBegun: string | null = null
  const ended = new Promise<number | null>((resolve) => {
    // Windows has no signals: one that was ended there has the exit code of whoever ended it
    const end = (exit: number | null) => ((isOver = true), resolve(isForced ? null : exit))
    child.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') notBegun = `there is no program "${file}"`
      else if (child.pid === undefined) notBegun = err.message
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
      isForced = windows
      endAll(child, 'SIGTERM')
      if (await isDone(2_000)) return
      endAll(child, 'SIGKILL')
      await ended
    },
  }
}
