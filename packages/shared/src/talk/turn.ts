/**
 * When somebody has finished (EVR-4). Whoever ends a sentence gets an answer at once; whoever thinks about how to go on is left alone. The clock is the length
 * of the quiet since the last word, and what was said so far says how long to wait.
 */
import { plainWords } from './yes-no.ts'

export const TURN_RULES = {
  /** After a whole sentence. */
  wholeSeconds: 0.5,
  /** After words that a sentence may go on from. */
  openSeconds: 1.1,
  /** After a word that nobody ends with: "and", a comma. */
  hangingSeconds: 2.2,
  /** Nobody waits longer for the text of a pause than this, then the turn is over once it is there. */
  mostSeconds: 2.5,
} as const

/** Words that a sentence does not end with. */
const HANGING: ReadonlySet<string> = new Set([
  'and', 'or', 'but', 'so', 'because', 'that', 'the', 'a', 'an', 'to', 'with', 'of', 'for', 'if', 'then', 'um', 'uh', 'er', 'hmm', 'like', 'maybe', 'also', 'plus', 'in', 'on', 'at', 'from', 'my', 'its', 'is', 'are',
  'und', 'oder', 'aber', 'weil', 'dass', 'der', 'die', 'das', 'den', 'dem', 'ein', 'eine', 'einen', 'zu', 'mit', 'von', 'fur', 'wenn', 'dann', 'ahm', 'ah', 'also', 'vielleicht', 'noch', 'im', 'am', 'bei', 'ist', 'sind',
  'et', 'ou', 'mais', 'parce', 'que', 'le', 'la', 'les', 'un', 'une', 'de', 'des', 'du', 'avec', 'pour', 'si', 'euh', 'peut etre', 'aussi', 'dans',
  'y', 'o', 'pero', 'porque', 'el', 'los', 'las', 'una', 'con', 'para', 'eh', 'tal vez', 'tambien', 'en',
  'e', 'ma', 'perche', 'che', 'il', 'lo', 'gli', 'per', 'se', 'ehm', 'anche', 'ou', 'mas', 'os', 'as', 'um', 'uma', 'com', 'tambem',
  'और', 'या', 'लेकिन', 'क्योंकि', 'कि', 'अगर',
])
const HANGING_INSIDE = /(?:えっと|ええと|あの|それで|でも|そして|けど|から|그리고|하지만|그런데|근데|음|어|然后|然後|但是|因为|因為|还有|還有|所以|那个|那個)$/u

export type Ending = 'whole' | 'open' | 'hanging'

/** How what was said ends. */
export function endingOf(text: string): Ending {
  const said = text.trim()
  if (/(?:,|，|、|:|：|-|–|\.{2,}|…)$/u.test(said)) return 'hanging'
  const words = plainWords(said)
  if (HANGING.has(words.split(' ').at(-1) ?? '') || HANGING_INSIDE.test(words)) return 'hanging'
  return /[.!?。！？।]["'”’»)」]?$/u.test(said) ? 'whole' : 'open'
}

/** Whether the turn is over. `text`: what was said since it began; null while nobody knows it yet. */
export function isTurnOver(text: string | null, quietSeconds: number): boolean {
  if (text === null) return false
  if (quietSeconds >= TURN_RULES.mostSeconds) return true
  const ending = endingOf(text)
  return quietSeconds >= (ending === 'whole' ? TURN_RULES.wholeSeconds : ending === 'open' ? TURN_RULES.openSeconds : TURN_RULES.hangingSeconds)
}
