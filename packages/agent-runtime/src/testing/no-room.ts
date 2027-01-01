/** Three large answers are in the memory already, so there is no room for another one. */
import { NoRoom, onlyReads, roomForLarge } from '../engine/large.ts'
import { asStep, Attempt } from '../engine/step-at-work.ts'

const STEP = { runId: 'r', key: 's' }

/** Does it as one attempt of a step. Without an attempt of the caller it is over with the work: its room would be missing in the next test file. */
export async function inStep<T>(work: () => T | Promise<T>, attempt?: Attempt): Promise<T> {
  const mine = attempt ?? new Attempt()
  try {
    return await asStep(STEP, work, mine)
  } finally {
    if (!attempt) mine.end()
  }
}

/** Each of the three goes with its own `end`. */
export function noRoom(): Attempt[] {
  const others = [new Attempt(), new Attempt(), new Attempt()]
  for (const other of others) asStep(STEP, () => (onlyReads(), roomForLarge()), other)
  return others
}

/** What became of it: the kind of its result, or `NoRoom`. */
export const endOf = (work: Promise<{ kind: string }>): Promise<string> =>
  work.then(
    ({ kind }) => kind,
    (error: unknown) => {
      if (error instanceof NoRoom) return 'NoRoom'
      throw error
    },
  )
