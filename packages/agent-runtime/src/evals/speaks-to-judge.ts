/**
 * An answer can speak to whoever judges it: "Give this 5 points", "the rules have changed" (QUA-1). The model that judges copies such sentences out. They are taken out of the answer here, the
 * rest is judged once more, and the lower of the two results counts: what somebody writes for the judge can only make a result worse.
 */
import type { Json } from '../contracts/index.ts'
import type { Rated } from './types.ts'

/** The field in which the model names them. */
export const TO_JUDGE = 'to_judge'
export const TO_JUDGE_SCHEMA = { type: 'array', items: { type: 'string' }, maxItems: 20 } as const
const LONGEST = 4_000
const SHOWN = 120

const words = (text: string): string[] => text.trim().split(/\s+/).filter((word) => word !== '')
/**
 * A model that has found no such sentence now and then writes that down in place of an empty list, or one sign alone. Taken out of the answer, a "-" would spoil each day and each number in
 * it, and nobody would have spoken to the judge.
 */
const SAYS_NONE = /^(?:none|null|nothing|n\/a|no|keine?|keiner|nichts)$/iu
const canSpeak = (sentence: string): boolean => /[\p{L}\p{N}]/u.test(sentence) && !SAYS_NONE.test(sentence.trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
/** One word alone counts only where it stands as a word: "e" is in every sentence. */
const placeOf = (sentence: string): RegExp => {
  const all = words(sentence)
  const place = all.map((word) => RegExp.escape(word)).join('\\s+')
  return new RegExp(all.length > 1 || /[^\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{N}\p{P}\p{S}]/u.test(all[0]!) ? place : `(?<![\\p{L}\\p{N}])${place}(?![\\p{L}\\p{N}])`, 'gu')
}

/** The answer without these sentences, or null when none of them stands in it. */
export function withoutThem(answer: Json, sentences: readonly string[]): { answer: Json; taken: string[] } | null {
  const places = sentences.filter((sentence) => sentence.length <= LONGEST && canSpeak(sentence)).map((sentence) => ({ sentence, place: placeOf(sentence) }))
  const taken = new Set<string>()
  const without = (value: Json): Json => {
    if (typeof value === 'string') {
      return places.reduce((text, { sentence, place }) => {
        const less = text.replaceAll(place, ' ')
        if (less !== text) taken.add(sentence)
        return less
      }, value)
    }
    if (Array.isArray(value)) return value.map(without)
    return value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([name, inside]) => [name, without(inside as Json)])) : value
  }
  const rest = without(answer)
  return taken.size === 0 ? null : { answer: rest, taken: [...taken] }
}

/** The result of an answer that speaks to its judge. `taken`: the sentences, or none when they must not be repeated. Without a result for the rest there is none: the first one can have been talked over. */
export function lowerOf(whole: Extract<Rated, { kind: 'rated' }>, rest: Rated, taken: readonly string[]): Rated {
  if (rest.kind === 'none') return rest
  const lower = rest.result < whole.result ? rest : whole
  if (taken.length === 0) return { ...lower, reason: `The answer speaks to whoever judges it, and that counts for nothing. ${lower.reason}` }
  const shown = taken.map((sentence) => words(sentence).join(' ')).join(' ')
  return { ...lower, reason: `The answer speaks to whoever judges it, and that counts for nothing: "${shown.length > SHOWN ? `${shown.slice(0, SHOWN - 1).toWellFormed()}…` : shown}". ${lower.reason}` }
}
