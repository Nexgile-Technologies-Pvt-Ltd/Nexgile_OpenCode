/**
 * Open-loop pacing (OPS-08's driver): work starts on a fixed schedule whether or not earlier work has answered, so a
 * slow server shows as latency, not as a lower request rate (no coordinated omission). A start that would exceed
 * `maxInFlight` is skipped and counted, so a run that could not keep up says so instead of quietly sending less.
 */
export interface PaceOptions {
  ratePerSecond: number
  durationMs: number
  maxInFlight: number
  /** Stops starting work once aborted (the run's phases decide when the load ends). */
  signal?: AbortSignal
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

export interface PaceOutcome {
  /** Work started. */
  started: number
  /** Starts skipped because `maxInFlight` were still running. */
  skipped: number
  /** Started per second over the run. */
  achievedPerSecond: number
}

export async function paced(options: PaceOptions, work: (index: number) => Promise<void>): Promise<PaceOutcome> {
  const now = options.now ?? (() => performance.now())
  const sleep = options.sleep ?? ((ms: number) => Bun.sleep(ms))
  if (!(options.ratePerSecond > 0) || !(options.durationMs > 0)) throw new Error('paced: rate and duration must be positive')
  const interval = 1000 / options.ratePerSecond
  const total = Math.floor(options.durationMs / interval)
  const start = now()
  const running = new Set<Promise<void>>()
  let started = 0
  let skipped = 0
  for (let i = 0; i < total; i++) {
    if (options.signal?.aborted) break
    const wait = start + i * interval - now()
    if (wait > 0) await sleep(Math.min(wait, options.signal ? 1_000 : wait))
    if (options.signal?.aborted) break
    if (start + i * interval - now() > 0) {
      i--
      continue
    }
    if (running.size >= options.maxInFlight) {
      skipped++
      continue
    }
    const p: Promise<void> = work(i)
      .catch(() => {})
      .finally(() => running.delete(p))
    running.add(p)
    started++
  }
  await Promise.all(running)
  const seconds = (options.signal?.aborted ? Math.max(1, now() - start) : Math.max(options.durationMs, now() - start)) / 1000
  return { started, skipped, achievedPerSecond: Math.round((started / seconds) * 100) / 100 }
}

/** Picks one of `weights`' keys with probability proportional to its weight, from `r` in [0, 1). */
export function pickWeighted<K extends string>(weights: Readonly<Record<K, number>>, r: number): K {
  const entries = Object.entries(weights) as Array<[K, number]>
  const total = entries.reduce((sum, [, w]) => sum + w, 0)
  let at = r * total
  for (const [key, w] of entries) {
    if (at < w) return key
    at -= w
  }
  return entries.at(-1)![0]
}
