/**
 * The line in front of each site: how many pages of it are asked for at the same time, and how long it is left alone between two of them. One for all sources of a program, so
 * that two bases which read the same site are no more of a burden to it than one.
 */
import { pause } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'

export const AT_ONCE = 2
/** Without a word of the site, so long there is between two pages. */
export const USUAL_PAUSE_MS = 200
const TIRED_MS = 3_600_000
const MOST_KNOWN = 1_000

interface Line {
  running: number
  /** Nobody asks before this moment. */
  notBefore: number
  /** What its robots.txt asks for. Then there is one page at a time. */
  pauseMs: number | null
  /** It has said that it is too much: until this moment one page at a time, and slower. */
  tiredUntil: number
  waiting: Array<() => void>
}

export class Gates {
  private readonly lines = new Map<string, Line>()

  constructor(private readonly clock: Pick<Clock, 'now' | 'waitUntil'>, private readonly usualMs = USUAL_PAUSE_MS) {}

  private lineOf(host: string): Line {
    let line = this.lines.get(host)
    if (!line) {
      if (this.lines.size >= MOST_KNOWN) for (const [name, { running, waiting, notBefore }] of this.lines) if (running === 0 && waiting.length === 0 && notBefore <= this.clock.now().getTime()) this.lines.delete(name)
      this.lines.set(host, (line = { running: 0, notBefore: 0, pauseMs: null, tiredUntil: 0, waiting: [] }))
    }
    return line
  }

  /** What the robots.txt of the site says about its pauses. */
  keepPause(host: string, pauseMs: number | null): void {
    this.lineOf(host).pauseMs = pauseMs
  }

  /** So long the site is left alone between two answers. */
  pauseOf(host: string): number {
    const line = this.lineOf(host)
    return this.gapOf(line, this.clock.now().getTime())
  }

  /** Nobody asks this site for so long, and after that one page at a time. */
  rest(host: string, ms: number): void {
    const line = this.lineOf(host)
    const now = this.clock.now().getTime()
    line.notBefore = Math.max(line.notBefore, now + ms)
    line.tiredUntil = line.notBefore + TIRED_MS
  }

  /** Does the work when it is its turn. */
  async through<T>(host: string, signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    const line = this.lineOf(host)
    for (;;) {
      signal.throwIfAborted()
      const now = this.clock.now().getTime()
      const most = this.isSlow(line, now) ? 1 : AT_ONCE
      const left = line.notBefore - now
      if (line.running < most && left <= 0) break
      if (line.running < most) await pause(this.clock, left, signal)
      else await this.turnOf(line, signal)
    }
    line.running++
    const begun = this.clock.now().getTime()
    line.notBefore = begun + this.gapOf(line, begun)
    try {
      return await work()
    } finally {
      line.running--
      // with a pause of its own, the site is left alone from the end of the one page to the beginning of the next
      const ended = this.clock.now().getTime()
      if (this.isSlow(line, ended)) line.notBefore = Math.max(line.notBefore, ended + this.gapOf(line, ended))
      for (const next of line.waiting.splice(0)) next()
    }
  }

  private readonly isSlow = ({ pauseMs, tiredUntil }: Line, now: number): boolean => pauseMs !== null || tiredUntil > now
  private readonly gapOf = ({ pauseMs, tiredUntil }: Line, now: number): number => Math.max(pauseMs ?? this.usualMs, tiredUntil > now ? this.usualMs * 5 : 0)

  private turnOf(line: Line, signal: AbortSignal): Promise<void> {
    const { promise, resolve, reject } = Promise.withResolvers<void>()
    const end = () => reject(signal.reason as Error)
    signal.addEventListener('abort', end, { once: true })
    line.waiting.push(resolve)
    return promise.finally(() => {
      signal.removeEventListener('abort', end)
      const at = line.waiting.indexOf(resolve)
      if (at >= 0) line.waiting.splice(at, 1)
    })
  }
}
