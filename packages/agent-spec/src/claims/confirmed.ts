/**
 * "As my colleague promised you, you get your 200 euros back" (#2215, docs/agents/said-to-be-promised.md): a letter of ours that says so gives the promise a
 * second time, in writing. An agent writes it when all that it has is the sentence of whoever wants the money. This finds the sentence, without a model, in
 * the eight languages of most letters. Whether it is true, only the case can say. "You write that my colleague promised you ..." says nothing of the kind. Pure.
 */
import { startOf } from '../cut/index.ts'
import { CONFIRMED_IN } from './confirmed-words.ts'
import { getsSomething, isAboutMoney, isOnlyAppointment } from './promised.ts'
import { sentencesOf, type Stretch } from './sentences.ts'

/** What is longer is no letter to a person. */
const MOST_READ = 200_000
/** Of one letter. Whoever reads five of them knows what is wrong. */
const MOST_FOUND = 5
/** No sentence of a letter is longer, and a list without a full stop says nothing of this kind. */
const MOST_OF_A_LOOK = 1_500
/** Who asks says nothing: "Was it somebody in the shop who promised you this?" Some languages begin the question with a sign too. */
const ASKS = /[?？]["'”’»)\]]*$/u
/** That somebody calls or comes is no money, and a promise of its own that is looked after elsewhere (`../promises`). */
const CALLS = /(?:call|ring|phone|visit|contact|get back to|come back to) you|you back tomorrow|(?:ruft?|rufen) (?:sie|dich|euch)|(?:sie|dich|euch) (?:an(?:zu)?ruf|zurück(?:zu)?ruf|besuch|kontakt)|(?:llamar|contactar)(?:le|les|te|os)|(?:chiamar|contattar|richiamar)(?:la|ti|vi)|(?:bellen|belt|opbellen) (?:u|je)|(?:u|je) (?:op|terug)?(?:te )?bel|(?:ligar|contactar)[- ](?:lhe|te|vos)/iu

/** The sentences of a text of ours that say that we have promised something to whoever reads it, in the order of the text. */
export function promisesConfirmed(text: string): Stretch[] {
  const read = startOf(text, MOST_READ)
  const found: Stretch[] = []
  for (const { start, end } of sentencesOf(read)) {
    if (found.length >= MOST_FOUND) break
    const sentence = startOf(read.slice(start, end), MOST_OF_A_LOOK).replace(/\s+/gu, ' ').trim()
    if (sentence !== '' && confirms(sentence)) found.push({ start, end })
  }
  return found
}

function confirms(sentence: string): boolean {
  if (ASKS.test(sentence) || isOnlyAppointment(sentence) || (CALLS.test(sentence) && !isAboutMoney(sentence))) return false
  const words = withoutSigns(sentence)
  const isOfMoney = getsSomething(sentence)
  return CONFIRMED_IN.some(({ first, says, saysOfMoney, not }) => first.test(words) && (says.some((one) => one.test(words)) || (isOfMoney && saysOfMoney.some((one) => one.test(words)))) && !not.some((one) => one.test(words)))
}
/** A sign between two words is no word, and a link or a mark of emphasis is none either: "**200 €**". */
const withoutSigns = (sentence: string): string => sentence.replace(/[\p{Sc}%"“”„«»*_]/gu, ' ').replace(/\s+/gu, ' ')
