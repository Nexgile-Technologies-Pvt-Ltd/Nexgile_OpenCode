/** What all processes of this program have in common while they work on something: who has taken too much memory or time, and who goes first when there is too little for all. */
import { usedByAll } from './memory.ts'

const LOOK_MS = 100
/** So much of the container stays free for the Runtime. */
const KEPT_FREE = 128 * 1024 * 1024
/** A process that has less than this is not the one that fills the container. */
const LITTLE = 200 * 1024 * 1024

/**
 * With these a machine, or a person at a terminal, tells a program to stop, and all that it has started with it: an update of the machine, Ctrl+C.
 * They say nothing about the bytes. One that brings its process down ends it in another way.
 */
export const TOLD_TO_STOP: ReadonlySet<string | null> = new Set(['SIGTERM', 'SIGINT', 'SIGHUP', 'SIGQUIT'])

/** With a file from away: so long at the most, also when all of it is waiting. */
export const MOST_WITH_WAITING_MS = 10 * 60_000

/** One that is at work. All of this program share the memory of one container, whatever they do. */
export interface AtWork {
  pid: number
  mostMemory: number
  room: () => Promise<number | null>
  end(why: 'too_much' | 'no_room'): void
  over: Promise<unknown>
}
export const atWork = new Set<AtWork>()
/** Ends those that have begun and wait for work (`talk.ts`). They go before anybody who has work. */
export const atRest = new Set<() => void>()
let looking = false

export async function look(): Promise<void> {
  if (looking) return
  looking = true
  while (atWork.size > 0) {
    const used = await Promise.all([...atWork].map(async (one) => ({ one, bytes: await usedByAll(one.pid) })))
    for (const { one, bytes } of used) if (bytes > one.mostMemory) one.end('too_much')
    const largest = used.filter(({ one, bytes }) => atWork.has(one) && bytes > LITTLE).sort((a, b) => b.bytes - a.bytes)[0]
    const room = largest ? await largest.one.room() : null
    if (room !== null && room < KEPT_FREE && atRest.size > 0) {
      for (const end of atRest) end()
    } else if (room !== null && room < KEPT_FREE) {
      largest!.one.end('no_room')
      // its memory is free only when it is gone, and until then the next one would be ended for it too
      await Promise.race([largest!.one.over, Bun.sleep(1_000)])
    }
    await Bun.sleep(LOOK_MS)
  }
  looking = false
}

/** So many at the same moment. The others wait in their order. */
export function placesFor(atOnce: number): { enter(signal: AbortSignal | undefined): Promise<void>; leave(): void; now(): { taken: number; waiting: number } } {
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
    now: () => ({ taken: open, waiting: waiting.length }),
    /** The place goes to the next one, or it is free. */
    leave() {
      const next = waiting.shift()
      if (next) next()
      else open--
    },
  }
}

/** Ends something when it was at work for so long. While it waits for bytes, the time stands still. */
export class WorkTime {
  private timer: Timer | undefined
  private since = 0
  private readonly last: Timer | undefined

  /** `mostWithWaiting`: so long at the most, also when all of it is waiting. Null: it never waits. */
  constructor(private left: number, private readonly end: () => void, mostWithWaiting: number | null) {
    if (mostWithWaiting !== null) this.last = setTimeout(end, mostWithWaiting)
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
