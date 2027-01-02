/** What a person hears when an approval or a question does not take what they sent. */
import { wordsForHarms } from '../content-checks/harm/held.ts'
import { saysBroken, saysToWriter } from '../content-checks/judged/words.ts'
import type { ContentNote } from '../content-checks/note.ts'
import type { Json, Problem } from '../contracts/index.ts'
import { isSaveable } from '../store/index.ts'
import type { MayNot } from './who.ts'

/** Of a reason, and of a question that an approver asks back. In characters as a person counts them. */
export const LONGEST_REASON = 2_000

/** Every way in which a person or the gateway hears no. A page has words of its own for each, in the language of the person. */
export const INBOX_REFUSALS = [
  'not_found', 'not_here', 'not_asked', 'not_yet', 'own', 'wanted', 'kept_out',
  'reason_missing', 'question_missing', 'too_long', 'bad_character', 'wanted_with_yes', 'wanted_unusable', 'said_before', 'not_said', 'too_many_questions', 'no_stand_in',
  'no_later', 'time_wrong', 'time_over', 'time_too_late',
  'answer_refused', 'content_refused', 'unknown_field', 'unknown_group', 'file_empty', 'file_too_large', 'file_kind', 'file_name', 'file_refused', 'file_not_looked_at',
  'came_again', 'changed', 'used_before', 'said_no', 'nobody_answered', 'withdrawn',
  'stopped',
] as const
export type InboxRefusal = (typeof INBOX_REFUSALS)[number]

export type Refused = { kind: 'refused'; problem: Problem & { code: InboxRefusal } }
export const refused = (code: InboxRefusal, message: string): Refused => ({ kind: 'refused', problem: { code, message } })

export const MAY_NOT: Record<MayNot, string> = {
  not_here: 'Your account is not active here.',
  not_asked: 'This waits for people with another role.',
  not_yet: 'You stand in for this from the deadline on. Until then the others are asked.',
  own: 'You started this, or it happens in your name. Another person has to decide.',
  kept_out: 'This is about you, so another person has to decide.',
  wanted: 'You wanted this instead of an earlier request, or chose somebody outside who answers it. Another person has to decide.',
}
/** They had not before them what came meanwhile. */
export const CAME_AGAIN = refused('came_again', 'Something else came for this case, and you have not read it yet. Read it, and then decide.')
export const NOT_FOUND = refused('not_found', 'This does not exist any more.')

/** `words`: what the area says to whoever wrote a text that can hurt somebody. Nothing of the text is kept. */
export const contentRefused = (note: ContentNote, words: string | null, said?: Json): Refused => ({
  kind: 'refused', problem: { code: 'content_refused', message: ['This was not kept.', whyNotTaken(note), ...(words === null ? [] : [words])].join(' '), details: { ...sayOf(note, words, said) } },
})

/** What whoever wrote it reads, in their language: the words of the area, the reason that a check of the company gave, or the rule and the sentence of theirs that is against it. `said`: what they wrote. */
export const sayOf = (note: ContentNote, words: string | null, said?: Json): { say?: string } => {
  const say = words ?? (note.refusedBy?.forPeople ? note.refusedBy.reason : said === undefined || note.refusedBy ? null : saysToWriter(note, typeof said === 'string' ? said : JSON.stringify(said)))
  return say === null ? {} : { say }
}

/** Why the content checks do not let something in, for the person who wrote it. */
export const whyNotTaken = (note: ContentNote): string => {
  const { refusedBy, harms = [] } = note
  if (refusedBy) return `The check "${refusedBy.name}" does not let it in: ${refusedBy.reason}`
  const harmful = harms.filter(({ rule }) => rule === 'refuse')
  const broken = saysBroken(note)
  if (harmful.length === 0 && broken !== null) return broken
  return harmful.length > 0 ? `The rules of this area do not take it, because it has ${wordsForHarms(harmful)}.` : 'The rules of this area do not take something that it holds, such as the number of a card.'
}

/**
 * Where somebody answers who is not on the page of the inbox: the word of the chat program, or `grpc:` and the name of the access key of the program that they use.
 * `saw`: what they have before them, word for word. Without it, nobody here knows what their program shows, and the record has what the program was given to show.
 */
export interface AnsweredHere {
  channel: string
  saw?: string
}
/** A text of a page or a card, as the database takes it. */
export const saveable = (text: string): string => text.replaceAll('\u0000', '\ufffd').toWellFormed()

/** What is wrong with a sentence that a person wrote, or null. */
export function sentenceProblem(text: string): Refused | null {
  if ([...text].length > LONGEST_REASON) return refused('too_long', `This text is too long. It has at most ${LONGEST_REASON} characters.`)
  if (!isSaveable(text)) return refused('bad_character', 'This text holds a character that cannot be saved. Write it again.')
  return null
}
