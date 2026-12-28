import { Pattern, PatternError } from '../expr/pattern.ts'
import { LONGEST_OWN } from './words.ts'

const ANY_TEXT = 'Please send the 2 parts to our office before Friday, thank you.'

/** What is wrong with a pattern that somebody has written for words of their own, for this person, or null. */
export function whyNoPattern(source: string): string | null {
  try {
    const work = new Pattern(source).findAll(ANY_TEXT, LONGEST_OWN, () => {})
    let step = work.next()
    while (!step.done) step = work.next()
    // a pattern such as ".+" would hide every text
    const taken = step.value.reduce((all, [start, end]) => all + end - start, 0)
    return taken > ANY_TEXT.length / 2 ? 'It fits in every text. Write what the value looks like, such as "K-[0-9]{6}".' : null
  } catch (error) {
    if (error instanceof PatternError) return error.message
    throw error
  }
}
