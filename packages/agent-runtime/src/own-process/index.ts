/**
 * Work on bytes that people or other programs have written, each time in a process of its own: a document, a package. Some of them are made
 * to do harm. Such a process has no secret in its environment, and it is ended when it takes too much time or memory. The Runtime goes on
 * meanwhile, with every other run, the inbox and the health check.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Readable } from '@nexgile/agent-spec/file-kinds'
import { isDiskFull } from '@nexgile/file-readers/office-run'
import type { FileSink } from 'bun'
import { BLOCK, BLOCK_FROM_AWAY, FILE_BLOCK, FILE_BYTES } from './asked.ts'
import { NO_ROOM_ON_DISK, NoRoomOnDisk } from './disk.ts'
import { comesSecond, endFirst, roomInContainer, usedByAll } from './memory.ts'

export { NoRoomOnDisk } from './disk.ts'

export interface OwnProcessOptions {
  /** The program. It gets the bytes over its standard input, and answers over its standard output. */
  child: string
  /** So many are at work at the same time. The others wait. */
  atOnce: number
  /** Of those that work on so many bytes or more, fewer: many large files together would fill the container, and hold up whoever reads a small one. */
  largeOnes?: { from: number; atOnce: number }
  mostMs: number
  /** In bytes. Only Linux tells how much a process has. */
  mostMemory: number
  /** For a test: how many bytes the container can still take. */
  room?: () => Promise<number | null>
}

export type OwnProcessAnswer =
  | { ok: true; said: string }
  /**
   * `too_much`: it was ended, because it took more than one may. `no_room`: the machine or the container had no memory left for it, also when
   * it was alone. `broken`: it has ended by itself, and not as a program that is done. `said`: what it had answered before, when there is something.
   */
  | { ok: false; why: 'too_much' | 'no_room' | 'broken'; said?: string }

/** What the process works on: all of it, or a file of which the process asks for the places that it needs (`givenFile`), so that a large one never lies in this program as a whole. */
export type GivenBytes = Uint8Array | Readable
export const isAskedFor = (bytes: GivenBytes): bytes is Readable => !(bytes instanceof Uint8Array)
/** One whose bytes come over the line of another system. The time for which the process waits for them is none of its own. */
export interface FromAway extends Readable {
  isAway: true
}
const isFromAway = (bytes: GivenBytes): bytes is FromAway => 'isAway' in bytes && bytes.isAway === true
/** All of it, for whoever cannot do with less. */
export const allOf = async (bytes: GivenBytes): Promise<Uint8Array> => (isAskedFor(bytes) ? bytes.read(0, bytes.size) : bytes)
/** Something that stands before a file, and the file behind it, as one. */
export const behind = (head: Uint8Array, file: GivenBytes): Readable => ({
  size: head.length + (isAskedFor(file) ? file.size : file.length),
  ...(isFromAway(file) && { isAway: true }),
  async read(from, to) {
    const [start, end] = [Math.max(0, from - head.length), Math.max(0, to - head.length)]
    const rest = end === 0 ? new Uint8Array(0) : isAskedFor(file) ? await file.read(start, end) : file.subarray(start, end)
    return from >= head.length ? rest : new Uint8Array(Buffer.concat([head.subarray(from, to), rest]))
  },
})

/** The same for whoever needs all bytes at hand, such as a service that gets them in one request. */
export interface WorksOnBytes {
  run(bytes: Uint8Array, options?: RunOptions): Promise<OwnProcessAnswer>
}

export interface OwnProcess {
  /**
   * Rejects when the signal ends it, when the file cannot be read, and when somebody else tells its process to stop, also at the second time.
   * With `NoRoomOnDisk` when one that starts others had no room to write.
   */
  run(bytes: GivenBytes, options?: RunOptions): Promise<OwnProcessAnswer>
}

