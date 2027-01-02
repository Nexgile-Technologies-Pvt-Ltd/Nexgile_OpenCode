/**
 * The parts of the program that work by themselves: the engine, the schedules, the watch over the business systems. The program
 * starts them in their order, asks them for `/health/ready`, and stops them when it ends.
 */
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { errorWords, type Log } from './log.ts'

export interface Part {
  /** A short word for the log and for `/health/ready`, such as `engine`. */
  name: string
  start(): Promise<void>
  /** Throws when the part cannot work now. Without it, the part has no say in whether the program is ready. */
  check?(): Promise<void>
  /**
   * Takes no new work at once, and lets what it does come to its end until `deadline`. What is not done then is left so that another
   * program, or the next start of this one, goes on with it.
   */
  stop(deadline: Date): Promise<void>
}

/** Looks for something new again and again, one look after the other. While the database is away, what was known holds: whoever looks says so. */
export function lookingPart(name: string, look: () => Promise<unknown>, everyMs: number, onStop?: () => void): Part {
  let timer: ReturnType<typeof setTimeout> | undefined
  let isStopped = false
  let looking: Promise<unknown> = Promise.resolve()
  const next = (): void => {
    timer = setTimeout(() => {
      looking = look().catch(() => {}).finally(() => {
        if (!isStopped) next()
      })
    }, everyMs)
  }
  return {
    name,
    async start() {
      next()
    },
    async stop() {
      isStopped = true
      onStop?.()
      clearTimeout(timer)
      await looking
    },
  }
}

/** How long running work may go on after the program was told to stop. */
export const STOP_MS = 30_000
/** What a part gets on top, to hand over what it did not finish. */
const HAND_OVER_MS = 2000

/** In so many areas at the same time a part begins, so that the start of a program with hundreds of areas does not take minutes where the database is some way off. */
export const AREAS_AT_ONCE = 6

/** Starts the parts one after the other. When one fails, those before it are stopped again, and its error is thrown. */
export async function startParts(parts: readonly Part[], log: Log, clock: Clock): Promise<void> {
  for (const [index, part] of parts.entries()) {
    try {
      await part.start()
      log.info('part_started', { part: part.name })
    } catch (err) {
      log.error('part_failed_to_start', { part: part.name, ...errorWords(err) })
      await stopParts(parts.slice(0, index), new Date(clock.now().getTime() + STOP_MS), log, clock)
      throw err
    }
  }
}

/** Stops all parts at the same time. It ends soon after the deadline, also when a part does not. Returns those that did not end. */
export async function stopParts(parts: readonly Part[], deadline: Date, log: Log, clock: Clock): Promise<string[]> {
  const late: string[] = []
  await Promise.all(
    parts.map(async (part) => {
      const over = new AbortController()
      try {
        const end = await Promise.race([
          part.stop(deadline).then(() => 'stopped' as const),
          clock.waitUntil(new Date(deadline.getTime() + HAND_OVER_MS), over.signal).then(() => 'late' as const),
        ])
        if (end === 'late') late.push(part.name)
        log[end === 'late' ? 'warn' : 'info'](end === 'late' ? 'part_did_not_stop' : 'part_stopped', { part: part.name })
      } catch (err) {
        late.push(part.name)
        log.error('part_failed_to_stop', { part: part.name, ...errorWords(err) })
      } finally {
        over.abort()
      }
    }),
  )
  return late
}
