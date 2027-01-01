/**
 * Connections that are used again. Each read has one of its own from its begin to its end, and a connection that did not end its read in
 * good order is thrown away. So nothing of one person's read can be left for the next one.
 */
import { inWords } from '../deadline.ts'
import { SqlFailure } from './failure.ts'
import type { Session } from './driver.ts'

const IDLE_MS = 60_000

interface Waiter {
  take(): void
}

export class SessionPool {
  private readonly idle: Array<{ session: Session; timer: ReturnType<typeof setTimeout> }> = []
  private readonly waiting: Waiter[] = []
  private inUse = 0
  private isClosed = false

  constructor(
    private readonly atOnce: number,
    /** Opens a connection, or rejects with a `SqlFailure`. */
    private readonly open: (signal: AbortSignal) => Promise<Session>,
  ) {}

  /** At this moment: connections that are open, and questions that wait because all of them have one. */
  now(): { open: number; waiting: number } {
    return { open: this.inUse + this.idle.length, waiting: this.waiting.length }
  }

  /** Runs `work` with a connection. Rejects when none became free within `mayWaitMs`, and with the reason of `signal`. */
  async use<T>(signal: AbortSignal, work: (session: Session) => Promise<T>, mayWaitMs = Infinity): Promise<T> {
    await this.slot(signal, mayWaitMs)
    let session: Session | null = null
    try {
      session = this.take() ?? (await this.open(signal))
      return await work(session)
    } finally {
      if (session) this.give(session)
      this.inUse--
      this.waiting.shift()?.take()
    }
  }

  private take(): Session | null {
    for (let entry = this.idle.pop(); entry; entry = this.idle.pop()) {
      clearTimeout(entry.timer)
      if (entry.session.usable) return entry.session
      entry.session.destroy()
    }
    return null
  }

  private give(session: Session): void {
    if (this.isClosed || !session.usable) return session.destroy()
    const timer = setTimeout(() => {
      const index = this.idle.findIndex((entry) => entry.session === session)
      if (index >= 0) this.idle.splice(index, 1)
      session.destroy()
    }, IDLE_MS)
    timer.unref?.()
    this.idle.push({ session, timer })
  }

  private async slot(signal: AbortSignal, mayWaitMs: number): Promise<void> {
    signal.throwIfAborted()
    if (this.isClosed) throw new SqlFailure('not_sent', 'closed', 'The Runtime is stopping.', false)
    if (this.inUse < this.atOnce) {
      this.inUse++
      return
    }
    await new Promise<void>((resolve, reject) => {
      let late: ReturnType<typeof setTimeout> | undefined
      const end = () => {
        clearTimeout(late)
        signal.removeEventListener('abort', canceled)
      }
      const leave = (reason: Error) => {
        end()
        this.waiting.splice(this.waiting.indexOf(waiter), 1)
        reject(reason)
      }
      const canceled = () => leave(signal.reason as Error)
      const waiter: Waiter = {
        take: () => {
          end()
          this.inUse++
          resolve()
        },
      }
      signal.addEventListener('abort', canceled, { once: true })
      this.waiting.push(waiter)
      if (mayWaitMs === Infinity) return
      late = setTimeout(() => {
        const open = `${this.atOnce} ${this.atOnce === 1 ? 'read was' : 'reads were'} open`
        leave(new SqlFailure('not_sent', 'too_many_calls', `The database was not asked: ${open}, and the connection takes no more at a time. Its turn did not come within ${inWords(mayWaitMs)}.`, false))
      }, mayWaitMs)
    })
  }

  /** Ends the connections that nobody uses. A read that runs ends first, and its connection after it. */
  close(): void {
    this.isClosed = true
    for (const { session, timer } of this.idle.splice(0)) {
      clearTimeout(timer)
      session.destroy()
    }
  }
}
