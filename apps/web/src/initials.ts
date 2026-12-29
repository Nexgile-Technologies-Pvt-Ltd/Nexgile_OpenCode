/** A letter or a digit of any script. */
const LETTER = /[\p{L}\p{N}]/u
/** A Chinese, Japanese or Korean character: as wide as an avatar's circle, so two of them, or one and a letter, do not fit. */
const WIDE = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u

/**
 * The words of a name an avatar takes its letters from: those that have a letter or a digit, each from its first one, so
 * that "Mira Okonkwo 🔭" is "MO" and "(Ada)" is "A". A name of signs alone keeps its words. A name with a word in Chinese,
 * Japanese or Korean gives that word's first character alone: "张敏 Zhang Min" is "张". What stands in brackets behind a
 * name is no part of it: "Anna Berg (Editor, since 3 Mar 2026)" is "AB", and so is it with the
 * number of two who were added in one go (`tellTwins`).
 */
export function wordsForInitials(name: string): string[] {
  const words = name.trim().replace(/(?<=\S)\s*[(（][^()（）]*[)）](?: · \d+)?$/u, '').split(/\s+/).filter(Boolean)
  const lettered = words.flatMap((word) => {
    const at = word.search(LETTER)
    return at === -1 ? [] : [word.slice(at)]
  })
  const wide = lettered.find((word) => WIDE.test(word))
  if (wide) return [Array.from(wide)[0]!]
  return lettered.length > 0 ? lettered : words
}

/** The letters themselves, one or two. */
export function initialsOf(name: string): string {
  const words = wordsForInitials(name)
  if (words.length === 0) return '?'
  const first = Array.from(words[0]!)[0] ?? '?'
  const last = words.length > 1 ? Array.from(words[words.length - 1]!)[0] ?? '' : ''
  return (first + last).toUpperCase()
}
