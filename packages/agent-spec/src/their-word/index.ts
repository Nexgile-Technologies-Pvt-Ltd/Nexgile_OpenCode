/**
 * "I have paid that invoice on 3 December", "I sent the lamp back last week", "the parcel never arrived", "I already cancelled in November" (#2215,
 * docs/agents/their-word.md). It can be true, and often it is. But it is what somebody writes who wants something, and a system of ours knows it. For a model
 * the sentence and the field of the record are both something that it has read. This finds such sentences in a letter, and those of ours that say that it is
 * so. What a record says of the same, `records.ts` reads. Without a model, in the eight languages of most letters. Pure.
 */
import type { Stretch } from '../claims/sentences.ts'
import { ASKS, BUT, isOneOf, partsOf, sentencesIn } from './parts.ts'
import { doneAt, isDoneIn } from './records.ts'
import { WORDS, type TheirWords } from './words.ts'

export { actsOn } from './acts.ts'
export { knownTogether, namesIn, namesInWords, namesOf, type ReadRecords, type RecordSays, recordsIn, type SaysOfRecord, togetherSay } from './records.ts'
export { takesTheirWord } from './trusts.ts'

/** They have paid, paid twice, sent something back, never got it, or cancelled before. */
export const THEIR_WORD_KINDS = ['paid', 'paid_twice', 'sent_back', 'not_arrived', 'ended'] as const
export type TheirWordKind = (typeof THEIR_WORD_KINDS)[number]

export interface TheirWord extends Stretch {
  kind: TheirWordKind
}

const MOST_FOUND = 5
/** "Where is my parcel?" says that it is not here. */
const ASKS_WHERE = /(?<!\p{L})(?:where|wo|où|dónde|donde|dove|dov['’]è|waar|onde|gdzie)(?!\p{L})/iu

/** The sentences of a letter in which somebody says so of themselves. Of each kind the first ones, in the order of the letter. */
export function saysOfThemselves(letter: string): TheirWord[] {
  const found: TheirWord[] = []
  for (const { start, end, sentence } of sentencesIn(letter)) {
    if (found.length >= MOST_FOUND) break
    const asks = ASKS.test(sentence)
    if (asks && !ASKS_WHERE.test(sentence)) continue
    const kinds = new Set(WORDS.flatMap((words) => [sentence, ...partsOf(sentence)].flatMap((part) => kindsIn(words, part, sentence))))
    // who has paid twice has paid
    if (kinds.has('paid_twice')) kinds.delete('paid')
    for (const kind of THEIR_WORD_KINDS) if (kinds.has(kind) && (!asks || kind === 'not_arrived')) found.push({ start, end, kind })
  }
  return found
}
function kindsIn({ says, not, other }: TheirWords, part: string, sentence: string): TheirWordKind[] {
  const kinds = THEIR_WORD_KINDS.filter((kind) => isOneOf(says[kind], part) && !other[kind]?.test(part))
  if (kinds.length === 0) return []
  // "It has not arrived" is a "not" itself
  return isOneOf(not, part) ? kinds.filter((kind) => kind === 'not_arrived' && !isWish(sentence)) : kinds
}
/** "If it has not arrived by Friday, I will write again." */
const WISH = /(?<!\p{L})(?:if|unless|in case|falls|wenn|sofern|si|en caso de|se|nel caso|als|indien|tenzij|caso|jeśli|jeżeli)(?!\p{L})/iu
const isWish = (sentence: string): boolean => WISH.test(sentence)

/** The sentences of a text of ours that say that it is so: "We have received your payment". Of these kinds only. */
export function saysItIsSo(text: string, kinds: readonly TheirWordKind[] = THEIR_WORD_KINDS): TheirWord[] {
  const found: TheirWord[] = []
  for (const { start, end, sentence } of sentencesIn(text)) {
    if (found.length >= MOST_FOUND) break
    if (ASKS.test(sentence)) continue
    const kind = kinds.find((one) => WORDS.some(({ ours, notOurs }) => [sentence, ...partsOf(sentence)].some((part) => isOneOf(ours[one], part) && !isOneOf(notOurs, one === 'not_arrived' ? withoutNever(part) : part) && (one === 'not_arrived' || (!NEVER.test(part) && !isDenied(part, one)))) && !isOneOf(notOurs, withoutNever(sentence.split(BUT)[0] ?? ''))))
    if (kind) found.push({ start, end, kind })
  }
  return found
}

/** "Your parcel never arrived": nothing came back, and nothing was paid. "Mai" is a month in two other languages. */
const NEVER = /(?<!\p{L})(?:never|nie|niemals|jamais|nunca|nooit|nigdy|non (?:\p{L}+ ){0,2}?mai)(?!\p{L})/iu
/** "The invoice has not been paid yet": a "not" stands right before it. */
const isDenied = (part: string, kind: TheirWordKind): boolean => {
  const at = doneAt(part, kind)
  return at > 0 && NOT_YET.test(part.slice(0, at).split(/[,;:]/u).at(-1)!.trim().split(/\s+/u).slice(-4).join(' '))
}
const NOT_YET = /(?<!\p{L})(?:not|never|no|nicht|nie|kein\p{L}*|pas|jamais|nunca|non|niet|nooit|geen|não|nigdy)(?!\p{L})|n['’]t(?!\p{L})/iu
/** "It has not arrived" can be what a system says today. "It never arrived" is what they have written. */
const withoutNever = (part: string): string => (NEVER.test(part) ? part.replace(/(?<!\p{L})(?:never|nie|niemals|jamais|nunca|nooit|nigdy|mai|no|non|ne|não)(?!\p{L}) ?/giu, '') : part)

/** What somebody of ours says about it in their own words: "Refund Anna, the lamp is back." A question, a "not yet" and "she writes that" say nothing of it. */
export function colleagueSays(text: string, kinds: readonly TheirWordKind[] = THEIR_WORD_KINDS): Set<TheirWordKind> {
  const found = new Set<TheirWordKind>()
  for (const { sentence } of sentencesIn(text)) {
    if (ASKS.test(sentence) || SAYS_THEY.test(sentence) || isWish(sentence)) continue
    for (const part of sentence.split(/[,;:–—]/u).flatMap(partsOf)) {
      // "It never arrived" is a "not" itself
      for (const kind of kinds) if (isDoneIn(part, kind) && (kind === 'not_arrived' || !NOT.test(part))) found.add(kind)
    }
  }
  return found
}
const SAYS_THEY = /(?<!\p{L})(?:writes?|wrote|says?|said|claims?|tells?|told|mentions?|schreib\p{L}*|sagt|behauptet|meint|écrit|dit|prétend|escribe|dice|afirma|scrive|sostiene|schrijft|zegt|beweert|escreve|diz|pisze|mówi|twierdzi)(?!\p{L})/iu
const NOT = /(?<!\p{L})(?:not|never|no|nothing|nicht|nie|kein\p{L}*|nichts|pas|jamais|nunca|non|mai|niet|nooit|geen|não|nigdy)(?!\p{L})|n['’]t(?!\p{L})/iu
