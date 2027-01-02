/** The Runtime of a folder: a program of this machine that Bun runs, or an image of Docker. */
import { startOf } from '@nexgile/agent-spec/cut'
import { closeSync, existsSync, openSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:net'
import { request } from 'node:http'
import { resolve } from 'node:path'
import type { Option, Surroundings } from '../command.ts'
import { CommandError, EXIT, wrongUse } from '../exit.ts'
import { shown } from '../folder.ts'
import type { NewFile } from '../whole-file.ts'
import { writeWhole } from '../whole-file.ts'
import { runToEnd, startChild } from './child.ts'
import { lastWords } from './docker.ts'
import type { Place } from './place.ts'

export const PROGRAM_OPTIONS: Record<string, Option> = {
  program: { value: '<file>', says: 'The Runtime as a program for Bun: apps/agent-runtime/src/main.ts in its repository. Without it: NEXGILE_DEV_PROGRAM.' },
}
export const PROGRAM_VARIABLE = 'NEXGILE_DEV_PROGRAM'
const LOG = 'runtime.log'
const SETTINGS = 'runtime.yaml'
const READY_MS = 90_000
/** A part of the Runtime, such as the folder of its files, may be away for so long. */
const DOWN_MS = 5_000
/** Its own limit is five seconds. */
const STOP_MS = 12_000
/** With these Docker says that it could not start the program of a container, https://docs.docker.com/engine/containers/run/#exit-status */
const NOT_STARTED = new Set([125, 126, 127])

const problem = (code: string, message: string): CommandError => new CommandError(EXIT.problem, code, message)

/** One field of its settings that the Runtime does not take. */
export interface WrongSetting {
  field: string
  message: string
}

export interface Running {
  /** Its web page is there. In a copy of the repository somebody has to build it. */
  hasConsole: boolean
  /** Settles when it is gone although nobody stopped it. */
  gone: Promise<string>
  stop(): Promise<void>
}

/** One way to start a Runtime. */
export interface Launcher {
  says: string
  /** What to say when the program that starts it is not there: a code, and words. */
  missing: readonly [code: string, message: string]
  /** The name by which the Runtime finds a file of this machine. */
  seen(path: string): string
  /** What the Runtime says, with the names that the files have on this machine. */
  words(text: string): string
  /** `settingsFile` is its name in the folder of `dev`, and `text` what stands in it. `more`: what else stands behind it, with files as this folder names them. */
  command(what: 'check' | 'run' | 'test', settingsFile: string, text: string, env: Record<string, string>, more?: readonly string[]): Promise<{ file: string; args: string[]; env: Surroundings['env'] }>
  /**
   * The service that makes sealed boxes (`boxes.ts`), the same program with another command. It answers at this port of 127.0.0.1. `docker`:
   * where Docker is. `listen` and `socket` are for its settings: a container has a port and a socket of its own.
   */
  boxes(settingsFile: string, port: number, docker: string, env: Record<string, string>): Promise<{ file: string; args: string[]; env: Surroundings['env']; listen: string; socket: string }>
  /** When a Runtime has stopped. */
  after?(): Promise<void>
}

export interface Program {
  says: string
  seen(path: string): string
  /** What is wrong with these settings. Nothing is started. */
  check(text: string, env: Record<string, string>): Promise<WrongSetting[]>
  /** Starts it, and returns when it answers. */
  start(text: string, env: Record<string, string>, address: string, signal: AbortSignal): Promise<Running>
  /** Lets it run the tests of a package, and reads each line that it prints. `wrong`: what it does not take of its settings; then nothing ran. */
  test(text: string, env: Record<string, string>, args: readonly string[], onLine: (line: string) => void, signal: AbortSignal): Promise<{ exit: number | null; wrong: WrongSetting[]; why(): string }>
}

/** `field (line 3): what is wrong`, as the Runtime prints it. The lines are those of a file that nobody has written by hand. */
function wrongSettings(error: string): WrongSetting[] {
  return error.split('\n').slice(1).flatMap((line) => {
    const [, field, message] = /^(\S.*?)(?: \(line \d+\))?: (.+)$/.exec(line) ?? []
    return field === undefined || message === undefined ? [] : [{ field, message }]
  })
}

/** The program of a copy of the repository, or of an own build. */
export function bunLauncher(file: string, place: Place, around: Surroundings): Launcher {
  const path = resolve(around.cwd, file)
  const bun = process.versions.bun ? process.execPath : 'bun'
  if (!existsSync(path) || !statSync(path).isFile()) throw wrongUse(`There is no program ${shown(path, around.cwd)}. The Runtime begins with apps/agent-runtime/src/main.ts in its repository.`)
  return {
    says: `the program ${shown(path, around.cwd)}`,
    missing: ['no_bun', 'The Runtime runs with Bun 1.4.4 or later, and there is no Bun on this machine: https://bun.com/docs/installation'],
    seen: (one) => one,
    words: (text) => text,
    command: (what, settingsFile, _, env, more = []) => Promise.resolve({ file: bun, args: [path, what, '--settings', place.path(settingsFile), ...more], env: { ...around.env, ...env } }),
    async boxes(settingsFile, port, docker, env) {
      // what makes the boxes speaks with Docker over a socket, and over nothing that others could reach too
      if (!docker.startsWith('unix:///')) throw problem('no_boxes', `The scripts of this package run in a sealed box. The program that makes them reaches Docker at a socket of this machine alone, and Docker is at ${docker}. Start the Runtime as an image with --image, or name a service that makes boxes below "boxes" in .nexgile-dev.yaml (docs/agents/sealed-box.md).`)
      return { file: bun, args: [path, 'boxes', 'serve', '--settings', place.path(settingsFile)], env: { ...around.env, ...env }, listen: `127.0.0.1:${port}`, socket: docker }
    },
  }
}

export function openProgram(launcher: Launcher, place: Place): Program {
  const write = (name: string, text: string) => writeWhole([{ path: place.path(name), bytes: new TextEncoder().encode(text), secret: true } satisfies NewFile], 'replace', () => place.show(name))
  const log = place.path(LOG)

  const saidSince = (from: number): string => launcher.words(readFileSync(log).subarray(from).toString('utf8').trim())
  const wrongIn = (text: string, exit: number | null): WrongSetting[] => (exit === 2 ? wrongSettings(text.slice(text.search(/^.*settings? (?:is|are) wrong\.$/m))) : [])
  const beginLog = (how: 'a' | 'w'): number => {
    closeSync(openSync(log, how, 0o600))
    return statSync(log).size
  }

  /** What it wrote since a place in its log: the last thing that went wrong. */
  const whyEnded = (from: number, exit: number | null): string => {
    const text = saidSince(from)
    const wrong = wrongIn(text, exit)
    if (wrong.length > 0) return `The Runtime does not start. ${wrong.map(({ field, message }) => `${field}: ${message}`).join('. ')}.`
    const lines = text.split('\n')
    const events = lines.flatMap((line) => {
      try {
        return [JSON.parse(line) as { level?: string; message?: string; event?: string; code?: string }]
      } catch {
        return []
      }
    })
    const last = events.findLast(({ level }) => level === 'error')
    const words = last ? [last.event, last.message ?? last.code].filter(Boolean).join(': ') : lastWords(text)
    return `The Runtime ended by itself${exit === null ? '' : ` with ${exit}`}${words === '' ? '' : `: ${startOf(words, 500)}`}. All of its log is in ${place.show(LOG)}.`
  }

  return {
    says: launcher.says,
    seen: launcher.seen,
    async check(text, env) {
      await write('runtime.next.yaml', text)
      const { file, args, env: all } = await launcher.command('check', 'runtime.next.yaml', text, env)
      const { exit, error: said, isMissing } = await runToEnd(file, args, all)
      if (isMissing) throw problem(...launcher.missing)
      if (exit === 0) return []
      const error = launcher.words(said)
      const wrong = wrongSettings(error)
      if (exit !== 2 || wrong.length === 0) throw problem('runtime_failed', `The Runtime ${exit !== null && NOT_STARTED.has(exit) ? 'did not start' : 'could not read its settings'}: ${lastWords(error) || `it ended with ${exit}`}`)
      return wrong
    },
    async start(text, env, address, signal) {
      await write(SETTINGS, text)
      const from = beginLog('a')
      const { file, args, env: all } = await launcher.command('run', SETTINGS, text, env)
      const child = startChild(file, args, { env: all, log })
      let isStopped = false
      const stop = async () => {
        isStopped = true
        await child.stop(STOP_MS)
        await launcher.after?.()
      }
      const end = performance.now() + READY_MS
      let downSince: number | null = null
      for (;;) {
        const down = await partsDown(address, place.keys.development)
        if (down?.length === 0) break
        downSince = down === null ? null : (downSince ?? performance.now())
        if (child.hasEnded()) {
          const why = whyEnded(from, await child.ended)
          // the second one are the words of Docker
          throw problem(/the port \d+ is taken|port is already allocated|address already in use/.test(why) ? 'port_taken' : 'runtime_failed', why)
        }
        const isDown = downSince !== null && performance.now() - downSince > DOWN_MS
        if (signal.aborted || isDown || performance.now() > end) {
          await stop()
          if (down?.includes('objects') && /"part":"objects".*"code":"full"/.test(readFileSync(log).subarray(from).toString('utf8'))) throw problem('disk_full', `The disk with ${place.show('')} is full. Make room and start again.`)
          throw problem('runtime_failed', `The Runtime is not ready${isDown ? `: ${down!.join(' and ')} cannot be used` : ` after ${READY_MS / 1000} seconds`}. Its log is in ${place.show(LOG)}.`)
        }
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      return { hasConsole: (await ask(`${address}/`))?.status === 200, gone: child.ended.then((exit) => (isStopped ? new Promise<string>(() => {}) : whyEnded(from, exit))), stop }
    },
    async test(text, env, more, onLine, signal) {
      await write(SETTINGS, text)
      const from = beginLog('w')
      const { file, args, env: all } = await launcher.command('test', SETTINGS, text, env, more)
      signal.throwIfAborted()
      const child = startChild(file, args, { env: all, log, onLine })
      const stop = () => void child.stop(STOP_MS)
      signal.addEventListener('abort', stop, { once: true })
      const exit = await child.ended
      signal.removeEventListener('abort', stop)
      await launcher.after?.()
      return { exit, wrong: wrongIn(saidSince(from), exit), why: () => whyEnded(from, exit) }
    },
  }
}

/** Null: nobody answers there. */
export const ask = (address: string, headers: Record<string, string> = {}): Promise<{ status: number; text: string } | null> =>
  new Promise((resolve) => {
    const asked = request(address, { timeout: 5_000, headers }, (response) => {
      let text = ''
      response.setEncoding('utf8').on('data', (part: string) => (text += part))
      response.on('end', () => resolve({ status: response.statusCode!, text }))
      response.on('error', () => resolve(null))
    })
    asked.on('timeout', () => asked.destroy())
    asked.on('error', () => resolve(null))
    asked.end()
  })

/** What of the Runtime cannot be used now: nothing when it is ready, and null when it does not answer. */
async function partsDown(address: string, key: string): Promise<string[] | null> {
  // another folder's can have taken the port in the same moment, and it does not know this key
  if ((await ask(`${address}/sign-in/development?key=${key}`))?.status !== 303) return null
  const health = await ask(`${address}/health/ready`)
  if (health === null) return null
  if (health.status === 200) return []
  try {
    const { parts } = JSON.parse(health.text) as { parts?: Record<string, string> }
    const down = Object.entries(parts ?? {}).filter(([, state]) => state !== 'ok').map(([name]) => name)
    return down.length > 0 ? down : null
  } catch {
    return null
  }
}

const isFree = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const server = createServer()
    server.once('error', () => resolve(false))
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)))
  })

export const DEFAULT_PORT = 4170
const PORTS = 50

/** The port that was asked for, or that of the last time, or the next free one: two folders at once have two of them. */
export async function portFor(given: string | undefined, before: number | undefined): Promise<number> {
  if (given !== undefined) {
    const port = Number(given)
    if (!/^\d{1,5}$/.test(given) || port < 1 || port > 65_535) throw wrongUse('--port is a number from 1 to 65535.')
    if (!(await isFree(port))) throw problem('port_taken', `The port ${port} is taken by another program. Give another one with --port, or none: then "dev" takes one that is free.`)
    return port
  }
  if (before !== undefined && (await isFree(before))) return before
  return freePort(DEFAULT_PORT, ' Give one that is free with --port.')
}

/** The first one from here on that nobody has. */
export async function freePort(from: number, otherwise = ''): Promise<number> {
  for (let port = from; port < from + PORTS; port++) if (await isFree(port)) return port
  throw problem('port_taken', `Every port from ${from} to ${from + PORTS - 1} is taken.${otherwise}`)
}
