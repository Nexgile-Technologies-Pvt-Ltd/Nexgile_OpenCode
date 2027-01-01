/** Whether what the microphone heard is the voice of the answer itself, back out of the loudspeaker (EVR-4). */
import { plainWords } from './yes-no.ts'

/** So much of what was heard stands in what was said, in the same order: then it is the voice. */
const ENOUGH = 0.6

const unitsOf = (text: string): string[] => {
  const words = plainWords(text)
  // Languages without spaces between the words are compared sign by sign
  return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(words) ? [...words.replaceAll(' ', '')] : words.split(' ').filter(Boolean)
}

/** The longest row of units that stands in both, in this order, with others between them. */
function together(heard: readonly string[], said: readonly string[]): number {
  let row = new Uint16Array(said.length + 1)
  for (const one of heard) {
    const next = new Uint16Array(said.length + 1)
    for (let i = 1; i <= said.length; i++) next[i] = said[i - 1] === one ? row[i - 1]! + 1 : Math.max(row[i]!, next[i - 1]!)
    row = next
  }
  return row[said.length]!
}

/**
 * `spoken`: what the voice said in the last seconds and says now. A speech model hears a voice out of a loudspeaker with a few wrong words, so most of them are
 * enough. Whoever repeats a sentence of the voice while it speaks is not heard; they are a second later.
 */
export function isEcho(heard: string, spoken: string): boolean {
  const [own, voice] = [unitsOf(heard).slice(0, 200), unitsOf(spoken).slice(-400)]
  if (own.length === 0) return true
  return together(own, voice) / own.length >= ENOUGH
}
