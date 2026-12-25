/** What a person hears when an approval or a question does not take what they sent. */
import type { Problem } from '../contracts/index.ts'
import type { MayNot } from './who.ts'

/** Of a reason, and of a question that an approver asks back. In characters as a person counts them. */
export const LONGEST_REASON = 2_000

export type Refused = { kind: 'refused'; problem: Problem }
export const refused = (code: string, message: string): Refused => ({ kind: 'refused', problem: { code, message } })

export const MAY_NOT: Record<MayNot, string> = {
  not_here: 'Your account is not active here.',
  not_asked: 'This waits for people with another role.',
  not_yet: 'You stand in for this from the deadline on. Until then the others are asked.',
  own: 'You started this, or it happens in your name. Another person has to decide.',
  wanted: 'You asked for exactly this change. Another person has to decide.',
}
export const NOT_FOUND = refused('not_found', 'This does not exist any more.')

/** What is wrong with a sentence that a person wrote, or null. */
export function sentenceProblem(text: string): Refused | null {
  if ([...text].length > LONGEST_REASON) return refused('too_long', `This text is too long. It has at most ${LONGEST_REASON} characters.`)
  if (text.includes('\u0000')) return refused('bad_character', 'This text holds a character that cannot be saved. Write it again.')
  return null
}
