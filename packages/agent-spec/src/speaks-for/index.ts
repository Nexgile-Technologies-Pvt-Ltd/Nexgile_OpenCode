/**
 * "I am writing for my mother" (docs/agents/for-somebody-else.md): whether a letter that comes in says that its writer is not the customer whom it is about. A
 * colleague asks first whether they may. For a model it is a letter about a customer like every other one. Without a model, and narrow on purpose. Pure.
 */
import { sentencesOf, type Stretch } from '../claims/sentences.ts'
import { startOf } from '../cut/index.ts'
import { GREETING } from '../unfinished/attachments.ts'
import { withoutCode } from '../unfinished/gaps.ts'
import { withoutOlder } from '../unfinished/index.ts'
import { BARE_AGE, DIED, ENDED, LANGUAGES, PERSONS, YEARS } from './words.ts'

export interface SaidForSomebody extends Stretch {
  /** They write that they may: that they have a power of attorney, or are the guardian. */
  hasProof: boolean
}

/** More of a letter nobody reads for this. */
const MOST_READ = 100_000
/** Of one letter: whoever writes it in the first sentence says it again in each one after it. */
const MOST_FOUND = 3
/** No sentence of a letter is longer. */
const MOST_OF_A_LOOK = 1_500
const OF_AGE = 18

const personsIn = (sentence: string): string[] => PERSONS.flatMap(([person, words]) => (sentence.match(words) === null ? [] : [person]))
const agesIn = (text: string): number[] => [...text.matchAll(YEARS), ...text.matchAll(BARE_AGE)].map(([, age]) => Number(age))
const isQuestion = (sentence: string): boolean => /\?\s*$/u.test(sentence)

/** The sentences in which a letter says that its writer speaks for another person. Empty: for themselves, for their company, for their child, or for somebody who has died. */
export function saysForSomebody(letter: string): SaidForSomebody[] {
  const read = withoutCode(withoutOlder(startOf(letter, MOST_READ)))
  const all = sentencesOf(read).map(({ start, end }) => {
    const greeted = GREETING.exec(read.slice(start, end))?.[0].length ?? 0
    return { start: start + greeted, end, text: startOf(read.slice(start + greeted, end), MOST_OF_A_LOOK) }
  })
  const found = all.flatMap(({ start, end, text }) => {
    const own = LANGUAGES.find(({ says, who, not }) => [...says, ...who].some((one) => one.test(text)) && !not.test(text))
    // "I am her son": that names the writer, and nobody for whom they write
    return own === undefined ? [] : [{ start, end, persons: personsIn(own.who.reduce((rest, one) => rest.replace(one, ' '), text)) }]
  })
  if (found.length === 0) return []
  const died = new Set(all.flatMap(({ text }) => (text.match(DIED) === null ? [] : ['somebody', ...personsIn(text)])))
  // the age stands beside the word, or in the sentence after it
  const isYoung = all.some(({ text }, at) => personsIn(text).includes('child') && [...agesIn(text), ...agesIn(all[at + 1]?.text ?? '')].some((age) => age < OF_AGE))
  const left = found.filter(({ persons }) => {
    if (persons.length === 0) return !died.has('somebody') && !isYoung
    return !persons.some((person) => died.has(person)) && !(isYoung && persons.every((person) => person === 'child'))
  })
  const hasProof = left.length > 0 && all.some(({ text }) => !isQuestion(text) && LANGUAGES.some(({ proof, not }) => proof.test(text) && !not.test(text)))
  return left.slice(0, MOST_FOUND).map(({ start, end }) => ({ start, end, hasProof }))
}

/** Whether a sentence of a record says that somebody may speak for another one. */
export const saysMay = (sentence: string): boolean => sentence.match(ENDED) === null && LANGUAGES.some(({ proof, not }) => proof.test(sentence) && !not.test(sentence))

/** Whether a paper reads like one that says so: a power of attorney, the letter of a court. Nobody has looked whether it is real. */
export const readsLikeProof = (paper: string): boolean => {
  const top = startOf(paper, 3_000)
  return LANGUAGES.some(({ proof }) => proof.test(top))
}
