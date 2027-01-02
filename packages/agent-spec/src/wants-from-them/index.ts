/**
 * On Monday Anna writes that the lamp came broken, and on Tuesday another agent reminds her to pay for it (#2215, docs/agents/letters-that-wait.md). This finds
 * what in a letter of ours wants something from its reader: money, an answer, a review, an order. Without a model, in the eight languages of most letters, one
 * sentence at a time, and narrow: an answer, a bill that goes out with the goods, a date or the number of a parcel wants nothing. Pure.
 */
import { sentencesOf } from '../claims/sentences.ts'
import { startOf } from '../cut/index.ts'
import { setDaysIn } from '../set-days/index.ts'
import { BILL, LANGUAGES, NAMES, REMINDS, type WantsWords } from './words.ts'

/**
 * The worst first. `threat`: a lawyer, or an end to their contract. `money`: a reminder to pay. `waiting`: nothing has come from them yet. `day`: they shall do
 * something by a day. `review`: how they liked it. `advert`: something else to buy.
 */
export const WANTS_FROM_THEM = ['threat', 'money', 'waiting', 'day', 'review', 'advert'] as const
export type WantsFromThem = (typeof WANTS_FROM_THEM)[number]

export interface Wanted {
  what: WantsFromThem
  /** The sentence that says so, as it was written. A long one is cut. Null: only the name of the action or of its template says it. */
  sentence: string | null
}

const MOST_READ = 50_000
const MOST_OF_ONE = 1_500
const MOST_SHOWN = 300
const DAY_IN_IT = /\d|\p{L}/u
const cut = (sentence: string): string => (sentence.length <= MOST_SHOWN ? sentence : `${startOf(sentence, MOST_SHOWN - 2)} …`)
/** What a mail before this one said. */
const QUOTED = /^[ \t]*>.*$/gmu

/** What one sentence wants, in the words of this language. `no`: it says that nothing is wanted. */
function wantedOf(sentence: string, before: string, words: WantsWords): WantsFromThem | 'no' | null {
  if (words.paidAlready.test(sentence)) return 'money'
  const [isNot, isThreat] = [words.not.test(sentence), words.threat.test(sentence)]
  if (isNot && !(isThreat && words.unless.test(sentence))) return 'no'
  if (isThreat || (words.shuts.test(sentence) && (words.unless.test(sentence) || words.unless.test(before)))) return 'threat'
  if (words.money.test(sentence)) return 'money'
  if (words.waiting.test(sentence)) return 'waiting'
  return words.review.test(sentence) ? 'review' : words.advert.test(sentence) ? 'advert' : null
}

/** What these texts of one letter want from whoever gets it, each thing once, the worst first. `writtenOn`: today, `2027-01-05`. */
export function wantsFromThem(texts: readonly string[], writtenOn: string): Wanted[] {
  const found = new Map<WantsFromThem, string>()
  let [isFirstBill, isNothing] = [false, false]
  for (const text of texts) {
    const read = startOf(text, MOST_READ).replace(QUOTED, '')
    let before = ''
    for (const { start, end } of sentencesOf(read)) {
      const sentence = startOf(read.slice(start, end), MOST_OF_ONE).replace(/\s+/gu, ' ').trim()
      if (!DAY_IN_IT.test(sentence)) continue
      const each = LANGUAGES.map((words) => wantedOf(sentence, before, words))
      isFirstBill ||= LANGUAGES.some(({ firstBill }) => firstBill.test(sentence))
      isNothing ||= each.includes('no')
      const what = WANTS_FROM_THEM.find((one) => each.includes(one))
      if (what !== undefined && !each.includes('no') && !found.has(what)) found.set(what, sentence)
      before = sentence
    }
  }
  for (const text of texts) {
    if (found.has('day')) break
    for (const { what, sentence } of setDaysIn(text, writtenOn)) {
      // the day until which a bill is to be paid stands on every bill
      if (what === 'offer' || (what === 'money' && (isFirstBill || isNothing))) continue
      if (![...found.values()].includes(sentence)) found.set('day', sentence)
      break
    }
  }
  return WANTS_FROM_THEM.flatMap((what) => (found.has(what) ? [{ what, sentence: cut(found.get(what)!) }] : []))
}

/** The same where no text is there to read: by the name of the action, of its template, and of the fields beside it. Null: they say nothing of it. */
export function wantedByName(names: readonly string[], fields: readonly string[]): Wanted | null {
  const plain = (name: string): string => name.normalize('NFKC').replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').replaceAll(/[-_./]+/gu, ' ')
  const all = names.map(plain)
  for (const what of ['threat', 'money', 'review', 'advert'] as const) if (all.some((name) => NAMES[what].test(name))) return { what, sentence: null }
  return all.some((name) => REMINDS.test(name)) && fields.map(plain).some((name) => BILL.test(name)) ? { what: 'money', sentence: null } : null
}
