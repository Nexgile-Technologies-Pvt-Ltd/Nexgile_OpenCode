/** When a test has no answer to something that was asked in it. */
import type { Failure } from './types.ts'

/** An agent hears these words too, so they say nothing of a test. Whoever reads the result gets `notes` in their place, which say what to write. */
export const NO_ANSWER_THERE = 'No answer to this is there.'

/** `notes`: what was asked and has no answer. What stands in a failure now is no note any more. */
export function sayingWhatIsMissing(failures: readonly Failure[], notes: readonly string[]): { failures: Failure[]; notes: string[] } {
  if (notes.length === 0 || !failures.some(({ message }) => message.includes(NO_ANSWER_THERE))) return { failures: [...failures], notes: [...notes] }
  return { failures: failures.map((one) => ({ ...one, message: one.message.replace(NO_ANSWER_THERE, () => notes.join(' ')) })), notes: [] }
}
