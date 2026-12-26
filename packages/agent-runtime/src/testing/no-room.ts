/** Three large answers are in the memory already, so there is no room for another one. */
import { NoRoom, onlyReads, roomForLarge } from '../engine/large.ts'
import { asStep, Attempt } from '../engine/step-at-work.ts'

/** Does it as one attempt of a step. */
export const inStep = <T>(work: () => T, attempt = new Attempt()): T => asStep({ runId: 'r', key: 's' }, work, attempt)

/** Each of the three goes with its own `end`. */
export function noRoom(): Attempt[] {
  const others = [new Attempt(), new Attempt(), new Attempt()]
  for (const other of others) inStep(() => (onlyReads(), roomForLarge()), other)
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
