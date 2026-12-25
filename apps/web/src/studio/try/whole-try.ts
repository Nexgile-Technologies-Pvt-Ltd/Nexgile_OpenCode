/**
 * A try that began at a step (STU-10) takes over what the try before it had done, and knows only what came since. A test begins at the beginning,
 * so this puts both together, as if one try had done all of it.
 */
import type { PackageModel } from '@nexgile/agent-spec/files'
import { stepsOf } from './standing'
import type { SeenTry } from './try-store'

export interface WholeTry {
  seen: SeenTry
  /** False: a try before it cannot be read any more, so what people answered there and what was done there is missing. */
  isComplete: boolean
}

export async function wholeTry(seen: SeenTry, model: PackageModel, read: (tryId: string) => Promise<SeenTry | null>): Promise<WholeTry> {
  const { try: one } = seen
  if (one.from === null) return { seen, isComplete: true }
  const before = one.from.tryId === null ? null : await read(one.from.tryId)
  if (!before) return { seen, isComplete: false }
  const { seen: earlier, isComplete } = await wholeTry(before, model, read)
  const taken = new Set(seen.steps.filter(({ state }) => state === 'taken_over').map(({ key }) => outerStep(key)))
  const known = stepsOf(model, one.start.id)
  // a loop is taken over as one step, with all that was done in it
  const wasTaken = ({ key }: { key: string }): boolean => {
    const id = outerStep(key)
    return taken.has(id) || (known.get(id)?.around ?? []).some((holder) => taken.has(holder.id))
  }
  return {
    isComplete,
    seen: {
      ...seen, try: { ...one, startedAt: earlier.try.startedAt }, said: [...earlier.said, ...seen.said],
      steps: [...earlier.steps.filter(wasTaken), ...seen.steps.filter((step) => !wasTaken(step))],
    },
  }
}

/** The step of the workflow itself in which this happened: `pay/2>assess/clerk/1` is a part of `pay`. */
const outerStep = (key: string): string => key.split(/[>/]/, 1)[0]!
