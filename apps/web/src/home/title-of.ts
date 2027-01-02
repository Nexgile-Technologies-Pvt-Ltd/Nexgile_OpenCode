/** A name for what somebody described in a sentence or two: the first sentence, cut at a word. They can change it any time. */
export const TITLE_MAX = 60

/** Without what matches `of` at its end. Each sign is looked at once: `/…+$/` begins again at each sign of a long row of them, such as in a pasted table. */
function withoutEnd(text: string, of: RegExp): string {
  let end = text.length
  while (end > 0 && of.test(text[end - 1]!)) end--
  return text.slice(0, end)
}

/** The first sentence, without the sign at its end. */
export function firstSentence(text: string): string {
  const line = text.split(/\r?\n/).map(part => part.replace(/[\p{Cc}\s]+/gu, ' ').trim()).find(part => part !== '') ?? ''
  return withoutEnd(/^.+?[.!?](?=\s)/u.exec(line)?.[0] ?? line, /[\s.!?:;,…]/u)
}

export function titleOf(text: string, max = TITLE_MAX): string {
  const sentence = firstSentence(text)
  const chars = Array.from(sentence)
  if (chars.length <= max) return sentence
  const cut = chars.slice(0, max - 1).join('')
  const word = chars[max - 1] === ' ' ? cut : cut.slice(0, Math.max(0, cut.lastIndexOf(' ')))
  return `${withoutEnd(Array.from(word).length > max / 2 ? word : cut, /[\s,;:]/u)}…`
}
