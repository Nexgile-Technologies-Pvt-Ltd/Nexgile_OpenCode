/** For which step code works, wherever it was called from. It is a file of its own, so that whoever asks does not load the library of the engine. */
import { AsyncLocalStorage } from 'node:async_hooks'

export type StepAtWork = { runId: string; key: string }

/** One attempt of a step, from its begin until its result is kept. */
export class Attempt {
  /** Which one of the step it is, as the table of the steps counts them. Null: it has not begun yet. */
  number: number | null = null
  private isOver = false
  private readonly after: Array<() => void> = []

  /** Does this when the attempt is over, or at once when it is over already. */
  whenOver(work: () => void): void {
    if (this.isOver) work()
    else this.after.push(work)
  }

  end(): void {
    this.isOver = true
    for (const work of this.after.splice(0)) work()
  }
}

const atWork = new AsyncLocalStorage<{ step: StepAtWork; attempt?: Attempt }>()

/** The step for which this code works right now, or null outside of one. For what stands around the calls to the outside, such as a recording. */
export const stepAtWork = (): StepAtWork | null => atWork.getStore()?.step ?? null
/** The attempt of it. Null between two attempts too. */
export const attemptAtWork = (): Attempt | null => atWork.getStore()?.attempt ?? null

export const asStep = <T>(step: StepAtWork, work: () => T, attempt?: Attempt): T => atWork.run({ step, ...(attempt && { attempt }) }, work)

/** Does something that belongs to no step, although a step began it: a limit that would end the step is nothing that the step waits for. */
export const besideTheStep = <T>(work: () => T): T => atWork.exit(work)
