/** How long something may take that goes on at the same time. */
import { pause } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'
import { besideTheStep } from './step-at-work.ts'

/**
 * Is over after `ms`, as `pause` is, and is no wait of the step that began it. The test of a package sets its clock forward as soon as a run only waits for a time:
 * a pause that stands beside work would be over at once then, and whatever needs a few milliseconds more than the rest would be too late. `signal`: the work is done.
 */
export const timeLimit = (clock: Clock, ms: number, signal?: AbortSignal): Promise<void> => besideTheStep(() => pause(clock, ms, signal))
