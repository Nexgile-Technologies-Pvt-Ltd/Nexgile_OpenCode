/**
 * Work on bytes that people or other programs have written, each time in a process of its own: a document, a package. Some of them are made
 * to do harm. Such a process has no secret in its environment, and it is ended when it takes too much time or memory. The Runtime goes on
 * meanwhile, with every other run, the inbox and the health check.
 */
import { dirname } from 'node:path'
import { endFirst, roomInContainer, usedBy } from './memory.ts'

export interface OwnProcessOptions {
  /** The program. It gets the bytes over its standard input, and answers over its standard output. */
  child: string
  /** So many are at work at the same time. The others wait. */
  atOnce: number
  mostMs: number
  /** In bytes. Only Linux tells how much a process has. */
  mostMemory: number
  /** For a test: how many bytes the container can still take. */
  room?: () => Promise<number | null>
}

export type OwnProcessAnswer =
  | { ok: true; said: string }
  /** `too_much`: it was ended. `broken`: it has ended by itself, and not as a program that is done. */
  | { ok: false; why: 'too_much' | 'broken' }

export interface OwnProcess {
  /** Rejects only when the signal ends it. */
  run(bytes: Uint8Array, options?: { args?: readonly string[]; signal?: AbortSignal }): Promise<OwnProcessAnswer>
}

const LOOK_MS = 100
/** So much of the container stays free for the Runtime. */
const KEPT_FREE = 128 * 1024 * 1024
/** A process that has less than this is not the one that fills the container. */
const LITTLE = 200 * 1024 * 1024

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
    const used = await Promise.all([...atWork].map(async (one) => ({ one, bytes: await usedBy(one.pid) })))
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

export function ownProcess({ child, atOnce, mostMs, mostMemory, room = roomInContainer }: OwnProcessOptions): OwnProcess {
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
  /** The place goes to the next one, or it is free. */
  const leave = () => {
    const next = waiting.shift()
    if (next) next()
    else open--
  }

  async function start(bytes: Uint8Array, args: readonly string[], signal: AbortSignal | undefined): Promise<OwnProcessAnswer | { ok: false; why: 'no_room' }> {
    signal?.throwIfAborted()
    const process = Bun.spawn([globalThis.process.execPath, child, ...args], {
      // away from the settings of the program for Bun, and without anything that the program knows
      cwd: dirname(child),
      env: { BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0', ...(globalThis.process.env.SystemRoot ? { SystemRoot: globalThis.process.env.SystemRoot } : {}) },
      stdin: bytes, stdout: 'pipe', stderr: 'ignore',
    })
    let ended: 'too_much' | 'no_room' | 'canceled' | null = null
    const end = (why: NonNullable<typeof ended>) => {
      ended ??= why
      atWork.delete(one)
      process.kill('SIGKILL')
    }
    const one: AtWork = { pid: process.pid, mostMemory, room, end, over: process.exited }
    atWork.add(one)
    void endFirst(process.pid)
    void look()
    const time = setTimeout(end, mostMs, 'too_much')
    const cancel = () => end('canceled')
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      const said = await new Response(process.stdout).text()
      const code = await process.exited
      signal?.throwIfAborted()
      // nobody here has ended it: that was the system, which had no memory left
      if (ended === null && process.signalCode === 'SIGKILL') return { ok: false, why: 'no_room' }
      if (ended === 'too_much' || ended === 'no_room') return { ok: false, why: ended }
      return code === 0 ? { ok: true, said } : { ok: false, why: 'broken' }
    } finally {
      atWork.delete(one)
      clearTimeout(time)
      signal?.removeEventListener('abort', cancel)
    }
  }

  return {
    async run(bytes, { args = [], signal } = {}) {
      signal?.throwIfAborted()
      await enter(signal)
      try {
        const answer = await start(bytes, args, signal)
        if (answer.ok || answer.why !== 'no_room') return answer as OwnProcessAnswer
        // others may have filled the container
        const again = await alone(() => start(bytes, args, signal))
        return again.ok || again.why !== 'no_room' ? (again as OwnProcessAnswer) : { ok: false, why: 'too_much' }
      } finally {
        leave()
      }
    },
  }
}
