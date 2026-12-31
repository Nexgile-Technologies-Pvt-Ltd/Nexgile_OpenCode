/** Words that somebody knows already to say something about a person: a system said so, or they stood in the talk before. */
import type { ContentShape, PersonalWord } from '../contracts/index.ts'
import type { ContentHit } from './kinds.ts'

const PART = /[\p{L}\p{N}]/u
const PARTS = /[\p{L}\p{N}]+/gu

/**
 * Finds these words wherever they stand in a text as words of their own. There can be thousands of them, and a text of half a million characters: so the text is read
 * once, and at each of its words only those are compared that begin with it.
 */
export function placesOfWords(words: readonly PersonalWord[]): (text: string) => ContentHit[] {
  const byBegin = new Map<string, PersonalWord[]>()
  /** Such as `(030) …`: they begin with a sign, so nothing but looking for them finds them. */
  const others: PersonalWord[] = []
  for (const word of words) {
    if (word.value === '') continue
    const [begin] = PART.test(String.fromCodePoint(word.value.codePointAt(0)!)) ? word.value.match(PARTS)! : []
    if (begin === undefined) others.push(word)
    else if (!byBegin.get(begin)?.push(word)) byBegin.set(begin, [word])
  }
  const isPart = (character: string | undefined): boolean => character !== undefined && PART.test(character)
  return (text) => {
    const hits: ContentHit[] = []
    const take = ({ value, is }: PersonalWord, start: number): void => {
      const end = start + value.length
      if (!isPart(text[start - 1]) && !isPart(text[end])) hits.push({ kind: is, start, end, value })
    }
    if (byBegin.size > 0) for (const { 0: part, index } of text.matchAll(PARTS)) for (const word of byBegin.get(part) ?? []) if (text.startsWith(word.value, index)) take(word, index)
    for (const word of others) for (let start = text.indexOf(word.value); start !== -1; start = text.indexOf(word.value, start + word.value.length)) take(word, start)
    return hits
  }
}

const WITH_A_CAPITAL = /^[^\p{L}\p{N}]*[\p{Lu}\p{Lt}\p{Lo}]/u

/**
 * Whether these words say enough by themselves to be looked for in every other text beside the one that gave them away. One word such as `Rain` or `admin` is mostly a word of
 * the language there, so it is hidden only where something around it says that it is somebody. A script without capitals has them in every word.
 */
export function saysEnough(kind: ContentShape, words: string): boolean {
  if (kind === 'user_name') return /[^\p{L}\p{M}]/u.test(words)
  if (words.split(/[\s,]+/).filter((word) => WITH_A_CAPITAL.test(word)).length >= 2) return true
  return kind === 'address' && /\p{N}/u.test(words) && /\p{L}{3}/u.test(words)
}
