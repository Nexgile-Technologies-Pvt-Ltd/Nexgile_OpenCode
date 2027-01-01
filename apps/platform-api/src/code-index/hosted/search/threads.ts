/**
 * The threads that search the files of the code index (WIS-1, worker.ts). A file belongs to one thread, so that it is open once: the one that its number says. A thread
 * starts with its first question and goes when nobody asked for a while. One that fails or says nothing in time is ended, its questions are answered `failed`, and the
 * next question starts a new one.
 */
import type { FromThread, ThreadAnswers, ThreadAsk, ThreadLimits, ThreadProblem, ToThread } from './messages.ts'

/** What a thread is to the one who asks; a test gives its own. */
export interface ThreadLike {
  postMessage(message: ToThread): void
  terminate(): void
  onmessage: ((event: MessageEvent<FromThread>) => void) | null
  onerror: ((event: ErrorEvent) => void) | null
}

export type Answered<D extends ThreadAsk['do']> = { answer: ThreadAnswers[D] } | { problem: ThreadProblem; detail?: string }

/** A thread that has not answered so long after a question's end is stuck. */
const STUCK_MS = 15_000

interface Slot {
  thread: ThreadLike | null
  asked: Map<number, { until: number; done(answered: Answered<ThreadAsk['do']>): void }>
  usedAt: number
}

export class Threads {
  private readonly slots: Slot[]
  private n = 0
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(private readonly o: { count: number; limits: ThreadLimits; idleMs: number; create?: () => ThreadLike; onEnded?: (why: 'failed' | 'stuck') => void }) {
    this.slots = Array.from({ length: o.count }, () => ({ thread: null, asked: new Map(), usedAt: 0 }))
  }

  /** Never throws: what went wrong is an answer. */
  ask<A extends ThreadAsk>(ask: A): Promise<Answered<A['do']>> {
    const slot = this.slots[numberOf(ask.file.id) % this.slots.length]!
    return new Promise((resolve) => {
      const n = ++this.n
      slot.usedAt = Date.now()
      slot.asked.set(n, { until: ask.until, done: resolve as (answered: Answered<ThreadAsk['do']>) => void })
      try {
        this.threadOf(slot).postMessage({ ...ask, n })
      } catch {
        this.end(slot, 'failed')
      }
    })
  }

  /** These files are not on the disk any more. */
  drop(ids: string[]): void {
    for (const { thread } of this.slots) thread?.postMessage({ drop: ids })
  }

  /** Threads that run. */
  get running(): number {
    return this.slots.filter((slot) => slot.thread).length
  }

  close(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    for (const slot of this.slots) this.end(slot, null)
  }

  private threadOf(slot: Slot): ThreadLike {
    if (slot.thread) return slot.thread
    const thread: ThreadLike = this.o.create?.() ?? (new Worker(new URL('./worker.ts', import.meta.url).href) as unknown as ThreadLike)
    slot.thread = thread
    thread.onmessage = ({ data }) => {
      const asked = slot.asked.get(data.n)
      slot.asked.delete(data.n)
      asked?.done('problem' in data ? { problem: data.problem, ...(data.detail ? { detail: data.detail } : {}) } : { answer: data.answer as never })
    }
    thread.onerror = (event) => {
      event.preventDefault?.()
      if (slot.thread === thread) this.end(slot, 'failed')
    }
    thread.postMessage({ limits: this.o.limits })
    if (!this.timer) {
      this.timer = setInterval(() => this.look(), 5_000)
      this.timer.unref?.()
    }
    return thread
  }

  private look(): void {
    const now = Date.now()
    for (const slot of this.slots) {
      if (!slot.thread) continue
      if ([...slot.asked.values()].some((asked) => now > asked.until + STUCK_MS)) this.end(slot, 'stuck')
      else if (slot.asked.size === 0 && now - slot.usedAt > this.o.idleMs) this.end(slot, null)
    }
    if (this.running === 0 && this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  private end(slot: Slot, why: 'failed' | 'stuck' | null): void {
    const { thread } = slot
    slot.thread = null
    if (thread) {
      thread.onmessage = null
      thread.onerror = null
      thread.terminate()
    }
    if (why) this.o.onEnded?.(why)
    const asked = [...slot.asked.values()]
    slot.asked.clear()
    for (const { done } of asked) done({ problem: 'failed', detail: why ?? 'closed' })
  }
}

/** A number of an id that is spread evenly. */
export function numberOf(id: string): number {
  let hash = 2_166_136_261
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16_777_619) >>> 0
  return hash
}
