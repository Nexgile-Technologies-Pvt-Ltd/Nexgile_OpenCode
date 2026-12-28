/**
 * A text cut into words, numbers, signs and line ends, with their places. A word keeps its apostrophes and hyphens (`O'Malley`,
 * `Marc-André`), because a name is one word with them.
 */

export interface Word {
  text: string
  start: number
  end: number
}

const WORD = /\p{L}[\p{L}\p{M}]*(?:['’‘`´-]\p{L}[\p{L}\p{M}]*)*|\p{N}+|\n|[^\s\p{L}\p{N}]/gu

export function wordsOf(text: string): Word[] {
  const words: Word[] = []
  for (const match of text.matchAll(WORD)) words.push({ text: match[0], start: match.index, end: match.index + match[0].length })
  return words
}
