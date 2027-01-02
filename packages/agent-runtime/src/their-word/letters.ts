/**
 * What the letters of a case say of their writer (docs/agents/their-word.md): that they have paid, sent something back, never got it, or cancelled before. Each
 * with the numbers that stand in the sentence and beside the letter, so that it is held against the right order. Pure.
 */
import { handsIn, holdsPassedOn, passedOn } from '@nexgile/agent-spec/passed-on'
import { namesIn, namesInWords, saysOfThemselves, type TheirWordKind } from '@nexgile/agent-spec/their-word'
import type { Json } from '../contracts/index.ts'
import { fieldsOfLetters } from '../person-requests/letters.ts'

export interface ClaimInLetter {
  kind: TheirWordKind
  /** As it stands there. */
  sentence: string
  /** The numbers in the sentence, and those beside the letter: of its order, or of its ticket. */
  named: string[]
  beside: string[]
  /** We have written back since, so nobody has to tell the agent of it once more. It is still no more than what they have written. */
  isAnswered: boolean
}

/** The same of words that somebody has written in a conversation, or in a file. */
export const claimsInWords = (text: string, beside: readonly string[] = [], isAnswered = false): ClaimInLetter[] =>
  saysOfThemselves(text).map(({ start, end, kind }) => {
    const sentence = text.slice(start, end).trim()
    return { kind, sentence, named: namesInWords(sentence), beside: [...beside], isAnswered }
  })

/** What an agent gets to work on can be one text. `isInput`: a run began with it, or an agent works on it. */
export const claimsIn = (value: Json, isInput: boolean): ClaimInLetter[] =>
  fieldsOfLetters(typeof value === 'string' ? { text: value } : value, isInput).flatMap(({ text, fields, around, isAnswered }) => {
    const beside = [fields, ...around].flatMap(namesIn)
    // below an answer stands what was said before, and below what a colleague says in passing a letter on stands the letter
    return (holdsPassedOn(fields) ? handsIn(text) : [text]).flatMap((one) => claimsInWords(one, beside, isAnswered))
  })

const DEEPEST = 12
/** What colleagues have written above the letters that they have passed on: "Please refund her, the lamp is here." */
export function* notesAbove(value: Json | undefined, isColleague: (address: string) => boolean, depth = DEEPEST): Generator<string> {
  if (typeof value !== 'object' || value === null || depth === 0) return
  const note = passedOn(value, isColleague)?.note ?? ''
  if (note !== '') yield note
  for (const one of Object.values(value)) yield* notesAbove(one, isColleague, depth - 1)
}