export interface RunOptions {
  args?: readonly string[]
  signal?: AbortSignal
  /**
   * It starts programs of the system itself (LibreOffice). It hears where they are (`PATH`), and gets an empty folder (`TMPDIR`) that is deleted
   * afterwards. The limits count for all of them together, and all of them are ended.
   */
  startsOthers?: boolean
  /** What a library of the system looks for, such as `KRB5CCNAME`. It is no secret: other programs of this machine can see it. */
  env?: Readonly<Record<string, string>>
}

/** A group of processes is how all that one has started can be ended at once. Windows has none. */
const HAS_GROUPS = process.platform !== 'win32'
const LOOK_MS = 100
/** So much of the container stays free for the Runtime. */
const KEPT_FREE = 128 * 1024 * 1024
/** A process that has less than this is not the one that fills the container. */
const LITTLE = 200 * 1024 * 1024

/**
 * With these a machine, or a person at a terminal, tells a program to stop, and all that it has started with it: an update of the machine, Ctrl+C.
 * They say nothing about the bytes. One that brings its process down ends it in another way.
 */
const TOLD_TO_STOP: ReadonlySet<string | null> = new Set(['SIGTERM', 'SIGINT', 'SIGHUP', 'SIGQUIT'])

function noFolder(error: unknown): null {
  if (isDiskFull(error)) throw new NoRoomOnDisk()
  return null
}

/** A line of the answer never begins so: it is JSON, or a number. */
const ASKS = 0x3f
const LINE_END = 0x0a
const LONGEST_QUESTION = 40
/** With a file from away: so long at the most, also when all of it is waiting. */
const MOST_WITH_WAITING_MS = 10 * 60_000
/** Those that work on a file from away have places of their own: a slow line holds nobody up who reads a file that is here. */
const AWAY_AT_ONCE = 2

/** Ends something when it was at work for so long. While it waits for bytes, the time stands still. */
class WorkTime {
  private timer: Timer | undefined
  private since = 0
  private readonly last: Timer | undefined

  constructor(private left: number, private readonly end: () => void, isAway: boolean) {
    if (isAway) this.last = setTimeout(end, MOST_WITH_WAITING_MS)
    this.goOn()
  }

  goOn(): void {
    this.since = performance.now()
    this.timer = setTimeout(this.end, Math.max(0, this.left))
  }

  standStill(): void {
    clearTimeout(this.timer)
    this.left -= performance.now() - this.since
  }

  over(): void {
    clearTimeout(this.timer)
    clearTimeout(this.last)
  }
}

/** The process asks for something that is no place of the file. */
class NoSuchPlace extends Error {}

/** What the process says, and the bytes of the file for which it asks in between. It hears of no other file, and gets no more at a time than one block. */
async function answering(said: ReadableStream<Uint8Array>, file: Readable, into: FileSink, time: Pick<WorkTime, 'goOn' | 'standStill'> | null): Promise<string> {
  const letters = new TextDecoder()
  let answer = ''
  /** The question that has begun. Null: this line is one of the answer, or none has begun. */
  let question: string | null = null
  let isLineBegin = true
  for await (const piece of said as unknown as AsyncIterable<Uint8Array>) {
    for (let at = 0; at < piece.length; ) {
      if (isLineBegin && piece[at] === ASKS) question = ''
      const end = piece.indexOf(LINE_END, at)
      const line = piece.subarray(at, end < 0 ? piece.length : end + 1)
      isLineBegin = end >= 0
      at += line.length
      if (question === null) {
        answer += letters.decode(line, { stream: true })
        continue
      }
      question += Buffer.from(line).toString('latin1')
      if (question.length > LONGEST_QUESTION) throw new NoSuchPlace()
      if (!isLineBegin) continue
      const [, from, to] = /^\?(\d{1,15}) (\d{1,15})\n$/.exec(question)?.map(Number) ?? []
      question = null
      if (from === undefined || to === undefined || from >= to || to > file.size || to - from > BLOCK) throw new NoSuchPlace()
      time?.standStill()
      const bytes = await file.read(from, to)
      time?.goOn()
      if (bytes.length !== to - from) throw new Error('The file has other bytes than it said.')
      try {
        void into.write(bytes)
        await into.flush()
      } catch {
        // it has ended, and what it has said before still comes
      }
    }
  }
  return answer + letters.decode()
}

