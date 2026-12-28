/**
 * One try as the page sees it (STU-10): it asks about once a second for what is new, until the try is over. A step that comes again takes the
 * place of the one before, so nothing is asked for twice. After somebody stopped it, it looks a few times more: the Runtime tells then what it has cost.
 */
import type { TryResult, TrySaid, TryStep } from '@nexgile/agent-spec/studio-link'
import type { StudioTryLook } from '@nexgile/platform-client'
import type { StudioTryFile } from '@nexgile/platform-client'
import { retryAfterOf, statusOf } from '../../shell/errors'
import type { StudioClient } from '../home-store'

/** What a person says to a try. Its files are those of the page: of one that was handed in, the service knows the rest. */
export type SaidHere = WithFiles<TrySaid>
type WithFiles<T> = T extends { do: 'answer' | 'go_on' } ? Omit<T, 'files'> & { files?: StudioTryFile[] } : T

export interface SaidToTry extends Omit<StudioTryLook['said'][number], 'what'> {
  what: SaidHere
}
export interface SeenTry extends Omit<StudioTryLook, 'steps' | 'said' | 'result' | 'at' | 'more'> {
  /** In the order in which they began. */
  steps: readonly TryStep[]
  said: readonly SaidToTry[]
  result: TryResult | null
  /** False while the rest of its steps is still on its way. */
  isWhole: boolean
  /** The browser's time of the last answer. */
  seenAt: number
}
export interface TrySnapshot {
  seen: SeenTry | null
  /** Why the last question had no answer. The page goes on asking, except when nobody will ever answer. */
  error: unknown
}

export interface TryStoreDeps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  now?: () => number
  /** The pause between two questions while somebody looks. An answer that is written word by word needs a shorter one. */
  everyMs?: number
  /** Ends after `ms`, or when `signal` is aborted. */
  pause?(ms: number, signal: AbortSignal): Promise<void>
  isHidden?(): boolean
}

const EVERY_MS = 1_000
/** Nobody looks at the page. */
const HIDDEN_MS = 5_000
const LONGEST_MS = 30_000
/** The pauses before the looks at a try that was stopped while the page followed it. */
const AFTER_STOP_MS = [500, 1_000, 2_500, 5_000]

const pause = (ms: number, signal: AbortSignal): Promise<void> => new Promise((resolve) => {
  if (signal.aborted) return resolve()
  const timer = setTimeout(resolve, ms)
  signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
})

/** Asking again would bring the same: the try or the project is gone, or this person may not see it. */
export const isForGood = (error: unknown): boolean => {
  const status = statusOf(error) ?? 0
  return status >= 400 && status < 500 && status !== 408 && status !== 429
}

export class TryStore {
  private snapshot: TrySnapshot = { seen: null, error: null }
  private readonly listeners = new Set<() => void>()
  private readonly steps = new Map<number, TryStep>()
  private after = 0
  private running: AbortController | null = null
  /** Ends the pause between two questions. */
  private wake: (() => void) | null = null
  private looksAfterStop: number[] = []
  /** The try is over, and this was the last look at it. */
  isAtRest = false

  constructor(private readonly deps: TryStoreDeps, readonly tryId: string) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly getSnapshot = (): TrySnapshot => this.snapshot

  /** Asks until the try is over. The answer stops it; what is known stays. */
  start(): () => void {
    this.running?.abort()
    const stop = new AbortController()
    this.running = stop
    void this.ask(stop.signal)
    return () => stop.abort()
  }

  /** Asks at once, for example after the person said something. */
  readonly now = (): void => {
    if (this.wake) this.wake()
    else if (this.running === null) this.start()
  }

  /** All of a try that is over, as soon as it is here. Null: it is gone, or this person may not see it. */
  readWhole(signal: AbortSignal): Promise<SeenTry | null> {
    return new Promise((resolve) => {
      const end = (seen: SeenTry | null) => {
        leave()
        stop()
        resolve(seen)
      }
      const leave = this.subscribe(() => {
        const { seen, error } = this.snapshot
        if (error !== null && isForGood(error)) end(null)
        else if (error === null && seen?.isWhole) end(seen)
      })
      const stop = this.start()
      signal.addEventListener('abort', () => end(null), { once: true })
    })
  }

  private async ask(signal: AbortSignal): Promise<void> {
    const { client, params, now = Date.now, everyMs = EVERY_MS, isHidden = () => document.visibilityState === 'hidden' } = this.deps
    let failures = 0
    while (!signal.aborted) {
      let wait: number
      try {
        const look = await client.call('studio.tries.look', { params: { ...params, tryId: this.tryId }, query: { after: this.after } }, { signal })
        if (signal.aborted) return
        failures = 0
        this.after = look.at
        // platform-api read each of them with the same schemas when the Runtime brought it
        for (const { place, step } of look.steps) this.steps.set(place, step as unknown as TryStep)
        const { steps: _, said, result, at: __, more, ...rest } = look
        const steps = [...this.steps].sort(([a], [b]) => a - b).map(([, step]) => step)
        const isOver = look.try.endedAt !== null
        if (!isOver) this.looksAfterStop = [...AFTER_STOP_MS]
        else if (look.try.state !== 'stopped') this.looksAfterStop = []
        const again = isOver && !more ? this.looksAfterStop.shift() : undefined
        this.isAtRest = isOver && !more && again === undefined
        this.set({ seen: { ...rest, steps, said: said as unknown as SaidToTry[], result: result as unknown as TryResult | null, isWhole: !more, seenAt: now() }, error: null })
        if (more) continue
        if (isOver && again === undefined) break
        wait = again ?? (isHidden() ? HIDDEN_MS : everyMs)
      } catch (error) {
        if (signal.aborted) return
        this.set({ ...this.snapshot, error })
        if (isForGood(error)) break
        wait = statusOf(error) === 429 ? retryAfterOf(error) * 1_000 : Math.min(LONGEST_MS, EVERY_MS * 2 ** ++failures)
      }
      await this.pauseFor(wait, signal)
    }
    if (this.running?.signal === signal) this.running = null
  }

  private async pauseFor(ms: number, signal: AbortSignal): Promise<void> {
    const woken = new AbortController()
    this.wake = () => woken.abort()
    await (this.deps.pause ?? pause)(ms, AbortSignal.any([signal, woken.signal]))
    this.wake = null
  }

  private set(next: TrySnapshot): void {
    this.snapshot = next
    for (const listener of [...this.listeners]) listener()
  }
}
