/**
 * A counting gate in front of a connection pool. Bun's `SQL` waits without limit for a free connection when every
 * connection is reserved by a transaction; the gate admits at most `max` transactions and makes the others wait at
 * most `acquireTimeoutMs`, then fails with `DbPoolTimeoutError` (answered 503 by the service).
 *
 * A connection that is free again goes to whoever holds the fewest (LST-4). One organisation that starts hundreds of threads at once would else have
 * all of them, and everybody else would wait behind everything it asked for. While nobody else waits it may have them all. Of those that hold the same,
 * it goes to the one whose request came first (`waited.ts`).
 */
import { DbPoolTimeoutError } from './errors.ts'
import { waitedSoFar } from './waited.ts'

interface Waiter {
  /** Whose transaction it is: an organisation, or '' for the platform's own. */
  of: string
  /** When it came; for the question of a request, when the request did. */
  since: number
  resolve(): void
  reject(err: Error): void
  timer: ReturnType<typeof setTimeout>
}

export class PoolGate {
  private active = 0
  private readonly queue: Waiter[] = []
  /** Connections that each one holds now. */
  private readonly held = new Map<string, number>()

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

  /** Wait for a slot; resolves with a release function. `of`: whose transaction it is. */
  async acquire(name: string, of = ''): Promise<() => void> {
    if (this.active < this.max) {
      this.active++
      this.hold(of, 1)
      this.changed()
      return this.releaser(of)
    }
    const waited = waitedSoFar()
    const before = waited?.ms() ?? 0
    const limitMs = Math.min(this.acquireTimeoutMs, (waited?.mostMs ?? Infinity) - before)
    if (limitMs <= 0) throw new DbPoolTimeoutError(name, Math.round(before))
    const started = performance.now()
    const done = waited?.begin()
    await new Promise<void>((resolve, reject) => {
      const waiter: Waiter = {
        of,
        since: waited?.begunAt ?? started,
        resolve,
        reject,
        timer: setTimeout(() => {
          const i = this.queue.indexOf(waiter)
          if (i >= 0) this.queue.splice(i, 1)
          this.changed()
          reject(new DbPoolTimeoutError(name, Math.round(performance.now() - started)))
        }, limitMs),
      }
      this.queue.push(waiter)
      this.changed()
    }).finally(done)
    return this.releaser(of)
  }

  private hold(of: string, more: 1 | -1): void {
    const now = (this.held.get(of) ?? 0) + more
    if (now > 0) this.held.set(of, now)
    else this.held.delete(of)
  }

  /** The one whose turn it is: who holds the fewest, and of those who came first. */
  private next(): Waiter | undefined {
    let [at, fewest, earliest] = [-1, Infinity, Infinity]
    for (const [i, { of, since }] of this.queue.entries()) {
      const holds = this.held.get(of) ?? 0
      if (holds < fewest || (holds === fewest && since < earliest)) [at, fewest, earliest] = [i, holds, since]
    }
    return at < 0 ? undefined : this.queue.splice(at, 1)[0]
  }

  private releaser(of: string): () => void {
    let released = false
    return () => {
      if (released) return
      released = true
      this.hold(of, -1)
      const next = this.next()
      if (next) {
        clearTimeout(next.timer)
        // at once, and not when it goes on: another connection may be free before that
        this.hold(next.of, 1)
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
