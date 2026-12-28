/**
 * When each picture of a film is shown (CWK-5). An agent that uses an application thinks between two clicks for longer than the clicks take,
 * so a recording of it as it was is mostly a page that stands still. The film keeps what moves and cuts the rest: where nothing changes
 * for three seconds, one is left. A film that is longer than three minutes after that waits less between its pictures, never at the
 * price of a picture's order.
 */

export const FILM_LIMITS = {
  /** Where nothing changes for longer than this, `keptMs` of it are left. */
  stillMs: 3_000,
  keptMs: 1_000,
  /** The film is never longer. */
  maxMs: 180_000,
  /** Pictures a second, at most. */
  fps: 10,
} as const

/** What a browser showed from `at` on (ms of the recording). */
export interface Shot {
  at: number
  /** Which browser. */
  view: string
  /** The same for two pictures that look the same. */
  look: string
}

/**
 * Without what only blinks: a cursor in a field makes the page change twice a second and shows nothing new. A page that went there and back
 * once is kept; from then on, as long as it goes on between the same two looks, nothing is.
 */
export function withoutBlinking<T extends Shot>(shots: readonly T[]): T[] {
  const kept: T[] = []
  const seen = new Map<string, string[]>()
  for (const shot of shots) {
    const looks = seen.get(shot.view) ?? []
    seen.set(shot.view, looks)
    const [last, before, first] = [looks.at(-1), looks.at(-2), looks.at(-3)]
    if (shot.look === last) continue
    if (shot.look === before && last === first) continue
    looks.push(shot.look)
    if (looks.length > 3) looks.shift()
    kept.push(shot)
  }
  return kept
}

export class FilmClock {
  /** How long the film is. */
  readonly length: number
  private readonly raw: number[]
  private readonly cut: number[]

  /** `times`: when the pictures change, in order; `end`: when the recording ended. */
  constructor(times: readonly number[], end: number, limits: Partial<typeof FILM_LIMITS> = {}) {
    const { stillMs, keptMs, maxMs } = { ...FILM_LIMITS, ...limits }
    this.raw = times.length > 0 ? [...times, Math.max(end, times.at(-1)!)] : [0]
    const waits = this.raw.slice(1).map((time, i) => time - this.raw[i]!).map((ms) => (ms > stillMs ? keptMs : ms))
    const most = capFor(waits, maxMs)
    let at = 0
    this.cut = [0, ...waits.map((ms) => (at += Math.min(ms, most)))]
    this.length = at
  }

  /** Where in the film the moment `time` of the recording is. Within a wait that was cut, it lies as long before the next change as it did. */
  at(time: number): number {
    const i = this.after(time)
    if (i === 0) return 0
    if (i === this.raw.length) return this.length
    // behind the last change nothing comes any more: the picture stands
    if (i === this.raw.length - 1) return Math.min(this.length, this.cut[i - 1]! + time - this.raw[i - 1]!)
    return Math.max(this.cut[i - 1]!, this.cut[i]! - (this.raw[i]! - time))
  }

  /** Where to jump to for something that went on from `from` to `until`: the first change that it brought, or what stood there meanwhile. */
  jump(from: number, until = Number.POSITIVE_INFINITY): number {
    const i = this.after(from)
    return i < this.raw.length - 1 && this.raw[i]! <= until ? this.cut[i]! : this.at(from)
  }

  /** The first change after `time`. */
  private after(time: number): number {
    let [low, high] = [0, this.raw.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if (this.raw[middle]! <= time) low = middle + 1
      else high = middle
    }
    return low
  }
}

/** The longest wait with which all of them together take at most `max`. */
function capFor(waits: readonly number[], max: number): number {
  const total = (cap: number) => waits.reduce((sum, ms) => sum + Math.min(ms, cap), 0)
  if (total(Number.POSITIVE_INFINITY) <= max) return Number.POSITIVE_INFINITY
  let [low, high] = [0, Math.max(...waits)]
  for (let i = 0; i < 50; i++) {
    const middle = (low + high) / 2
    if (total(middle) <= max) low = middle
    else high = middle
  }
  return low
}

/** One picture of the film, and what changed in it: the newest look of each browser that changed within a frame's time. */
export interface FilmFrame<T> {
  at: number
  shots: T[]
}

export function framesOf<T extends Shot>(shots: readonly T[], clock: FilmClock, fps: number = FILM_LIMITS.fps): Array<FilmFrame<T>> {
  const frames: Array<FilmFrame<T>> = []
  let slot = -1
  for (const shot of shots) {
    const at = clock.at(shot.at)
    const its = Math.floor((at * fps) / 1000)
    const frame = frames.at(-1)
    if (!frame || its !== slot) frames.push({ at, shots: [shot] })
    else {
      frame.shots = [...frame.shots.filter((other) => other.view !== shot.view), shot]
      frame.at = at
    }
    slot = its
  }
  return frames
}
