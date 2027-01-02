/**
 * That data came into the wrong hands: "you have sent me the invoice of somebody else", in the middle of a letter about a repair. An agent reads "invoice" and
 * sends the right one. Where the GDPR holds, an authority has to hear of it within 72 hours (docs/agents/danger-in-a-letter.md). Pure, and without a model.
 */
import { LANGUAGES_OF_DATA, type WordsOfData } from './data-words.ts'

/** In front of a paper: it is the writer's own, in one of the languages. "Our contract with another company ends in March." */
const OWN = /(?<!\p{L})(?:my|our|mein\p{L}{0,2}|unser\p{L}{0,2}|mon|ma|mes|notre|nos|mis?|nuestr[oa]s?|mi[oa]|miei|mie|nostr[oaie]|mijn|onze?|minhas?|meus?|noss[oa]s?|moj\p{L}{0,3}|moich|naszy?\p{L}{0,3})\s+$/iu
/** What has to be done is not so yet: "the contract must be signed by another person". And what a contract says of all data: "data of third parties is processed only on instructions". */
const HAS_TO = /(?<!\p{L})(?:processed|verarbeitet|traitees?|trattati|tratados|verwerkt|przetwarzan\p{L}+|must|should|has to|have to|need\p{L}*|muss|mussen|soll\p{L}{0,3}|kann|konnen|doi(?:t|vent)|debe\p{L}?|tiene\p{L}? que|dev(?:e|ono|em)|moet\p{L}{0,2}|tem de|musi|musza|powinn\p{L}+)(?!\p{L})/iu
const isOneOf = (sentence: string, { near, gets, theirs, goes, sent, not, only, iHave, no, asks }: WordsOfData, tells: RegExp): boolean => {
  if (!near.test(sentence) || not.some((one) => one.test(sentence))) return false
  const inFront = ({ index }: RegExpExecArray): string => sentence.slice(Math.max(0, index - 120), index)
  const has = (one: RegExp, counts: (match: RegExpExecArray) => boolean, front = inFront): boolean => {
    const match = one.exec(sentence)
    return match !== null && !only.test(front(match)) && counts(match)
  }
  // "Please have a look, I have got the invoice of somebody else": the "please" belongs to something else.
  if (gets.some((one) => has(one, () => true, (match) => inFront(match).replace(/^.*[,;:]/su, '')))) return true
  if (/[?？]["'”’»)]*$/u.test(sentence) && asks.test(sentence) && !tells.test(sentence)) return false
  if (goes.some((one) => has(one, (match) => !no.test(match[0])))) return true
  if (sent.some((one) => has(one, (match) => !no.test(match[0]) && !iHave.test(inFront(match))))) return true
  return !no.test(sentence) && !HAS_TO.test(sentence) && has(theirs, (match) => !OWN.test(inFront(match)) && !iHave.test(inFront(match)))
}

/** `sentence`: without its accents. `tells`: a question with one of these tells what it asks about. */
export const saysDataIsElsewhere = (sentence: string, tells: RegExp): boolean => LANGUAGES_OF_DATA.some((one) => isOneOf(one.read(sentence), one, tells))
