/**
 * A process of its own with which this program talks while it works: it gets its bytes piece by piece, for example the rows of a source that is slow, and says something in between. Each
 * piece of work has a process for itself, which is ended after it, so nothing of one is there for the next. Some have begun before they are needed: then a small piece of work does not
 * wait for a program that starts. The limits are those of `ownProcess`.
 */
import { dirname } from 'node:path'
import type { FileSink, Subprocess } from 'bun'
import { comesSecond, endFirst, roomInContainer } from './memory.ts'
import { atRest, atWork, type AtWork, look, MOST_WITH_WAITING_MS, placesFor, TOLD_TO_STOP, WorkTime } from './watch.ts'

export interface TalkOptions {
  /** The program. It says a line when it is ready, and then hears its work over the standard input. */
  child: string
  /** So many have work at the same time. The others wait in their order. */
  atOnce: number
  /** So many have begun and wait for work, from the first piece of work on. */
  ready: number
  /** When nobody has work for so long, those that wait are ended. */
  readyMs?: number
  /** So long it may work. The time stands still while it waits for what it gets. */
  mostMs: number
  /** So long at the most, also when all of it is waiting. */
  mostWithWaitingMs?: number
  /** In bytes. Only Linux tells how much a process has. */
  mostMemory: number
  /** So many bytes it may say in one line. */
  longestLine?: number
  /** It is no secret: other programs of this machine can see it. */
  env?: Readonly<Record<string, string>>
  /** For a test: how many bytes the container can still take. */
  room?: () => Promise<number | null>
}

export interface Talk {
  /** Resolves when the process has room for more. */
  send(bytes: Uint8Array): Promise<void>
  /** The next line that the process says. */
  hear(): Promise<string>
  /** Never resolves, and rejects when the process is gone: for whoever waits for somebody else meanwhile. */
  gone: Promise<never>
}

/**
 * `too_much`: it took more memory than one may. `too_long`: the same for the time. `no_room`: the machine or the container had no memory left for it. `stopped`: somebody told it to stop,
 * as with an update of the machine. `broken`: it has ended by itself, or said something that is no answer.
 */
export type TalkAnswer<T> = { ok: true; value: T } | { ok: false; why: 'too_much' | 'too_long' | 'no_room' | 'stopped' | 'broken' }
type Why = Extract<TalkAnswer<unknown>, { ok: false }>['why']

export interface TalkingProcess {
  /** Rejects when the signal ends it, and with the error of `work`. When the process is gone, what `work` waits for rejects, and the answer says why. */
  talk<T>(work: (talk: Talk) => Promise<T>, options?: { signal?: AbortSignal }): Promise<TalkAnswer<T>>
  /** Lets those begin that wait for work. Nobody has to call it: the first piece of work does. */
  warm(): void
  /** Ends those that wait for work. */
  rest(): void
  /** How much there is to do at this moment: work that has a process, work that waits for one, and processes that wait for work. */
  now(): { atWork: number; waiting: number; ready: number }
}

const READY_MS = 5 * 60_000
const LONGEST_LINE = 64 * 1024 * 1024

/** What `work` gets when its process is gone. Why, the answer of `talk` says. */
class Gone extends Error {
  override name = 'Gone'
}

/** The lines that a process says. */
class Lines {
  private readonly reader: ReadableStreamDefaultReader<Uint8Array>
  private readonly pieces: Uint8Array[] = []
  private length = 0
  private rest: Uint8Array = new Uint8Array(0)

  constructor(said: ReadableStream<Uint8Array>, private readonly longest: number) {
    this.reader = said.getReader() as ReadableStreamDefaultReader<Uint8Array>
  }

  /** Null: there is none any more. */
  async next(): Promise<string | null> {
    for (;;) {
      const end = this.rest.indexOf(0x0a)
      this.pieces.push(end < 0 ? this.rest : this.rest.subarray(0, end))
      this.length += end < 0 ? this.rest.length : end
      if (this.length > this.longest) throw new Gone('It has said too much.')
      if (end >= 0) {
        this.rest = this.rest.subarray(end + 1)
        const line = Buffer.concat(this.pieces).toString('utf8')
        this.pieces.length = 0
        this.length = 0
        return line
      }
      const { done, value } = await this.reader.read()
      if (done) return null
      this.rest = value
    }
  }
}

type Begun = Subprocess<'pipe', 'pipe', 'ignore'>
const isThere = ({ exitCode, signalCode }: Begun): boolean => exitCode === null && signalCode === null

