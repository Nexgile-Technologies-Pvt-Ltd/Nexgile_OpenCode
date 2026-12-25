/** How a run waits at a stop, wherever in the run it stands. */
import { continueSignal, type DurableContext } from '../contracts/index.ts'

/** After this time a stopped place asks again by itself, also when nobody has told it that the stop is over. */
const LOOK_AGAIN_MS = 600_000

/**
 * Waits until the stop is over, and never longer than until `deadline`. `step` is the place under which `Stops.covering` was asked. Whoever
 * comes back asks again, with `again: true`: another stop may hold, or it was only time to look.
 */
export async function untilContinued(ctx: Pick<DurableContext, 'now' | 'waitFor'>, stopId: string, step: string, deadline: Date | null = null): Promise<void> {
  const look = new Date(ctx.now().getTime() + LOOK_AGAIN_MS)
  await ctx.waitFor(continueSignal(stopId, step), { until: deadline !== null && deadline < look ? deadline : look })
}
