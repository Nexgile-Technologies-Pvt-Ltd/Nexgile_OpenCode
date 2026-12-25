/**
 * Connections that are used again. Each read has one of its own from its begin to its end, and a connection that did not end its read in
 * good order is thrown away. So nothing of one person's read can be left for the next one.
 */
import { SqlFailure } from './failure.ts'
import type { Session } from './driver.ts'

const IDLE_MS = 60_000

interface Waiter {
  take(): void
  leave(): void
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

  /** Runs `work` with a connection. Rejects with the reason of `signal` when none became free in time. */
  async use<T>(signal: AbortSignal, work: (session: Session) => Promise<T>): Promise<T> {
    await this.slot(signal)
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

  private async slot(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    if (this.isClosed) throw new SqlFailure('not_sent', 'closed', 'The Runtime is stopping.', false)
    if (this.inUse < this.atOnce) {
      this.inUse++
      return
    }
    await new Promise<void>((resolve, reject) => {
      const waiter: Waiter = {
        take: () => {
          signal.removeEventListener('abort', waiter.leave)
          this.inUse++
          resolve()
        },
        leave: () => {
          this.waiting.splice(this.waiting.indexOf(waiter), 1)
          reject(signal.reason as Error)
        },
      }
      signal.addEventListener('abort', waiter.leave, { once: true })
      this.waiting.push(waiter)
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