export function talkingProcess({ child, atOnce, ready, readyMs = READY_MS, mostMs, mostWithWaitingMs = MOST_WITH_WAITING_MS, mostMemory, longestLine = LONGEST_LINE, env = {}, room = roomInContainer }: TalkOptions): TalkingProcess {
  const places = placesFor(atOnce)
  let waiting: Begun[] = []
  let last: Timer | undefined

  function begin(): Begun {
    const process = Bun.spawn([globalThis.process.execPath, child], {
      // away from the settings of the program for Bun, and without anything that the program knows
      cwd: dirname(child),
      env: { ...env, BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0', ...(globalThis.process.env.SystemRoot ? { SystemRoot: globalThis.process.env.SystemRoot } : {}) },
      stdin: 'pipe', stdout: 'pipe', stderr: 'ignore',
    })
    comesSecond(process.pid)
    void endFirst(process.pid)
    return process
  }

  function rest(): void {
    clearTimeout(last)
    atRest.delete(rest)
    for (const one of waiting) one.kill('SIGKILL')
    waiting = []
  }

  function warm(): void {
    clearTimeout(last)
    last = setTimeout(rest, readyMs)
    last.unref()
    waiting = waiting.filter(isThere)
    while (waiting.length < ready) {
      const one = begin()
      // whoever waits for work holds nobody up who wants to end. Therefore nobody listens to it either: its first line lies in the pipe until it has work
      one.unref()
      waiting.push(one)
    }
    if (waiting.length > 0) atRest.add(rest)
  }

  /** One that waits, or a new one. */
  function next(): Begun {
    const found = waiting.find(isThere)
    if (!found) return begin()
    waiting.splice(waiting.indexOf(found), 1)
    found.ref()
    return found
  }

  async function withOne<T>(work: (talk: Talk) => Promise<T>, signal: AbortSignal | undefined): Promise<TalkAnswer<T>> {
    signal?.throwIfAborted()
    const process = next()
    warm()
    const lines = new Lines(process.stdout, longestLine)
    const kill = () => process.kill('SIGKILL')
    let ended: Why | 'canceled' | null = null
    const { promise: gone, reject } = Promise.withResolvers<never>()
    gone.catch(() => {})
    const end = (why: NonNullable<typeof ended>) => {
      ended ??= why
      atWork.delete(one)
      kill()
      reject(new Gone())
    }
    const one: AtWork = { pid: process.pid, mostMemory, room, end, over: process.exited }
    atWork.add(one)
    void look()
    void process.exited.then(() => reject(new Gone()))
    const time = new WorkTime(mostMs, () => end('too_long'), mostWithWaitingMs)
    const cancel = () => end('canceled')
    signal?.addEventListener('abort', cancel, { once: true })
    /** How many of its calls wait for the process. While there is none, the process waits for us. */
    let asked = 1
    const atItsTurn = async <R>(what: () => Promise<R>): Promise<R> => {
      if (asked++ === 0) time.goOn()
      try {
        return await what()
      } finally {
        if (--asked === 0) time.standStill()
      }
    }
    try {
      const into = process.stdin as FileSink
      const talk: Talk = {
        gone,
        send: (bytes) => atItsTurn(async () => {
          try {
            // what does not go into the pipe at once is a promise, whatever its type says. When the process has just died it fails, `flush` knows nothing of it, and a promise that fails unheard ends a program
            void Promise.resolve(into.write(bytes)).catch(() => {})
            await Promise.race([into.flush(), gone])
          } catch {
            // it has ended, and `gone` says so
            await gone
          }
        }),
        hear: () => atItsTurn(async () => {
          const line = await lines.next()
          return line ?? gone
        }),
      }
      // its first line: it is ready
      if ((await lines.next()) === null) await gone
      asked--
      time.standStill()
      return { ok: true, value: await work(talk) }
    } catch (error) {
      if (!(error instanceof Gone)) throw error
      signal?.throwIfAborted()
      // it has said too much: then it is still there
      const code = await Promise.race([process.exited, Bun.sleep(0).then(() => null)])
      const why = ended as typeof ended
      if (why !== null && why !== 'canceled') return { ok: false, why: why === 'broken' ? whyOf(process.signalCode) : why }
      return { ok: false, why: code === null ? 'broken' : whyOf(process.signalCode) }
    } finally {
      atWork.delete(one)
      time.over()
      signal?.removeEventListener('abort', cancel)
      // nothing of this piece of work is there for the next one
      kill()
    }
  }

  return {
    warm,
    rest,
    now: () => { const { taken, waiting: line } = places.now(); return { atWork: taken, waiting: line, ready: waiting.filter(isThere).length } },
    async talk(work, { signal } = {}) {
      signal?.throwIfAborted()
      await places.enter(signal)
      try {
        return await withOne(work, signal)
      } finally {
        places.leave()
      }
    },
  }
}

/** Nobody here has ended it. `SIGKILL` was the system, which had no memory left. */
const whyOf = (signal: string | null): Why => (signal === 'SIGKILL' ? 'no_room' : TOLD_TO_STOP.has(signal) ? 'stopped' : 'broken')
