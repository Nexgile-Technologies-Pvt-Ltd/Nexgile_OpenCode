/**
 * How a person finds one of their conversations by a word (CHT-4). What was said is encrypted with the key of its case, so no index can hold
 * it: the program opens the titles and the messages of this one person, the newest first, and looks. After some time it says where to go on.
 */
import { withoutSigns } from '../agent-step/index.ts'

/** So many conversations are read at once. */
export const FIND_AT_ONCE = 25
/** After this time the person gets what is there, and the place from which the next question goes on. */
export const FIND_FOR_MS = 1_500
const EXCERPT = 120
const BEFORE = 40

/** Without the marks above and below the letters: whoever writes "muller" finds "Müller". Each letter stays at its place. */
const plain = (text: string): string => [...text].map((letter) => {
  const bare = letter.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase()
  // one that would become longer, such as the capital sharp s, stays as it is
  return bare.length === letter.length ? bare : letter
}).join('')

/** The words of a search. All of them have to be there, in any order. */
export const wordsOfSearch = (search: string): string[] => [...new Set(plain(search.normalize('NFC')).split(/\s+/).filter((word) => word !== ''))]

/** Where the words were found: a piece of a text in one line, or null when the title has them all. Undefined: they are not all there. */
export function foundIn(words: readonly string[], title: string | null, texts: readonly string[]): string | null | undefined {
  const left = new Set(words)
  const take = (text: string): string[] => [...left].filter((word) => text.includes(word) && left.delete(word))
  take(plain((title ?? '').normalize('NFC')))
  if (left.size === 0) return null
  let excerpt: string | null = null
  for (const text of texts) {
    const line = withoutSigns(text).normalize('NFC').replace(/\s+/g, ' ').trim()
    const bare = plain(line)
    const [first] = take(bare)
    if (first !== undefined) excerpt ??= excerptOf(line, bare.indexOf(first), first.length)
    if (left.size === 0) return excerpt
  }
  return undefined
}

/** Some words before and behind the place. A word that is longer than all of it is cut. */
function excerptOf(line: string, at: number, length: number): string {
  const space = at <= BEFORE ? -1 : line.indexOf(' ', at - BEFORE)
  const begin = at <= BEFORE ? 0 : space >= 0 && space < at ? space + 1 : at - BEFORE
  const last = line.lastIndexOf(' ', begin + EXCERPT)
  const end = begin + EXCERPT >= line.length ? line.length : last >= at + length ? last : Math.max(begin + EXCERPT, at + length)
  // half of an emoji at an edge is no sign
  const cut = line.slice(begin, end).replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, '')
  return `${begin > 0 ? '…' : ''}${cut}${end < line.length ? '…' : ''}`
}
