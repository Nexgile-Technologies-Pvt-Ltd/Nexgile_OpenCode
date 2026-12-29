/**
 * What a connected Runtime does for a page: it looks into a test database (DAT-4), or says which fields a system has (CNX-8). It is asked for, and
 * looked after until it is over. Who leaves the page and comes back finds it again by its id.
 */
import { retryAfterOf, statusOf } from '../../shell/errors'
import { makeOnce } from '../once'
import { isForGood } from '../try/try-store'

export interface Ordered {
  id: string
  state: 'waiting' | 'running' | 'done' | 'failed' | 'stopped'
}
export interface OrderSnapshot<Work extends Ordered> {
  work: Work | null
  /** It is being asked for: there is no work yet. */
  asking: boolean
  stopping: boolean
  /** Why it was not taken, could not be stopped, or is not heard of. What is known stays. */
  error: unknown
}
const NO_WORK = { work: null, asking: false, stopping: false, error: null } as const

export interface OrderCalls<Ask, Work> {
  ask(body: Ask, idempotencyKey: string): Promise<Work>
  look(workId: string, signal: AbortSignal): Promise<Work>
  stop(workId: string): Promise<Work>
}
export interface OrderStoreOptions {
  /** Ends early with the signal. */
  pause?(ms: number, signal: AbortSignal): Promise<void>
  isHidden?(): boolean
}

const EVERY_MS = 1_000
/** After so many looks nobody waits for the next second any more. */
const LATER = 30
const LATER_MS = 3_000
const LONGEST_MS = 30_000

const pause = (ms: number, signal: AbortSignal): Promise<void> => new Promise((resolve) => {
  if (signal.aborted) return resolve()
  const timer = setTimeout(resolve, ms)
  signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
})

export const isOver = ({ state }: Pick<Ordered, 'state'>): boolean => state === 'done' || state === 'failed' || state === 'stopped'

export class OrderStore<Ask extends object, Work extends Ordered> {
  private snapshot: OrderSnapshot<Work> = NO_WORK
  private readonly listeners = new Set<() => void>()
  private readonly once = makeOnce()
  private following: AbortController | null = null

  constructor(private readonly calls: OrderCalls<Ask, Work>, private readonly options: OrderStoreOptions = {}) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  readonly getSnapshot = (): OrderSnapshot<Work> => this.snapshot

  /** Null: it was not taken, and `error` says why. */
  async ask(body: Ask): Promise<Work | null> {
    if (this.snapshot.asking) return null
    this.leave()
    this.set({ ...NO_WORK, asking: true })
    try {
      const work = await this.once(body, (idempotencyKey) => this.calls.ask(body, idempotencyKey))
      this.set({ ...NO_WORK, work })
      this.follow(work.id)
      return work
    } catch (error) {
      this.set({ ...NO_WORK, error })
      return null
    }
  }

  /** Looks after a work until it is over. One that is looked after already goes on. */
  follow(id: string): void {
    if (this.snapshot.work?.id === id && (this.following !== null || isOver(this.snapshot.work))) return
    this.leave()
    if (this.snapshot.work?.id !== id) this.set(NO_WORK)
    const stop = new AbortController()
    this.following = stop
    void this.look(id, stop)
  }

  /** The page closes, or asks for something else. The Runtime goes on. */
  leave(): void {
    this.following?.abort()
    this.following = null
  }

  /** Another work is shown now, or none. */
  forget(): void {
    this.leave()
    if (this.snapshot !== NO_WORK) this.set(NO_WORK)
  }

  /** Reads again what could not be read. */
  again(id: string): void {
    this.leave()
    this.follow(id)
  }

  async stop(): Promise<void> {
    const { work } = this.snapshot
    if (!work || isOver(work) || this.snapshot.stopping) return
    this.set({ ...this.snapshot, stopping: true, error: null })
    try {
      const stopped = await this.calls.stop(work.id)
      this.leave()
      this.set({ ...NO_WORK, work: stopped })
    } catch (error) {
      this.set({ ...this.snapshot, stopping: false, error })
    }
  }

  private async look(id: string, stop: AbortController): Promise<void> {
    const { signal } = stop
    const { isHidden = () => document.visibilityState === 'hidden' } = this.options
    let failures = 0
    for (let looks = 0; !signal.aborted; looks++) {
      let wait: number
      try {
        const work = await this.calls.look(id, signal)
        if (signal.aborted) return
        failures = 0
        this.set({ ...this.snapshot, work, error: null })
        if (isOver(work)) break
        wait = isHidden() || looks > LATER ? LATER_MS : EVERY_MS
      } catch (error) {
        if (signal.aborted) return
        this.set({ ...this.snapshot, error })
        if (isForGood(error)) break
        wait = statusOf(error) === 429 ? retryAfterOf(error) * 1_000 : Math.min(LONGEST_MS, EVERY_MS * 2 ** ++failures)
      }
      await (this.options.pause ?? pause)(wait, signal)
    }
    if (this.following === stop) this.following = null
  }

  private set(next: OrderSnapshot<Work>): void {
    this.snapshot = next
    for (const listener of [...this.listeners]) listener()
  }
}
