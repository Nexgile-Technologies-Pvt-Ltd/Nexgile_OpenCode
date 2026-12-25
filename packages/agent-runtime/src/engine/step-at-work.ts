/** For which step code works, wherever it was called from. It is a file of its own, so that whoever asks does not load the library of the engine. */
import { AsyncLocalStorage } from 'node:async_hooks'

export type StepAtWork = { runId: string; key: string }

const atWork = new AsyncLocalStorage<StepAtWork>()

/** The step for which this code works right now, or null outside of one. For what stands around the calls to the outside, such as a recording. */
export const stepAtWork = (): StepAtWork | null => atWork.getStore() ?? null

export const asStep = <T>(step: StepAtWork, work: () => T): T => atWork.run(step, work)

/** Does something that belongs to no step, although a step began it: a limit that would end the step is nothing that the step waits for. */
export const besideTheStep = <T>(work: () => T): T => atWork.exit(work)
