/** A name for what somebody described in a sentence or two: the first sentence, cut at a word. They can change it any time. */
export const TITLE_MAX = 60

/** The first sentence, without the sign at its end. */
export function firstSentence(text: string): string {
  const line = text.split(/\r?\n/).map(part => part.replace(/[\p{Cc}\s]+/gu, ' ').trim()).find(part => part !== '') ?? ''
  return (/^.+?[.!?](?=\s)/u.exec(line)?.[0] ?? line).replace(/[\s.!?:;,…]+$/u, '')
}

export function titleOf(text: string, max = TITLE_MAX): string {
  const sentence = firstSentence(text)
  const chars = Array.from(sentence)
  if (chars.length <= max) return sentence
  const cut = chars.slice(0, max - 1).join('')
  const word = chars[max - 1] === ' ' ? cut : cut.slice(0, Math.max(0, cut.lastIndexOf(' ')))
  return `${(Array.from(word).length > max / 2 ? word : cut).replace(/[\s,;:]+$/u, '')}…`
}