/** One that is at work. All of this program share the memory of one container, whatever they do. */
interface AtWork {
  pid: number
  mostMemory: number
  room: () => Promise<number | null>
  end(why: 'too_much' | 'no_room'): void
  over: Promise<unknown>
}
const atWork = new Set<AtWork>()
let looking = false

async function look(): Promise<void> {
  if (looking) return
  looking = true
  while (atWork.size > 0) {
    const used = await Promise.all([...atWork].map(async (one) => ({ one, bytes: await usedByAll(one.pid) })))
    for (const { one, bytes } of used) if (bytes > one.mostMemory) one.end('too_much')
    const largest = used.filter(({ one, bytes }) => atWork.has(one) && bytes > LITTLE).sort((a, b) => b.bytes - a.bytes)[0]
    const room = largest ? await largest.one.room() : null
    if (room !== null && room < KEPT_FREE) {
      largest!.one.end('no_room')
      // its memory is free only when it is gone, and until then the next one would be ended for it too
      await Promise.race([largest!.one.over, Bun.sleep(1_000)])
    }
    await Bun.sleep(LOOK_MS)
  }
  looking = false
}

/** Those that had no room come here, one after the other, each when nobody else is at work. */
let queue: Promise<unknown> = Promise.resolve()
function alone<T>(work: () => Promise<T>): Promise<T> {
  const mine = queue.then(async () => {
    await Promise.all([...atWork].map(({ over }) => over))
    return work()
  })
  queue = mine.catch(() => {})
  return mine
}

/** So many at the same moment. The others wait in their order. */
function placesFor(atOnce: number): { enter(signal: AbortSignal | undefined): Promise<void>; leave(): void } {
  let open = 0
  const waiting: Array<() => void> = []

  async function enter(signal: AbortSignal | undefined): Promise<void> {
    if (open < atOnce) {
      open++
      return
    }
    const { promise, resolve, reject } = Promise.withResolvers<void>()
    const stop = () => {
      const at = waiting.indexOf(resolve)
      if (at >= 0) waiting.splice(at, 1)
      reject(signal!.reason as Error)
    }
    waiting.push(resolve)
    signal?.addEventListener('abort', stop, { once: true })
    await promise.finally(() => signal?.removeEventListener('abort', stop))
  }
  return {
    enter,
    /** The place goes to the next one, or it is free. */
    leave() {
      const next = waiting.shift()
      if (next) next()
      else open--
    },
  }
}

