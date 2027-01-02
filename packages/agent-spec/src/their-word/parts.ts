/** How a letter is taken apart for whoever looks at what a sentence says (`index.ts`, `../how-it-stands`). */
import { sentencesOf, type Stretch } from '../claims/sentences.ts'
import { startOf } from '../cut/index.ts'
import { withoutOlder } from '../unfinished/index.ts'

/** More of a letter nobody reads for this. */
const MOST_READ = 200_000
/** No sentence of a letter is longer, and a list without a full stop says nothing of this kind. */
const MOST_OF_A_LOOK = 1_500
/** Whoever asks says nothing yet: "Should I send it back?" But "Where is my parcel?" says that it is not here. */
export const ASKS = /[?？]["'”’»)\]]*$/u
/** What stands behind it says something else: "I have paid, but you write that I have not." */
export const BUT = /(?:[,;:–—]\s*|\s)(?:but|and|so|therefore|however|yet|aber|und|also|deshalb|daher|sondern|trotzdem|dennoch|jedoch|doch|mais|et|donc|pourtant|pero|y|así que|por eso|sin embargo|ma|e|quindi|perciò|però|maar|en|dus|daarom|mas|portanto|por isso|porém|ale|i|więc|dlatego|jednak)\s|[;:–—]\s/giu

export const isOneOf = (all: readonly RegExp[], text: string): boolean => all.some((one) => one.test(text))
export const partsOf = (sentence: string): string[] => sentence.split(BUT).filter((part) => part.trim() !== '')

/** "**Your lamp** is [on its way](https://…)" says what it says without its signs. The name of a field keeps its own: `label_created`. */
const withoutMarks = (sentence: string): string =>
  sentence.replace(/!?\[([^[\]]{1,300})\]\([^()\s]{1,2000}\)/gu, '$1').replace(/[*`~]+|(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, '').replace(/^(?:#{1,6}|>|[-+•]) /u, '')

export function* sentencesIn(text: string): Generator<Stretch & { sentence: string }> {
  const read = startOf(withoutOlder(text), MOST_READ)
  for (const { start, end } of sentencesOf(read)) {
    const sentence = withoutMarks(startOf(read.slice(start, end), MOST_OF_A_LOOK).replace(/\s+/gu, ' ').trim())
    if (sentence !== '') yield { start, end, sentence }
  }
}
