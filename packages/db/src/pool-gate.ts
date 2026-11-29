/**
 * A counting gate in front of a connection pool. Bun's `SQL` waits without limit for a free connection when every
 * connection is reserved by a transaction; the gate admits at most `max` transactions and makes the others wait at
 * most `acquireTimeoutMs`, then fails with `DbPoolTimeoutError` (answered 503 by the service).
 */
import { DbPoolTimeoutError } from './errors.ts'

interface Waiter {
  resolve(): void
  reject(err: Error): void
  timer: ReturnType<typeof setTimeout>
}

export class PoolGate {
  private active = 0
  private readonly queue: Waiter[] = []

  constructor(
    readonly max: number,
    readonly acquireTimeoutMs: number,
    private readonly onChange?: (inUse: number, waiting: number) => void,
  ) {
    if (!Number.isInteger(max) || max < 1) throw new Error('pool size must be a whole number of at least 1')
  }

  get inUse(): number {
    return this.active
  }

  get waiting(): number {
    return this.queue.length
  }

  /** Wait for a slot; resolves with a release function. */
  async acquire(name: string): Promise<() => void> {
    if (this.active < this.max) {
      this.active++
      this.changed()
      return this.releaser()
    }
    const started = Date.now()
    await new Promise<void>((resolve, reject) => {
      const waiter: Waiter = {
        resolve,
        reject,
        timer: setTimeout(() => {
          const i = this.queue.indexOf(waiter)
          if (i >= 0) this.queue.splice(i, 1)
          this.changed()
          reject(new DbPoolTimeoutError(name, Date.now() - started))
        }, this.acquireTimeoutMs),
      }
      this.queue.push(waiter)
      this.changed()
    })
    return this.releaser()
  }

  private releaser(): () => void {
    let released = false
    return () => {
      if (released) return
      released = true
      const next = this.queue.shift()
      if (next) {
        clearTimeout(next.timer)
        // the slot passes straight to the next waiter; `active` stays the same
        this.changed()
        next.resolve()
      } else {
        this.active--
        this.changed()
      }
    }
  }

  private changed(): void {
    this.onChange?.(this.active, this.queue.length)
  }
}
