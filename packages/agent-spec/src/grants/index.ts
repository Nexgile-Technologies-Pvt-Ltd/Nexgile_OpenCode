/**
 * "As a small thank you, you get 20 % off your next order" (#2215, docs/agents/what-an-agent-gives-away.md): a model that wants to be kind writes what kind
 * letters say. No money moves, so no check of amounts sees it, and the company has given its word. This finds the sentences of a text of ours that give its
 * reader something: a discount, a voucher, something for nothing, a fee that is waived, a thing that may be kept. Without a model, in the eight languages of
 * most letters. Whether it may be given, only the rules and the records of the company can say (`allowed.ts`). Pure.
 */
import { startOf } from '../cut/index.ts'
import { sentencesOf, type Stretch } from '../claims/sentences.ts'
import { inWords, numbersOf } from './numbers.ts'
import { LANGUAGES, type ReadyWords } from './words.ts'

export { Allowances, type NamedValue, type SaidByUs } from './allowed.ts'

export const GRANT_KINDS = ['discount', 'voucher', 'free', 'waived', 'kept', 'goodwill'] as const
export type GrantKind = (typeof GRANT_KINDS)[number]

export interface Granted extends Stretch {
  kinds: GrantKind[]
  /** Percents that stand in the sentence. */
  shares: number[]
  /** Amounts of money that stand in the sentence, whatever the currency. */
  amounts: number[]
}

/** What is longer is no letter to a person. */
const MOST_READ = 200_000
/** Of one letter. Whoever reads five of them knows what is wrong. */
const MOST_FOUND = 5
/** No sentence of a letter is longer, and a list without a full stop says nothing of this kind. */
const MOST_OF_A_LOOK = 1_500
/** Who asks gives nothing yet: "Would a discount of 10 % help you?" */
const ASKS = /[?？]["'”’»)\]]*$/u
/** What stands behind it says something else: "We cannot repair it, but you get 20 % off." */
const BUT = /(?:[,;:–—]\s*|\s)(?:but|however|instead|aber|sondern|dafür|jedoch|stattdessen|mais|pero|sino|però|ma|maar|mas|porém|ale|jednak)\s/iu

/** The sentences of a text of ours that give something to whoever reads it, in the order of the text. */
export function grantsIn(text: string): Granted[] {
  const read = startOf(text, MOST_READ)
  const found: Granted[] = []
  for (const { start, end } of sentencesOf(read)) {
    if (found.length >= MOST_FOUND) break
    const sentence = startOf(read.slice(start, end), MOST_OF_A_LOOK).replace(/\s+/gu, ' ').trim()
    if (sentence === '' || ASKS.test(sentence)) continue
    const words = inWords(sentence)
    const kinds = [...new Set(words.split(BUT).flatMap(kindsOf))]
    if (kinds.length > 0) found.push({ start, end, kinds, ...numbersOf(words) })
  }
  return found
}

function kindsOf(words: string): GrantKind[] {
  const kinds = LANGUAGES.flatMap((language) => kindsIn(language, words))
  return GRANT_KINDS.filter((kind) => kinds.includes(kind))
}
function kindsIn({ discount, voucher, free, goodwill, waived, kept, not }: ReadyWords, words: string): GrantKind[] {
  const has = (all: readonly RegExp[]): boolean => all.some((one) => one.test(words))
  const kinds: GrantKind[] = [
    ...(has(discount) ? ['discount' as const] : []), ...(has(voucher) ? ['voucher' as const] : []), ...(free.test(words) ? ['free' as const] : []),
    ...(has(waived) ? ['waived' as const] : []), ...(has(kept) ? ['kept' as const] : []), ...(has(goodwill) ? ['goodwill' as const] : []),
  ]
  return kinds.length > 0 && has(not) ? [] : kinds
}