export function ownProcess({ child, atOnce, largeOnes, mostMs, mostMemory, room = roomInContainer }: OwnProcessOptions): OwnProcess {
  const [places, placesOfAway, placesOfLarge] = [placesFor(atOnce), placesFor(Math.min(atOnce, AWAY_AT_ONCE)), placesFor(largeOnes?.atOnce ?? atOnce)]
  const isLarge = (bytes: GivenBytes): boolean => largeOnes !== undefined && (isAskedFor(bytes) ? bytes.size : bytes.length) >= largeOnes.from

  async function start(bytes: GivenBytes, { args = [], signal, startsOthers = false, env = {} }: RunOptions): Promise<OwnProcessAnswer | 'told_to_stop'> {
    signal?.throwIfAborted()
    // a machine on which nobody may write has none, and then it starts nothing
    const folder = startsOthers ? await mkdtemp(join(tmpdir(), 'nexgile-own-')).catch(noFolder) : null
    const process = Bun.spawn([globalThis.process.execPath, child, ...args], {
      // away from the settings of the program for Bun, and without anything that the program knows
      cwd: dirname(child),
      env: { ...env, ...(isAskedFor(bytes) && { [FILE_BYTES]: String(bytes.size) }), ...(isFromAway(bytes) && { [FILE_BLOCK]: String(BLOCK_FROM_AWAY) }), BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0', ...(globalThis.process.env.SystemRoot ? { SystemRoot: globalThis.process.env.SystemRoot } : {}), ...(folder && { PATH: globalThis.process.env.PATH ?? '/usr/bin:/bin', TMPDIR: folder }) },
      stdin: bytes instanceof Uint8Array ? bytes : 'pipe', stdout: 'pipe', stderr: 'ignore', detached: startsOthers && HAS_GROUPS,
    })
    const kill = () => {
      try {
        if (startsOthers && HAS_GROUPS) globalThis.process.kill(-process.pid, 'SIGKILL')
        else process.kill('SIGKILL')
      } catch {
        // all of them are gone
      }
    }
    let ended: 'too_much' | 'no_room' | 'canceled' | 'broken' | null = null
    const end = (why: NonNullable<typeof ended>) => {
      ended ??= why
      atWork.delete(one)
      kill()
    }
    const one: AtWork = { pid: process.pid, mostMemory, room, end, over: process.exited }
    atWork.add(one)
    comesSecond(process.pid)
    void endFirst(process.pid)
    void look()
    const time = new WorkTime(mostMs, () => end('too_much'), isFromAway(bytes))
    const cancel = () => end('canceled')
    signal?.addEventListener('abort', cancel, { once: true })
    let lost: { why: unknown } | null = null
    try {
      const said = !isAskedFor(bytes) ? await new Response(process.stdout).text() : await answering(process.stdout, bytes, process.stdin as FileSink, isFromAway(bytes) ? time : null).catch((error: unknown) => {
        if (!(error instanceof NoSuchPlace)) lost = { why: error }
        end('broken')
        return ''
      })
      const code = await process.exited
      if (lost !== null) throw (lost as { why: unknown }).why
      signal?.throwIfAborted()
      // nobody here has ended it: that was the system, which had no memory left
      const before = said !== '' && { said }
      if (ended === null && process.signalCode === 'SIGKILL') return { ok: false, why: 'no_room', ...before }
      if (ended === 'too_much' || ended === 'no_room' || ended === 'broken') return { ok: false, why: ended, ...before }
      if (TOLD_TO_STOP.has(process.signalCode)) return 'told_to_stop'
      if (startsOthers && code === NO_ROOM_ON_DISK) throw new NoRoomOnDisk()
      return code === 0 ? { ok: true, said } : { ok: false, why: 'broken', ...before }
    } finally {
      atWork.delete(one)
      time.over()
      signal?.removeEventListener('abort', cancel)
      // also what one that ended by itself has left behind
      if (startsOthers) kill()
      if (folder) await rm(folder, { recursive: true, force: true }).catch(() => {})
    }
  }

  /** When the Runtime is told to stop as well, its signal ends the second one. */
  async function answerOf(bytes: GivenBytes, options: RunOptions): Promise<OwnProcessAnswer> {
    const first = await start(bytes, options)
    const answer = first === 'told_to_stop' ? await start(bytes, options) : first
    if (answer === 'told_to_stop') throw new Error('The process that worked on it was told to stop')
    return answer
  }

  return {
    async run(bytes, options = {}) {
      options.signal?.throwIfAborted()
      // a large one waits for the others of its kind first, and takes nobody's place meanwhile
      const lines = isFromAway(bytes) ? [placesOfAway] : isLarge(bytes) ? [placesOfLarge, places] : [places]
      const entered: typeof lines = []
      try {
        for (const line of lines) {
          await line.enter(options.signal)
          entered.push(line)
        }
        const answer = await answerOf(bytes, options)
        if (answer.ok || answer.why !== 'no_room') return answer
        // others may have filled the container
        return await alone(() => answerOf(bytes, options))
      } finally {
        for (const line of entered) line.leave()
      }
    },
  }
}
