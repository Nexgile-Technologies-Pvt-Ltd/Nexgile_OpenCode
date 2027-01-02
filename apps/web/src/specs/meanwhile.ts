/** Two people write in the same field (#2523): what a form of one field says when somebody else was faster. A form of several fields shows `BothChanged`. */
import { startOf } from '@nexgile/agent-spec/cut'
import { written } from '@nexgile/agent-spec/signs'
import { writtenMeanwhile } from '../shell/opened'
import type { SpecsProblem } from './specs-errors'

/** More of it than that is no sentence any more. */
const WORDS_SHOWN = 200

/** What stands there now, and that the next save puts this person's words in its place. Null: the refusal is about something else. */
export function changedTo(error: unknown, field: string, wordsOf: (now: unknown) => string = String): SpecsProblem | null {
  const now = writtenMeanwhile(error)
  if (now === null || !(field in now)) return null
  const there = now[field] ?? ''
  if (there === '') return { key: 'specs.meanwhile.takenBack' }
  const words = wordsOf(there)
  return { key: 'specs.meanwhile.changedTo', values: { now: written(words.length > WORDS_SHOWN ? `${startOf(words, WORDS_SHOWN)}…` : words) } }
}
