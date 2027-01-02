/**
 * An open page reads again when somebody else changed something. A reading that finds no server then (the network is away for a moment, the
 * server starts again) changes nothing on the page, which is right, and nobody said it: the page stood there with what was true before, until the
 * next change. So once there is a server again, everything on the page that follows the project reads once more, as after a drop of the stream.
 *
 * A reading that fails again and again is asked for less and less often: after 5 seconds, then 10 more, 20 more and so on, up to five
 * minutes. One that took too long may be slow in itself, and a service that is busy is asked for less: that begins with half a minute.
 */
import { useEffect } from 'react'
import { tellMissed } from '@nexgile/spec-editor/collab/events'
import { onMissedReading } from '../../shell/unread-answers'
import { onceAnswered } from './use-comes-back'

const FIRST_MS = 10_000
const SLOW_MS = 30_000
const LONGEST_MS = 5 * 60_000
/** Without a missed reading for so long after the last time, the next one is a new matter. */
const QUIET_MS = 60_000

export interface MissedReadsDeps {
  /** Everybody on the page reads again. */
  again(): void
  /** Calls `then` once the server answers, five seconds from now at the earliest. */
  answered(then: () => void): () => void
  after(ms: number, then: () => void): () => void
  now(): number
}

export class MissedReads {
  /** How long the next time waits beside the look for a server. */
  private wait = 0
  private toldAt = -Infinity
  private end: (() => void) | null = null

  constructor(private readonly deps: MissedReadsDeps) {}

  /** A reading of the page got no answer. */
  missed(isSlow: boolean): void {
    if (this.end) return
    if (this.deps.now() - this.toldAt > this.wait + QUIET_MS) this.wait = 0
    const ms = Math.max(this.wait, isSlow ? SLOW_MS : 0)
    const look = () => {
      this.end = this.deps.answered(() => {
        this.end = null
        this.toldAt = this.deps.now()
        this.wait = Math.min(LONGEST_MS, ms === 0 ? FIRST_MS : ms * 2)
        this.deps.again()
      })
    }
    if (ms === 0) look()
    else this.end = this.deps.after(ms, look)
  }

  stop(): void {
    this.end?.()
    this.end = null
  }
}

/** Once for the pages of a project. */
export function useMissedReads(): void {
  useEffect(() => {
    const reads = new MissedReads({
      again: () => tellMissed(),
      answered: (then) => onceAnswered(then),
      after: (ms, then) => {
        const timer = setTimeout(then, ms)
        return () => clearTimeout(timer)
      },
      now: () => performance.now(),
    })
    const off = onMissedReading((isSlow) => reads.missed(isSlow))
    return () => {
      off()
      reads.stop()
    }
  }, [])
}
