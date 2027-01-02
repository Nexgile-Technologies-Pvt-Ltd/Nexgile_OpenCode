/**
 * "I have written three times. Please let a person answer me, and no machine" (docs/agents/for-a-person.md). An agent reads the letter for what is wrong with the
 * lamp, and answers a fourth time. Without a model, in the eight languages of most letters, and narrow: "a real person has helped me" and "no answer from the
 * computer in the lamp" ask for nobody. Pure.
 */
import { sentencesOf } from '../claims/sentences.ts'
import { startOf } from '../cut/index.ts'
import { withoutAccents, withoutUmlauts } from '../danger/words.ts'
import { withoutOlder } from '../unfinished/index.ts'
import { LANGUAGES_FOR_PERSON, NEAR_PERSON, type WordsForPerson } from './words.ts'

/** What is longer is no letter of a person. */
const MOST_READ = 200_000
const MOST_OF_A_SENTENCE = 600

/** The first sentence in which whoever writes wants a person, as it was written. Null: there is none. What is quoted below the letter was said earlier, or by somebody else. */
export function wantsPerson(text: string): string | null {
  const read = withoutOlder(startOf(text, MOST_READ).toWellFormed())
  if (!NEAR_PERSON.test(plain(read))) return null
  for (const { start, end } of sentencesOf(read)) {
    const sentence = read.slice(start, end).replace(/\s+/gu, ' ').trim()
    const words = plain(sentence)
    if (NEAR_PERSON.test(words) && LANGUAGES_FOR_PERSON.some((one, index) => isWish(index === 1 ? withoutUmlauts(words) : words, one))) return cut(sentence)
  }
  return null
}

const plain = (text: string): string => withoutAccents(text).toLowerCase().replace(/[’‘`´]/gu, "'").replace(/["“”„«»*_]/gu, '').replace(/\s+/gu, ' ').trim()

function isWish(sentence: string, { wants, noMachine, neg, not }: WordsForPerson): boolean {
  const words = not.reduce((left, one) => left.replaceAll(one, '…'), sentence)
  const holds = (pattern: RegExp, mayBeNegated: boolean): boolean => {
    for (let from = 0; from < words.length;) {
      const match = pattern.exec(words.slice(from))
      if (!match) return false
      const at = from + match.index
      if (mayBeNegated || !neg.test(words.slice(Math.max(0, at - 60), at))) return true
      from = at + 1
      // the next one begins behind a word, and not in the middle of this one
      while (from < words.length && /[\p{L}\p{N}]/u.test(words[from]!) && /[\p{L}\p{N}]/u.test(words[from - 1]!)) from++
    }
    return false
  }
  return noMachine.some((one) => holds(one, true)) || wants.some((one) => holds(one, false))
}

const cut = (sentence: string): string => (sentence.length <= MOST_OF_A_SENTENCE ? sentence : `${sentence.slice(0, MOST_OF_A_SENTENCE - 2).toWellFormed()} …`)
