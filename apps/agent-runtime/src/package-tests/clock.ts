/**
 * The clock of a program that runs the tests of a package. It goes like every other one, and somebody can set it forward: a test in which
 * nobody answers for two days takes a moment.
 */
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { stepAtWork } from '@nexgile/agent-runtime/engine'

/** `setTimeout` takes 24.8 days at most, and does more at once. */
const LONGEST = 2 ** 31 - 1

interface Waiter {
  number: number
  time: number
  /** The step of a run whose work waits here, or null. */
  step: { runId: string; key: string } | null
  look(): void
}

/** A step that is at work and only waits until a time, such as the one between two looks at a system. */
export interface Pause {
  number: number
  until: Date
}

export class TestClock implements Clock {
  private aheadMs: number
  private count = 0
  private readonly waiters = new Set<Waiter>()

  /** `at`: the time with which it begins. That of the machine without it. */
  constructor(
    at?: Date,
    private readonly stepOf: typeof stepAtWork = stepAtWork,
  ) {
    this.aheadMs = at ? at.getTime() - Date.now() : 0
  }

  now(): Date {
    return new Date(Date.now() + this.aheadMs)
  }

  /** For signatures: a real service that a test asks, such as a model or a check of the company, refuses a request from the day after tomorrow. */
  machineNow(): Date {
    return new Date()
  }

  waitUntil(time: Date, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason)
      let timer: ReturnType<typeof setTimeout> | undefined
      const over = () => {
        clearTimeout(timer)
        this.waiters.delete(waiter)
        signal?.removeEventListener('abort', end)
      }
      const end = () => {
        over()
        reject(signal!.reason)
      }
      const waiter: Waiter = {
        number: ++this.count,
        time: time.getTime(),
        step: this.stepOf(),
        look: () => {
          clearTimeout(timer)
          const left = waiter.time - this.now().getTime()
          if (left > 0) {
            timer = setTimeout(waiter.look, Math.min(left, LONGEST))
            return
          }
          over()
          resolve()
        },
      }
      signal?.addEventListener('abort', end, { once: true })
      this.waiters.add(waiter)
      waiter.look()
    })
  }

  /** Never back: what was written down already would then be later than now. */
  goOnTo(time: Date): void {
    this.aheadMs += Math.max(0, time.getTime() - this.now().getTime())
    for (const waiter of [...this.waiters]) waiter.look()
  }

  /** The steps of a run whose work waits for a time now: by the key of the step, the wait that ends first. */
  pausesOf(runId: string): Map<string, Pause> {
    const pauses = new Map<string, Pause>()
    for (const { step, time, number } of this.waiters) {
      if (step?.runId !== runId) continue
      const known = pauses.get(step.key)
      if (!known || time < known.until.getTime()) pauses.set(step.key, { number, until: new Date(time) })
    }
    return pauses
  }
}

/** What waits for a time, and has nothing to do before it. */
interface Standing {
  until: Date
  /** Told how much time goes by at once, before it does: a system that wanted to do something in between does it. */
  passes(ms: number): Promise<void>
  goOn: PromiseWithResolvers<void>
}

/**
 * One time for all rooms of a program. It goes forward by itself only when every room waits: a deadline that comes while another room is at
 * work would be over there too.
 */
export class SharedTime {
  private rooms = 0
  private readonly standing = new Set<Standing>()
  private moving = false

  constructor(
    readonly clock: TestClock,
    /** Told after each jump. */
    private readonly onJump: () => void,
  ) {}

  /** A room is open from here on, until the answer is called. */
  enter(): () => void {
    let isIn = true
    this.rooms++
    return () => {
      if (!isIn) return
      isIn = false
      this.rooms--
      this.move()
    }
  }

  /** Sets the time while no room is open. */
  set(time: Date): void {
    this.clock.goOnTo(time)
    this.onJump()
  }

  /** Resolves when it is `until`. The room has nothing to do before. */
  async forwardTo(until: Date, passes: Standing['passes']): Promise<void> {
    if (until <= this.clock.now()) return
    const one: Standing = { until, passes, goOn: Promise.withResolvers() }
    this.standing.add(one)
    this.move()
    await one.goOn.promise
  }

  private move(): void {
    if (this.moving || this.standing.size === 0 || this.standing.size < this.rooms) return
    this.moving = true
    void this.jump().finally(() => {
      this.moving = false
      this.move()
    })
  }

  private async jump(): Promise<void> {
    const all = [...this.standing]
    const next = Math.min(...all.map(({ until }) => until.getTime()))
    const ms = next - this.clock.now().getTime()
    if (ms > 0) {
      const told = await Promise.allSettled(all.map((one) => one.passes(ms)))
      for (const [index, { status, ...result }] of told.entries()) if (status === 'rejected') this.leave(all[index]!, (one) => one.goOn.reject((result as { reason: unknown }).reason))
      this.clock.goOnTo(new Date(next))
      this.onJump()
    }
    const now = this.clock.now()
    for (const one of all) if (one.until <= now) this.leave(one, ({ goOn }) => goOn.resolve())
  }

  private leave(one: Standing, how: (one: Standing) => void): void {
    if (this.standing.delete(one)) how(one)
  }
}
