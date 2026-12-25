import type { Clock } from '../contracts/index.ts'

/** Everything that promises have to do before the next timer is done. */
export const turn = (): Promise<void> => new Promise(resolve => setImmediate(resolve))

interface Waiting {
  time: number
  resolve(): void
}

/** A clock that stands still until a test moves it. */
export class ManualClock implements Clock {
  private time: number
  private waiting: Waiting[] = []

  constructor(start: Date | string = '2027-01-04T08:00:00.000Z') {
    this.time = new Date(start).getTime()
    if (Number.isNaN(this.time)) throw new RangeError(`Not a time: ${String(start)}`)
  }

  now(): Date {
    return new Date(this.time)
  }

  /** How many waits are open. */
  get open(): number {
    return this.waiting.length
  }

  /** The next time that somebody waits for, or null. */
  get next(): Date | null {
    return this.waiting.length === 0 ? null : new Date(this.waiting.reduce((first, { time }) => Math.min(first, time), Infinity))
  }

  waitUntil(time: Date, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason)
      if (time.getTime() <= this.time) return resolve()
      const wait: Waiting = {
        time: time.getTime(),
        resolve: () => {
          signal?.removeEventListener('abort', end)
          resolve()
        },
      }
      const end = () => {
        this.waiting = this.waiting.filter(one => one !== wait)
        reject(signal!.reason)
      }
      signal?.addEventListener('abort', end, { once: true })
      this.waiting.push(wait)
    })
  }

  /** Moves on by so many milliseconds. Every wait on the way ends at its own time, and what it sets off happens before the next one. */
  async advance(ms: number): Promise<void> {
    if (!(ms >= 0)) throw new RangeError('advance goes forwards; jump goes anywhere')
    const target = this.time + ms
    await turn()
    for (;;) {
      const next = this.waiting.filter(({ time }) => time <= target).sort((a, b) => a.time - b.time)[0]
      if (!next) break
      this.time = Math.max(this.time, next.time)
      this.end(next)
      await turn()
    }
    this.time = Math.max(this.time, target)
    await turn()
  }

  /** Sets the time at once, forwards or backwards, as a machine does whose clock was wrong. */
  async jump(to: Date | string): Promise<void> {
    this.time = new Date(to).getTime()
    for (const wait of this.waiting.filter(({ time }) => time <= this.time).sort((a, b) => a.time - b.time)) this.end(wait)
    await turn()
  }

  private end(wait: Waiting): void {
    this.waiting = this.waiting.filter(one => one !== wait)
    wait.resolve()
  }
}
