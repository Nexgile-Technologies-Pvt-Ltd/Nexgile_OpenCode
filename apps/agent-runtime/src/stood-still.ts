/**
 * Whether the Runtime itself has stood still. One thread does the work of everybody: while a single long calculation holds it, nobody gets a page, no call goes out and no sign of
 * life either, and afterwards those who waited read "too much to do now" although the database had nothing to do. No other line of the log can say it, because what would write
 * it stood still too. So a clock looks every half a second, and when it comes much too late, that is how long nothing went on.
 */
const LOOK_MS = 500
/** A person who presses a button begins to wonder about now. */
export const LEAST_MS = 2_000
/** After a line so long is counted, and told in the next one: a machine with too little of everything would write one every two seconds. */
const QUIET_MS = 60_000

export interface StoodStill {
  /** `own_work`: the Runtime was at work itself all that time. `no_processor`: the machine or the container gave it none, or stood still itself. */
  why: 'own_work' | 'no_processor'
  /** The longest of them. */
  ms: number
  times: number
  /** Of all of them together, as the next two. */
  allMs: number
  /** For which it had a processor. */
  processorMs: number
}

export interface StandstillOptions {
  tell(stood: StoodStill): void
  /** In milliseconds, from any moment on. It never jumps. */
  now?: () => number
  /** How long this process has had a processor so far, in milliseconds. */
  processorMs?: () => number
  every?: (look: () => void, ms: number) => () => void
}

const usedMs = (): number => {
  const { user, system } = process.cpuUsage()
  return (user + system) / 1000
}
const again = (look: () => void, ms: number): (() => void) => {
  const timer = setInterval(look, ms)
  // it holds up no end of the program
  timer.unref()
  return () => clearInterval(timer)
}

/** Looks from now on. The answer ends it. */
export function watchStandstill({ tell, now = () => performance.now(), processorMs = usedMs, every = again }: StandstillOptions): () => void {
  let last = { at: now(), used: processorMs() }
  let quietUntil = Number.NEGATIVE_INFINITY
  let seen: Omit<StoodStill, 'why'> | null = null
  const say = (at: number): void => {
    if (seen === null || at < quietUntil) return
    const { ms, times, allMs, processorMs: used } = seen
    seen = null
    quietUntil = at + QUIET_MS
    // one thread that works has a processor nearly all the time
    tell({ why: used >= allMs / 2 ? 'own_work' : 'no_processor', ms, times, allMs, processorMs: Math.min(used, allMs) })
  }
  return every(() => {
    const here = { at: now(), used: processorMs() }
    const late = Math.round(here.at - last.at - LOOK_MS)
    if (late >= LEAST_MS) {
      const before = seen ?? { ms: 0, times: 0, allMs: 0, processorMs: 0 }
      seen = { ms: Math.max(before.ms, late), times: before.times + 1, allMs: before.allMs + late, processorMs: before.processorMs + Math.round(here.used - last.used) }
    }
    last = here
    say(here.at)
  }, LOOK_MS)
}
