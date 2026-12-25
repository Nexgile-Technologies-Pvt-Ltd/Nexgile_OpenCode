/** Finds how many cases a load installation carries (SHP-5): the highest rate at which the gateway stays fast and no work piles up. */
import { giveCases, untilQuiet } from './drive.ts'
import type { Installation } from './installation.ts'
import { openRuns } from './measure.ts'
import { speedBetween } from './scenario.ts'

/** The issue's limit: the time that the gateway adds to a call, at p95. */
export const GATEWAY_P95_MS = 100

export interface Step {
  ratePerSecond: number
  holds: boolean
}

/**
 * Raises the rate by `factor` until a step does not hold, then halves the distance `fine` times. Answers the highest rate that held, or null
 * when the first one did not. A rate is too much when it fails twice: one hiccup of a machine that others use too says nothing about it.
 */
export async function highestRate(once: (ratePerSecond: number) => Promise<boolean>, { from, factor = 1.5, most = 1_000, fine = 2 }: { from: number; factor?: number; most?: number; fine?: number }): Promise<number | null> {
  const step = async (rate: number): Promise<boolean> => (await once(rate)) || once(rate)
  let [holds, breaks]: [number | null, number | null] = [null, null]
  for (let rate = from; breaks === null && rate <= most; rate *= factor) {
    if (await step(rate)) holds = rate
    else breaks = rate
  }
  if (holds === null || breaks === null) return holds
  for (let left = fine; left > 0; left--) {
    const middle: number = (holds + breaks) / 2
    if (await step(middle)) holds = middle
    else breaks = middle
  }
  return holds
}

export interface Tried {
  ratePerSecond: number
  gatewayP95Ms: number | null
  /** Runs that were open when the last case was given. */
  open: number
  /** Starts that found no room, or that the API never took. */
  notTaken: number
  holds: boolean
}

/** A case takes about 3.5 seconds, and one in ten waits 2 seconds more. So many seconds of cases may be open: more is work that piles up. */
const OPEN_SECONDS = 8

export async function tryRate(installation: Installation, ratePerSecond: number, seconds: number, run: string): Promise<Tried> {
  const [began, warmMs] = [Date.now(), Math.min(10_000, (seconds * 1000) / 3)]
  const count = Math.max(1, Math.round(ratePerSecond * seconds))
  const given = await giveCases(installation, { ratePerSecond, count, run })
  const [until, open] = [new Date(), await openRuns(installation.owner)]
  const { gatewayP95: gatewayP95Ms } = await speedBetween(installation, new Date(began + warmMs), until)
  const notTaken = count - given.accepted.size
  const holds = gatewayP95Ms !== null && gatewayP95Ms <= GATEWAY_P95_MS && notTaken === 0 && open <= Math.max(10, ratePerSecond * OPEN_SECONDS)
  // the next step begins with nothing left of this one
  await untilQuiet(installation, 5 * 60_000)
  return { ratePerSecond: Math.round(ratePerSecond * 100) / 100, gatewayP95Ms, open, notTaken, holds }
}
